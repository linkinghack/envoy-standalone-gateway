package store

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestOpenReportsMigrationFailure(t *testing.T) {
	path := filepath.Join(t.TempDir(), "broken.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`CREATE TABLE publish_runs (id INTEGER PRIMARY KEY)`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(path); err == nil || !strings.Contains(err.Error(), "run sqlite migration") {
		t.Fatalf("Open error = %v, want migration failure", err)
	}
}

func TestHistoricalSchemaMigrationsPreserveData(t *testing.T) {
	for _, fixture := range []string{"schema-v1.sql", "schema-v2.sql"} {
		t.Run(fixture, func(t *testing.T) {
			path := createHistoricalDatabase(t, fixture)
			s, err := Open(path)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = s.Close() })
			ctx := context.Background()
			if version, err := s.schemaVersion(ctx); err != nil || version != currentSchemaVersion {
				t.Fatalf("schema version = %d, %v", version, err)
			}
			if value, ok, err := s.GetSetting(ctx, "draftHash"); err != nil || !ok || value != "fixture-hash" {
				t.Fatalf("setting = %q, %v, %v", value, ok, err)
			}
			version, err := s.GetVersion(ctx, 7)
			if err != nil || version.Author != "fixture" || version.IRVersion != "ir-fixture" {
				t.Fatalf("version = %+v, %v", version, err)
			}
			run, err := s.GetPublishRun(ctx, 1)
			if err != nil || run.State != "EFFECTIVE" || run.BaseHash != "fixture-hash" {
				t.Fatalf("publish run = %+v, %v", run, err)
			}
			user, err := s.UserByUsername(ctx, "fixture-admin")
			if err != nil || user.PasswordHash != "fixture-phc" || !user.PasswordUpdatedAt.Equal(user.CreatedAt) {
				t.Fatalf("user = %+v, %v", user, err)
			}
			session, err := s.SessionByTokenHash(ctx, "fixture-token")
			if err != nil || session.Username != "fixture-admin" || !session.LastActiveAt.Equal(session.CreatedAt) || !session.AbsoluteExpiresAt.Equal(session.ExpiresAt) {
				t.Fatalf("session = %+v, %v", session, err)
			}
			certificate, err := s.GetCertificate(ctx, "fixture-cert")
			if err != nil || certificate.Name != "fixture-cert" || certificate.Subject != "" || len(certificate.SANs) != 1 {
				t.Fatalf("certificate = %+v, %v", certificate, err)
			}
			assertColumnExists(t, s.db, "publish_runs", "version_seq", true)
			assertColumnExists(t, s.db, "users", "password_updated_at", true)
			assertColumnExists(t, s.db, "certificates", "subject", true)
		})
	}
}

func TestMigrationAcceptsHistoricalV1WithPublishColumns(t *testing.T) {
	path := createHistoricalDatabase(t, "schema-v1.sql")
	db := openFixtureDatabase(t, path)
	if _, err := db.Exec(`ALTER TABLE publish_runs ADD COLUMN version_seq INTEGER;
ALTER TABLE publish_runs ADD COLUMN trigger_by TEXT NOT NULL DEFAULT '';`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	if version, err := s.schemaVersion(context.Background()); err != nil || version != currentSchemaVersion {
		t.Fatalf("schema version = %d, %v", version, err)
	}
}

func TestMigrationRejectsFutureAndNonContiguousVersions(t *testing.T) {
	for _, test := range []struct {
		name    string
		version int
		want    string
	}{
		{name: "future", version: currentSchemaVersion + 1, want: "newer than supported"},
		{name: "gap", version: 2, want: "not contiguous"},
	} {
		t.Run(test.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "esgw.db")
			db := openFixtureDatabase(t, path)
			if _, err := db.Exec(`CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`); err != nil {
				t.Fatal(err)
			}
			if _, err := db.Exec(`INSERT INTO schema_migrations(version, applied_at) VALUES(?, '2026-07-24T00:00:00Z')`, test.version); err != nil {
				t.Fatal(err)
			}
			if err := db.Close(); err != nil {
				t.Fatal(err)
			}
			if _, err := Open(path); err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("Open error = %v, want %q", err, test.want)
			}
		})
	}
}

func TestMigrationFailureRollsBackWholeVersion(t *testing.T) {
	path := createHistoricalDatabase(t, "schema-v1.sql")
	db := openFixtureDatabase(t, path)
	if _, err := db.Exec(`DROP TABLE sessions`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(path); err == nil || !strings.Contains(err.Error(), "required table sessions does not exist") {
		t.Fatalf("Open error = %v, want missing sessions migration failure", err)
	}
	db = openFixtureDatabase(t, path)
	defer func() { _ = db.Close() }()
	assertColumnExists(t, db, "publish_runs", "version_seq", false)
	assertColumnExists(t, db, "publish_runs", "trigger_by", false)
	assertColumnExists(t, db, "users", "password_updated_at", false)
	var versions int
	if err := db.QueryRow(`SELECT COUNT(*) FROM schema_migrations`).Scan(&versions); err != nil || versions != 1 {
		t.Fatalf("migration records = %d, %v", versions, err)
	}
}

func TestOpenRejectsCurrentVersionWithDriftedSchema(t *testing.T) {
	path := createHistoricalDatabase(t, "schema-v2.sql")
	db := openFixtureDatabase(t, path)
	if _, err := db.Exec(`ALTER TABLE certificates ADD COLUMN subject TEXT`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO schema_migrations(version, applied_at) VALUES(3, '2026-07-24T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(path); err == nil || !strings.Contains(err.Error(), "column certificates.subject definition") {
		t.Fatalf("Open error = %v, want drifted subject definition rejection", err)
	}
}

func createHistoricalDatabase(t *testing.T, fixture string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "esgw.db")
	db := openFixtureDatabase(t, path)
	schema, err := os.ReadFile(filepath.Join("testdata", fixture))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(string(schema)); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`
INSERT INTO settings(key,value) VALUES('draftHash','fixture-hash');
INSERT INTO versions(seq,created_at,author,message,mode,ir_version,state,parent_seq,rollback_of,stats_json)
  VALUES(7,'2026-07-20T14:00:00Z','fixture','preserve','xds','ir-fixture','effective',0,0,'{}');
INSERT INTO publish_runs(state,base_hash,errors_json,diff_json,created_at,updated_at)
  VALUES('EFFECTIVE','fixture-hash','[]','{}','2026-07-20T14:00:00Z','2026-07-20T14:01:00Z');
INSERT INTO users(id,username,password_hash,created_at) VALUES(11,'fixture-admin','fixture-phc','2026-07-20T14:00:00Z');
INSERT INTO sessions(token,user_id,created_at,expires_at,ip,user_agent)
  VALUES('fixture-token',11,'2026-07-20T14:00:00Z','2026-07-21T14:00:00Z','127.0.0.1','fixture');
INSERT INTO certificates(name,sans_json,not_after,updated_at)
  VALUES('fixture-cert','["fixture.example"]',NULL,'2026-07-20T14:00:00Z');
`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	return path
}

func openFixtureDatabase(t *testing.T, path string) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	return db
}

func assertColumnExists(t *testing.T, db *sql.DB, table, column string, want bool) {
	t.Helper()
	rows, err := db.Query(fmt.Sprintf("PRAGMA table_info(%s)", table))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = rows.Close() }()
	found := false
	for rows.Next() {
		var columnID int
		var name, columnType string
		var notNull, primaryKey int
		var defaultValue any
		if err := rows.Scan(&columnID, &name, &columnType, &notNull, &defaultValue, &primaryKey); err != nil {
			t.Fatal(err)
		}
		found = found || name == column
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if found != want {
		t.Fatalf("column %s.%s exists = %v, want %v", table, column, found, want)
	}
}

func TestOpenMigrationSettingsAndVersions(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "esgw.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Close() }()
	if err := s.SetSetting(ctx, "draftHash", "abc"); err != nil {
		t.Fatal(err)
	}
	got, ok, err := s.GetSetting(ctx, "draftHash")
	if err != nil || !ok || got != "abc" {
		t.Fatalf("setting = %q, %v, %v", got, ok, err)
	}
	seq, err := s.NextVersionSeq(ctx)
	if err != nil || seq != 1 {
		t.Fatalf("first seq = %d, %v", seq, err)
	}
	now := time.Now().UTC().Truncate(time.Microsecond)
	want := Version{Seq: seq, CreatedAt: now, Author: "test", Mode: "xds", IRVersion: "ir1", State: "effective"}
	if err := s.InsertVersion(ctx, want); err != nil {
		t.Fatal(err)
	}
	gotVersion, err := s.GetVersion(ctx, seq)
	if err != nil {
		t.Fatal(err)
	}
	if gotVersion.Author != want.Author || gotVersion.IRVersion != want.IRVersion || gotVersion.State != want.State {
		t.Fatalf("version = %+v, want %+v", gotVersion, want)
	}
	seq2, err := s.NextVersionSeq(ctx)
	if err != nil || seq2 != 2 {
		t.Fatalf("second seq = %d, %v", seq2, err)
	}
	// Re-opening applies migrations idempotently and preserves state.
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Close() }()
	got, ok, err = s.GetSetting(ctx, "draftHash")
	if err != nil || !ok || got != "abc" {
		t.Fatalf("reopen setting = %q, %v, %v", got, ok, err)
	}
}

func TestActivePublishUniqueIndex(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "esgw.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Close() }()
	now := time.Now().UTC().Format(time.RFC3339Nano)
	if _, err := s.db.Exec(`INSERT INTO publish_runs(state,created_at,updated_at) VALUES('VALIDATING',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`INSERT INTO publish_runs(state,created_at,updated_at) VALUES('CONFIRMING',?,?)`, now, now); err == nil {
		t.Fatal("expected active publish uniqueness error")
	}
	if _, err := s.db.Exec(`INSERT INTO publish_runs(state,created_at,updated_at) VALUES('EFFECTIVE',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM publish_runs`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 2 {
		t.Fatalf("publish rows = %d", n)
	}
}

func TestPublishRunLifecycle(t *testing.T) {
	ctx := context.Background()
	s, err := Open(filepath.Join(t.TempDir(), "esgw.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Close() }()
	id, err := s.CreatePublishRun(ctx, PublishRun{TriggerBy: "alice", BaseHash: "h1", State: "VALIDATING"})
	if err != nil || id == 0 {
		t.Fatalf("create run id=%d err=%v", id, err)
	}
	got, err := s.GetPublishRun(ctx, id)
	if err != nil || got.TriggerBy != "alice" || got.State != "VALIDATING" {
		t.Fatalf("run=%+v err=%v", got, err)
	}
	got.State = "EFFECTIVE"
	got.VersionSeq = 3
	if err := s.UpdatePublishRun(ctx, got); err != nil {
		t.Fatal(err)
	}
	got, err = s.GetPublishRun(ctx, id)
	if err != nil || got.State != "EFFECTIVE" || got.VersionSeq != 3 {
		t.Fatalf("updated run=%+v err=%v", got, err)
	}
	active, err := s.ActivePublishRuns(ctx)
	if err != nil || len(active) != 0 {
		t.Fatalf("active=%+v err=%v", active, err)
	}
}

func TestListPublishRunsAndLookupByVersion(t *testing.T) {
	ctx := context.Background()
	s, err := Open(filepath.Join(t.TempDir(), "esgw.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	for seq := int64(1); seq <= 2; seq++ {
		if err := s.InsertVersion(ctx, Version{Seq: seq, Author: "admin", Mode: "xds", IRVersion: fmt.Sprintf("ir-%d", seq), State: "effective"}); err != nil {
			t.Fatal(err)
		}
		if _, err := s.CreatePublishRun(ctx, PublishRun{VersionSeq: seq, TriggerBy: fmt.Sprintf("user-%d", seq), State: "EFFECTIVE"}); err != nil {
			t.Fatal(err)
		}
	}
	runs, total, err := s.ListPublishRuns(ctx, 1, 0)
	if err != nil {
		t.Fatal(err)
	}
	if total != 2 || len(runs) != 1 || runs[0].VersionSeq != 2 {
		t.Fatalf("runs=%+v total=%d", runs, total)
	}
	run, err := s.GetPublishRunByVersion(ctx, 1)
	if err != nil || run.VersionSeq != 1 || run.TriggerBy != "user-1" {
		t.Fatalf("run=%+v err=%v", run, err)
	}
}

func TestTransitionPublishSupersedesPreviousEffectiveAtomically(t *testing.T) {
	ctx := context.Background()
	s, err := Open(filepath.Join(t.TempDir(), "esgw.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	for seq, state := range map[int64]string{1: "effective", 2: "confirming"} {
		if err := s.InsertVersion(ctx, Version{Seq: seq, Author: "admin", Mode: "xds", IRVersion: fmt.Sprintf("ir-%d", seq), State: state}); err != nil {
			t.Fatal(err)
		}
	}
	runID, err := s.CreatePublishRun(ctx, PublishRun{VersionSeq: 2, State: "CONFIRMING"})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.TransitionPublish(ctx, runID, 2, "EFFECTIVE", "effective", true); err != nil {
		t.Fatal(err)
	}
	oldVersion, _ := s.GetVersion(ctx, 1)
	newVersion, _ := s.GetVersion(ctx, 2)
	run, _ := s.GetPublishRun(ctx, runID)
	if oldVersion.State != "superseded" || newVersion.State != "effective" || run.State != "EFFECTIVE" {
		t.Fatalf("old=%s new=%s run=%s", oldVersion.State, newVersion.State, run.State)
	}
	if err := s.TransitionPublish(ctx, runID, 99, "EFFECTIVE", "effective", true); err == nil {
		t.Fatal("expected mismatched run/version transition to fail")
	}
}

func TestListAndLatestVersions(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, err := Open(filepath.Join(t.TempDir(), "esgw.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	for i, state := range []string{"effective", "failed", "effective"} {
		seq, err := s.NextVersionSeq(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if err := s.InsertVersion(ctx, Version{Seq: seq, Author: "admin", Mode: "xds", IRVersion: "ir", State: state, Message: string(rune('a' + i))}); err != nil {
			t.Fatal(err)
		}
	}
	versions, total, err := s.ListVersions(ctx, 2, 0)
	if err != nil || total != 3 || len(versions) != 2 || versions[0].Seq != 3 || versions[1].Seq != 2 {
		t.Fatalf("versions = %+v total=%d err=%v", versions, total, err)
	}
	latest, err := s.LatestVersion(ctx, "effective")
	if err != nil || latest.Seq != 3 {
		t.Fatalf("latest effective = %+v, %v", latest, err)
	}
}
