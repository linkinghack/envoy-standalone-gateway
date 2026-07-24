package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

// Version is the immutable version index stored in SQLite. The corresponding
// source files and artifacts live under versions/%06d on disk.
type Version struct {
	Seq        int64
	CreatedAt  time.Time
	Author     string
	Message    string
	Mode       string
	IRVersion  string
	State      string
	ParentSeq  int64
	RollbackOf int64
	StatsJSON  string
}

// PublishRun is the durable record of one publish state-machine execution.
// Error and diff payloads are JSON kept opaque to M-STORE.
type PublishRun struct {
	ID         int64
	VersionSeq int64
	TriggerBy  string
	BaseHash   string
	State      string
	ErrorsJSON string
	DiffJSON   string
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

// Store owns one SQLite database connection.
type Store struct {
	db *sql.DB
}

// Open opens (or creates) a SQLite database and applies all migrations.
func Open(path string) (*Store, error) {
	if path == "" {
		return nil, errors.New("database path is empty")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, fmt.Errorf("create database directory: %w", err)
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	db.SetMaxOpenConns(1)
	for _, pragma := range []string{
		"PRAGMA foreign_keys = ON",
		"PRAGMA journal_mode = WAL",
		"PRAGMA busy_timeout = 5000",
	} {
		if _, err := db.Exec(pragma); err != nil {
			_ = db.Close()
			return nil, fmt.Errorf("%s: %w", pragma, err)
		}
	}
	s := &Store{db: db}
	if err := s.migrate(context.Background()); err != nil {
		_ = db.Close()
		return nil, err
	}
	return s, nil
}

// Close closes the database.
func (s *Store) Close() error { return s.db.Close() }

func (s *Store) migrate(ctx context.Context) error {
	if err := s.ensureMigrationTable(ctx); err != nil {
		return err
	}
	version, err := s.schemaVersion(ctx)
	if err != nil {
		return err
	}
	if version > currentSchemaVersion {
		return fmt.Errorf("database schema version %d is newer than supported version %d", version, currentSchemaVersion)
	}
	for _, migration := range schemaMigrations {
		if migration.version <= version {
			continue
		}
		if err := s.applyMigration(ctx, migration); err != nil {
			return fmt.Errorf("run sqlite migration %d: %w", migration.version, err)
		}
	}
	if err := s.validateSchema(ctx); err != nil {
		return fmt.Errorf("validate sqlite schema: %w", err)
	}
	return nil
}

const currentSchemaVersion = 3

type schemaMigration struct {
	version int
	apply   func(context.Context, *sql.Tx) error
}

var schemaMigrations = []schemaMigration{
	{version: 1, apply: createInitialSchema},
	{version: 2, apply: addPublishAndAuthColumns},
	{version: 3, apply: addCertificateSubject},
}

func (s *Store) ensureMigrationTable(ctx context.Context) error {
	if _, err := s.db.ExecContext(ctx, `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);`); err != nil {
		return fmt.Errorf("create schema migration table: %w", err)
	}
	return nil
}

func (s *Store) schemaVersion(ctx context.Context) (int, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT version FROM schema_migrations ORDER BY version")
	if err != nil {
		return 0, fmt.Errorf("read schema versions: %w", err)
	}
	defer func() { _ = rows.Close() }()
	version := 0
	for rows.Next() {
		var recorded int
		if err := rows.Scan(&recorded); err != nil {
			return 0, fmt.Errorf("read schema version: %w", err)
		}
		if recorded > currentSchemaVersion {
			return 0, fmt.Errorf("database schema version %d is newer than supported version %d", recorded, currentSchemaVersion)
		}
		if recorded != version+1 {
			return 0, fmt.Errorf("schema migration history is not contiguous: got version %d after %d", recorded, version)
		}
		version = recorded
	}
	if err := rows.Err(); err != nil {
		return 0, fmt.Errorf("read schema versions: %w", err)
	}
	return version, nil
}

func (s *Store) applyMigration(ctx context.Context, migration schemaMigration) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := migration.apply(ctx, tx); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "INSERT INTO schema_migrations(version, applied_at) VALUES(?, ?)", migration.version, time.Now().UTC().Format(time.RFC3339Nano)); err != nil {
		return fmt.Errorf("record migration: %w", err)
	}
	return tx.Commit()
}

func createInitialSchema(ctx context.Context, tx *sql.Tx) error {
	const schema = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS versions (
  seq INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL,
  author TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL,
  ir_version TEXT NOT NULL,
  state TEXT NOT NULL,
  parent_seq INTEGER NOT NULL DEFAULT 0,
  rollback_of INTEGER NOT NULL DEFAULT 0,
  stats_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS publish_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  state TEXT NOT NULL,
  base_hash TEXT NOT NULL DEFAULT '',
  errors_json TEXT NOT NULL DEFAULT '[]',
  diff_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_publish
  ON publish_runs((state IN ('VALIDATING','VALIDATED','PUBLISHING','CONFIRMING')))
  WHERE state IN ('VALIDATING','VALIDATED','PUBLISHING','CONFIRMING');
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  object TEXT NOT NULL DEFAULT '',
  detail_json TEXT NOT NULL DEFAULT '{}',
  ip TEXT
);
CREATE TABLE IF NOT EXISTS certificates (
  name TEXT PRIMARY KEY,
  sans_json TEXT NOT NULL DEFAULT '[]',
  not_after TEXT,
  updated_at TEXT NOT NULL
);
`
	_, err := tx.ExecContext(ctx, schema)
	return err
}

func addPublishAndAuthColumns(ctx context.Context, tx *sql.Tx) error {
	columns := []struct {
		table      string
		name       string
		definition string
	}{
		{table: "publish_runs", name: "version_seq", definition: "version_seq INTEGER"},
		{table: "publish_runs", name: "trigger_by", definition: "trigger_by TEXT NOT NULL DEFAULT ''"},
		{table: "users", name: "password_updated_at", definition: "password_updated_at TEXT NOT NULL DEFAULT ''"},
		{table: "sessions", name: "last_active_at", definition: "last_active_at TEXT NOT NULL DEFAULT ''"},
		{table: "sessions", name: "absolute_expires_at", definition: "absolute_expires_at TEXT NOT NULL DEFAULT ''"},
	}
	for _, column := range columns {
		if err := addColumnIfMissing(ctx, tx, column.table, column.name, column.definition); err != nil {
			return err
		}
	}
	return nil
}

func addCertificateSubject(ctx context.Context, tx *sql.Tx) error {
	return addColumnIfMissing(ctx, tx, "certificates", "subject", "subject TEXT NOT NULL DEFAULT ''")
}

func addColumnIfMissing(ctx context.Context, tx *sql.Tx, table, name, definition string) error {
	columns, err := tableColumns(ctx, tx, table)
	if err != nil {
		return err
	}
	if _, ok := columns[name]; ok {
		return nil
	}
	if _, err := tx.ExecContext(ctx, fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s", table, definition)); err != nil {
		return fmt.Errorf("add %s.%s: %w", table, name, err)
	}
	return nil
}

type contextQuerier interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

type columnInfo struct {
	dataType     string
	notNull      bool
	defaultValue string
}

func tableColumns(ctx context.Context, querier contextQuerier, table string) (map[string]columnInfo, error) {
	rows, err := querier.QueryContext(ctx, fmt.Sprintf("PRAGMA table_info(%s)", table))
	if err != nil {
		return nil, fmt.Errorf("inspect table %s: %w", table, err)
	}
	defer func() { _ = rows.Close() }()
	columns := make(map[string]columnInfo)
	for rows.Next() {
		var columnID int
		var columnName, columnType string
		var notNull, primaryKey int
		var defaultValue sql.NullString
		if err := rows.Scan(&columnID, &columnName, &columnType, &notNull, &defaultValue, &primaryKey); err != nil {
			return nil, fmt.Errorf("inspect table %s: %w", table, err)
		}
		columns[columnName] = columnInfo{
			dataType: strings.ToUpper(columnType), notNull: notNull != 0, defaultValue: defaultValue.String,
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("inspect table %s: %w", table, err)
	}
	if len(columns) == 0 {
		return nil, fmt.Errorf("required table %s does not exist", table)
	}
	return columns, nil
}

func (s *Store) validateSchema(ctx context.Context) error {
	required := map[string][]string{
		"schema_migrations": {"version", "applied_at"},
		"settings":          {"key", "value"},
		"versions":          {"seq", "created_at", "author", "message", "mode", "ir_version", "state", "parent_seq", "rollback_of", "stats_json"},
		"publish_runs":      {"id", "version_seq", "trigger_by", "state", "base_hash", "errors_json", "diff_json", "created_at", "updated_at"},
		"users":             {"id", "username", "password_hash", "created_at", "password_updated_at"},
		"sessions":          {"token", "user_id", "created_at", "last_active_at", "expires_at", "absolute_expires_at", "ip", "user_agent"},
		"audit_log":         {"id", "ts", "actor", "action", "object", "detail_json", "ip"},
		"certificates":      {"name", "subject", "sans_json", "not_after", "updated_at"},
	}
	for table, names := range required {
		columns, err := tableColumns(ctx, s.db, table)
		if err != nil {
			return err
		}
		for _, name := range names {
			if _, ok := columns[name]; !ok {
				return fmt.Errorf("required column %s.%s does not exist", table, name)
			}
		}
	}
	expectedColumns := map[string]map[string]columnInfo{
		"publish_runs": {
			"version_seq": {dataType: "INTEGER"},
			"trigger_by":  {dataType: "TEXT", notNull: true, defaultValue: "''"},
		},
		"users": {
			"password_updated_at": {dataType: "TEXT", notNull: true, defaultValue: "''"},
		},
		"sessions": {
			"last_active_at":      {dataType: "TEXT", notNull: true, defaultValue: "''"},
			"absolute_expires_at": {dataType: "TEXT", notNull: true, defaultValue: "''"},
		},
		"certificates": {
			"subject": {dataType: "TEXT", notNull: true, defaultValue: "''"},
		},
	}
	for table, expected := range expectedColumns {
		columns, err := tableColumns(ctx, s.db, table)
		if err != nil {
			return err
		}
		for name, want := range expected {
			if got := columns[name]; got != want {
				return fmt.Errorf("column %s.%s definition = %+v, want %+v", table, name, got, want)
			}
		}
	}
	if err := validateSessionForeignKey(ctx, s.db); err != nil {
		return err
	}
	var indexSQL string
	if err := s.db.QueryRowContext(ctx, "SELECT sql FROM sqlite_master WHERE type='index' AND name='one_active_publish'").Scan(&indexSQL); err != nil {
		return fmt.Errorf("required index one_active_publish does not exist: %w", err)
	}
	normalizedIndex := strings.ToUpper(strings.Join(strings.Fields(indexSQL), " "))
	if !strings.Contains(normalizedIndex, "UNIQUE INDEX") ||
		!strings.Contains(normalizedIndex, "STATE IN ('VALIDATING','VALIDATED','PUBLISHING','CONFIRMING')") ||
		!strings.Contains(normalizedIndex, "WHERE STATE IN ('VALIDATING','VALIDATED','PUBLISHING','CONFIRMING')") {
		return fmt.Errorf("index one_active_publish has unexpected definition: %s", indexSQL)
	}
	return nil
}

func validateSessionForeignKey(ctx context.Context, querier contextQuerier) error {
	rows, err := querier.QueryContext(ctx, "PRAGMA foreign_key_list(sessions)")
	if err != nil {
		return fmt.Errorf("inspect sessions foreign keys: %w", err)
	}
	defer func() { _ = rows.Close() }()
	found := false
	for rows.Next() {
		var id, sequence int
		var table, from, to, onUpdate, onDelete, match string
		if err := rows.Scan(&id, &sequence, &table, &from, &to, &onUpdate, &onDelete, &match); err != nil {
			return fmt.Errorf("inspect sessions foreign keys: %w", err)
		}
		found = found || table == "users" && from == "user_id" && to == "id"
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("inspect sessions foreign keys: %w", err)
	}
	if !found {
		return errors.New("required sessions.user_id -> users.id foreign key does not exist")
	}
	return nil
}

// GetSetting returns a setting, or (false, nil) when it is absent.
func (s *Store) GetSetting(ctx context.Context, key string) (string, bool, error) {
	var value string
	err := s.db.QueryRowContext(ctx, "SELECT value FROM settings WHERE key = ?", key).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return value, true, nil
}

// SetSetting upserts a setting.
func (s *Store) SetSetting(ctx context.Context, key, value string) error {
	_, err := s.db.ExecContext(ctx,
		"INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
		key, value)
	return err
}

// NextVersionSeq reserves the next monotonically increasing version number.
// The connection is serialized by Store's single-connection configuration.
func (s *Store) NextVersionSeq(ctx context.Context) (int64, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback() }()
	var seq int64
	if err := tx.QueryRowContext(ctx, "SELECT COALESCE(MAX(seq), 0) + 1 FROM versions").Scan(&seq); err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx,
		"INSERT INTO versions(seq,created_at,author,message,mode,ir_version,state,parent_seq,rollback_of,stats_json) VALUES(?,?,?,?,?,?,?,?,?,?)",
		seq, time.Now().UTC().Format(time.RFC3339Nano), "", "", "", "", "RESERVED", 0, 0, "{}"); err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return seq, nil
}

// InsertVersion inserts or replaces the metadata for a reserved sequence.
func (s *Store) InsertVersion(ctx context.Context, v Version) error {
	if v.Seq <= 0 {
		return errors.New("version sequence must be positive")
	}
	if v.CreatedAt.IsZero() {
		v.CreatedAt = time.Now().UTC()
	}
	if v.StatsJSON == "" {
		v.StatsJSON = "{}"
	}
	_, err := s.db.ExecContext(ctx, `
INSERT INTO versions(seq,created_at,author,message,mode,ir_version,state,parent_seq,rollback_of,stats_json)
VALUES(?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(seq) DO UPDATE SET
 created_at=excluded.created_at, author=excluded.author, message=excluded.message,
 mode=excluded.mode, ir_version=excluded.ir_version, state=excluded.state,
 parent_seq=excluded.parent_seq, rollback_of=excluded.rollback_of, stats_json=excluded.stats_json`,
		v.Seq, v.CreatedAt.UTC().Format(time.RFC3339Nano), v.Author, v.Message,
		v.Mode, v.IRVersion, v.State, v.ParentSeq, v.RollbackOf, v.StatsJSON)
	return err
}

// GetVersion reads one version by sequence.
func (s *Store) GetVersion(ctx context.Context, seq int64) (Version, error) {
	var v Version
	var created string
	err := s.db.QueryRowContext(ctx, `
SELECT seq,created_at,author,message,mode,ir_version,state,parent_seq,rollback_of,stats_json
FROM versions WHERE seq = ?`, seq).Scan(
		&v.Seq, &created, &v.Author, &v.Message, &v.Mode, &v.IRVersion,
		&v.State, &v.ParentSeq, &v.RollbackOf, &v.StatsJSON,
	)
	if err != nil {
		return Version{}, err
	}
	v.CreatedAt, err = time.Parse(time.RFC3339Nano, created)
	if err != nil {
		return Version{}, fmt.Errorf("parse version created_at: %w", err)
	}
	return v, nil
}

// ListVersions returns immutable versions newest-first and the unpaged total.
func (s *Store) ListVersions(ctx context.Context, limit, offset int) ([]Version, int, error) {
	if limit <= 0 || limit > 1000 || offset < 0 {
		return nil, 0, errors.New("invalid version pagination")
	}
	var total int
	if err := s.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM versions WHERE state<>'RESERVED'").Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT seq,created_at,author,message,mode,ir_version,state,parent_seq,rollback_of,stats_json
		FROM versions WHERE state<>'RESERVED' ORDER BY seq DESC LIMIT ? OFFSET ?`, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer func() { _ = rows.Close() }()
	versions := make([]Version, 0, min(limit, total))
	for rows.Next() {
		version, err := scanVersion(rows)
		if err != nil {
			return nil, 0, err
		}
		versions = append(versions, version)
	}
	return versions, total, rows.Err()
}

// LatestVersion returns the newest non-reserved version, optionally filtered
// by exact state. An empty state matches any non-reserved version.
func (s *Store) LatestVersion(ctx context.Context, state string) (Version, error) {
	query := `SELECT seq,created_at,author,message,mode,ir_version,state,parent_seq,rollback_of,stats_json
		FROM versions WHERE state<>'RESERVED'`
	var args []any
	if state != "" {
		query += " AND state=?"
		args = append(args, state)
	}
	query += " ORDER BY seq DESC LIMIT 1"
	return scanVersion(s.db.QueryRowContext(ctx, query, args...))
}

type versionScanner interface{ Scan(...any) error }

func scanVersion(scanner versionScanner) (Version, error) {
	var version Version
	var created string
	err := scanner.Scan(&version.Seq, &created, &version.Author, &version.Message, &version.Mode,
		&version.IRVersion, &version.State, &version.ParentSeq, &version.RollbackOf, &version.StatsJSON)
	if err != nil {
		return Version{}, err
	}
	version.CreatedAt, err = time.Parse(time.RFC3339Nano, created)
	if err != nil {
		return Version{}, fmt.Errorf("parse version created_at: %w", err)
	}
	return version, nil
}

// CreatePublishRun inserts a new run. SQLite's one_active_publish partial
// index turns concurrent active submissions into a deterministic constraint
// error for the caller to report as a conflict.
func (s *Store) CreatePublishRun(ctx context.Context, r PublishRun) (int64, error) {
	now := time.Now().UTC()
	if r.CreatedAt.IsZero() {
		r.CreatedAt = now
	}
	if r.UpdatedAt.IsZero() {
		r.UpdatedAt = r.CreatedAt
	}
	if r.ErrorsJSON == "" {
		r.ErrorsJSON = "[]"
	}
	if r.DiffJSON == "" {
		r.DiffJSON = "{}"
	}
	res, err := s.db.ExecContext(ctx, `INSERT INTO publish_runs
		(version_seq,trigger_by,state,base_hash,errors_json,diff_json,created_at,updated_at)
		VALUES(?,?,?,?,?,?,?,?)`, nullSeq(r.VersionSeq), r.TriggerBy, r.State, r.BaseHash,
		r.ErrorsJSON, r.DiffJSON, r.CreatedAt.Format(time.RFC3339Nano), r.UpdatedAt.Format(time.RFC3339Nano))
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// UpdatePublishRun updates the mutable state and payload of a run.
func (s *Store) UpdatePublishRun(ctx context.Context, r PublishRun) error {
	if r.ID <= 0 {
		return errors.New("publish run id must be positive")
	}
	if r.UpdatedAt.IsZero() {
		r.UpdatedAt = time.Now().UTC()
	}
	_, err := s.db.ExecContext(ctx, `UPDATE publish_runs SET
		version_seq=?, trigger_by=?, state=?, base_hash=?, errors_json=?, diff_json=?, updated_at=?
		WHERE id=?`, nullSeq(r.VersionSeq), r.TriggerBy, r.State, r.BaseHash, r.ErrorsJSON,
		r.DiffJSON, r.UpdatedAt.Format(time.RFC3339Nano), r.ID)
	return err
}

// TransitionPublish atomically updates the durable publish run and its version.
// When supersede is true, every other effective version is first moved to
// superseded so the database can never expose two effective versions after a
// successful confirmation.
func (s *Store) TransitionPublish(ctx context.Context, runID, versionSeq int64, runState, versionState string, supersede bool) error {
	if runID <= 0 || versionSeq <= 0 || runState == "" || versionState == "" {
		return errors.New("publish transition requires run, version and states")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var linked sql.NullInt64
	if err := tx.QueryRowContext(ctx, "SELECT version_seq FROM publish_runs WHERE id=?", runID).Scan(&linked); err != nil {
		return err
	}
	if !linked.Valid || linked.Int64 != versionSeq {
		return fmt.Errorf("publish run %d is not linked to version %d", runID, versionSeq)
	}
	if supersede {
		if _, err := tx.ExecContext(ctx, "UPDATE versions SET state='superseded' WHERE state='effective' AND seq<>?", versionSeq); err != nil {
			return err
		}
	}
	result, err := tx.ExecContext(ctx, "UPDATE versions SET state=? WHERE seq=? AND state<>'RESERVED'", versionState, versionSeq)
	if err != nil {
		return err
	}
	if changed, err := result.RowsAffected(); err != nil {
		return err
	} else if changed != 1 {
		return fmt.Errorf("version %d is not publishable", versionSeq)
	}
	result, err = tx.ExecContext(ctx, "UPDATE publish_runs SET state=?,updated_at=? WHERE id=? AND version_seq=?",
		runState, time.Now().UTC().Format(time.RFC3339Nano), runID, versionSeq)
	if err != nil {
		return err
	}
	if changed, err := result.RowsAffected(); err != nil {
		return err
	} else if changed != 1 {
		return fmt.Errorf("publish run %d transition did not apply", runID)
	}
	return tx.Commit()
}

// GetPublishRun loads a run by id.
func (s *Store) GetPublishRun(ctx context.Context, id int64) (PublishRun, error) {
	return scanPublishRun(s.db.QueryRowContext(ctx, `SELECT id,version_seq,trigger_by,state,base_hash,
		errors_json,diff_json,created_at,updated_at FROM publish_runs WHERE id=?`, id))
}

// GetPublishRunByVersion returns the state-machine execution associated with
// a published version.
func (s *Store) GetPublishRunByVersion(ctx context.Context, versionSeq int64) (PublishRun, error) {
	return scanPublishRun(s.db.QueryRowContext(ctx, `SELECT id,version_seq,trigger_by,state,base_hash,
		errors_json,diff_json,created_at,updated_at FROM publish_runs WHERE version_seq=?
		ORDER BY id DESC LIMIT 1`, versionSeq))
}

// ListPublishRuns returns durable publish executions newest-first and the
// unpaged total.
func (s *Store) ListPublishRuns(ctx context.Context, limit, offset int) ([]PublishRun, int, error) {
	if limit <= 0 || limit > 1000 || offset < 0 {
		return nil, 0, errors.New("invalid publish run pagination")
	}
	var total int
	if err := s.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM publish_runs").Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT id,version_seq,trigger_by,state,base_hash,
		errors_json,diff_json,created_at,updated_at FROM publish_runs
		ORDER BY id DESC LIMIT ? OFFSET ?`, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]PublishRun, 0, min(limit, total))
	for rows.Next() {
		run, err := scanPublishRun(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, run)
	}
	return out, total, rows.Err()
}

// ActivePublishRuns returns all non-terminal publish runs.
func (s *Store) ActivePublishRuns(ctx context.Context) ([]PublishRun, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,version_seq,trigger_by,state,base_hash,
		errors_json,diff_json,created_at,updated_at FROM publish_runs
		WHERE state IN ('VALIDATING','VALIDATED','PUBLISHING','CONFIRMING')
		ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []PublishRun
	for rows.Next() {
		r, err := scanPublishRun(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

type publishRunScanner interface{ Scan(...any) error }

func scanPublishRun(scanner publishRunScanner) (PublishRun, error) {
	var run PublishRun
	var version sql.NullInt64
	var created, updated string
	if err := scanner.Scan(&run.ID, &version, &run.TriggerBy, &run.State, &run.BaseHash,
		&run.ErrorsJSON, &run.DiffJSON, &created, &updated); err != nil {
		return PublishRun{}, err
	}
	if version.Valid {
		run.VersionSeq = version.Int64
	}
	var err error
	run.CreatedAt, err = time.Parse(time.RFC3339Nano, created)
	if err != nil {
		return PublishRun{}, fmt.Errorf("parse publish run created_at: %w", err)
	}
	run.UpdatedAt, err = time.Parse(time.RFC3339Nano, updated)
	if err != nil {
		return PublishRun{}, fmt.Errorf("parse publish run updated_at: %w", err)
	}
	return run, nil
}

func nullSeq(seq int64) any {
	if seq == 0 {
		return nil
	}
	return seq
}
