package main

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite"
)

const gatewayConfig = `apiVersion: esgw/v1alpha1
kind: Listener
metadata: {name: fixture}
spec: {port: 10080, protocol: HTTP}
`

func main() {
	if len(os.Args) != 3 {
		fatalf("usage: upgradefixture seed|verify-upgraded|verify-restored <data-dir>")
	}
	switch os.Args[1] {
	case "seed":
		seed(os.Args[2])
	case "verify-upgraded":
		verify(os.Args[2], true)
	case "verify-restored":
		verify(os.Args[2], false)
	default:
		fatalf("unknown operation %q", os.Args[1])
	}
}

func seed(dataDir string) {
	for _, path := range []string{
		"config.d", "versions/000007/config", "certs/fixture-cert", "envoy", "run",
	} {
		must(os.MkdirAll(filepath.Join(dataDir, path), 0o700))
	}
	must(os.WriteFile(filepath.Join(dataDir, "config.d", "gateway.yaml"), []byte(gatewayConfig), 0o600))
	must(os.WriteFile(filepath.Join(dataDir, "versions", "000007", "config", "gateway.yaml"), []byte(gatewayConfig), 0o600))
	must(os.WriteFile(filepath.Join(dataDir, "certs", "fixture-cert", "tls.crt"), []byte("fixture certificate\n"), 0o644))
	must(os.WriteFile(filepath.Join(dataDir, "certs", "fixture-cert", "tls.key"), []byte("fixture private key\n"), 0o600))
	schema, err := os.ReadFile(filepath.Join("internal", "store", "testdata", "schema-v1.sql"))
	must(err)
	database, err := sql.Open("sqlite", filepath.Join(dataDir, "esgw.db"))
	must(err)
	defer func() { must(database.Close()) }()
	_, err = database.Exec(string(schema))
	must(err)
	_, err = database.Exec(`
INSERT INTO settings(key,value) VALUES('upgradeFixture','before-upgrade');
INSERT INTO versions(seq,created_at,author,message,mode,ir_version,state,parent_seq,rollback_of,stats_json)
  VALUES(7,'2026-07-20T14:00:00Z','fixture','docker volume','xds','ir-fixture','effective',0,0,'{}');
INSERT INTO publish_runs(state,base_hash,errors_json,diff_json,created_at,updated_at)
  VALUES('EFFECTIVE','fixture-hash','[]','{}','2026-07-20T14:00:00Z','2026-07-20T14:01:00Z');
INSERT INTO certificates(name,sans_json,not_after,updated_at)
  VALUES('fixture-cert','["fixture.example"]',NULL,'2026-07-20T14:00:00Z');
`)
	must(err)
}

func verify(dataDir string, wantPostUpgradeMarker bool) {
	database, err := sql.Open("sqlite", filepath.Join(dataDir, "esgw.db"))
	must(err)
	defer func() { must(database.Close()) }()
	wantVersion := 1
	if wantPostUpgradeMarker {
		wantVersion = 3
	}
	var version int
	must(database.QueryRow("SELECT COALESCE(MAX(version), 0) FROM schema_migrations").Scan(&version))
	if version != wantVersion {
		fatalf("schema version = %d, want %d", version, wantVersion)
	}
	var value string
	must(database.QueryRow("SELECT value FROM settings WHERE key='upgradeFixture'").Scan(&value))
	if value != "before-upgrade" {
		fatalf("fixture setting = %q", value)
	}
	for _, path := range []string{
		"config.d/gateway.yaml", "versions/000007/config/gateway.yaml", "certs/fixture-cert/tls.crt", "certs/fixture-cert/tls.key",
	} {
		if _, err := os.Stat(filepath.Join(dataDir, path)); err != nil {
			fatalf("persistent fixture %s: %v", path, err)
		}
	}
	_, markerErr := os.Stat(filepath.Join(dataDir, "post-upgrade-marker"))
	if wantPostUpgradeMarker && markerErr != nil {
		fatalf("post-upgrade marker is missing: %v", markerErr)
	}
	if !wantPostUpgradeMarker && !os.IsNotExist(markerErr) {
		fatalf("post-upgrade marker survived rollback: %v", markerErr)
	}
}

func must(err error) {
	if err != nil {
		fatalf("%v", err)
	}
}

func fatalf(format string, args ...any) {
	fmt.Fprintf(os.Stderr, "upgrade fixture: "+format+"\n", args...)
	os.Exit(1)
}
