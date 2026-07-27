package core

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/linkinghack/envoy-standalone-gateway/internal/config"
	"github.com/linkinghack/envoy-standalone-gateway/internal/store"
)

const appDraft = `apiVersion: esgw/v1alpha1
kind: Listener
metadata: {name: web}
spec: {port: 8080, protocol: HTTP}
`

func TestAppHTTPConfigurationPublishFlow(t *testing.T) {
	t.Parallel()
	cfg := testConfig("127.0.0.1:18000")
	cfg.DataDir = t.TempDir()
	cfg.Deliver.XDS.AdminAddress = "127.0.0.1:19901"
	app, err := NewApp(cfg, nil, discardLog())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = app.Close() })
	metricsResponse := appRequest(t, app.Handler(), http.MethodGet, "/metrics", nil, nil)
	if metricsResponse.Code != http.StatusOK || !strings.Contains(metricsResponse.Body.String(), "# HELP esgw_build_info") || strings.Contains(metricsResponse.Body.String(), "not configured") {
		t.Fatalf("management metrics = %d %s", metricsResponse.Code, metricsResponse.Body.String())
	}

	response := appRequest(t, app.Handler(), http.MethodGet, "/api/v1/config/draft", nil, nil)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated config = %d %s", response.Code, response.Body.String())
	}
	response = appRequest(t, app.Handler(), http.MethodGet, "/configuration", nil, nil)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `id="root"`) {
		t.Fatalf("embedded SPA = %d %s", response.Code, response.Body.String())
	}
	response = appRequest(t, app.Handler(), http.MethodPost, "/api/v1/auth/bootstrap", map[string]string{
		"username": "admin", "password": "long-enough-password",
	}, nil)
	if response.Code != http.StatusCreated {
		t.Fatalf("bootstrap = %d %s", response.Code, response.Body.String())
	}
	cookies := response.Result().Cookies()
	if len(cookies) != 1 {
		t.Fatalf("bootstrap cookies = %+v", cookies)
	}
	cookie := cookies[0]

	response = appRequest(t, app.Handler(), http.MethodPut, "/api/v1/config/draft", map[string]any{
		"sourceType": "protocol", "files": []map[string]string{{"path": "config.d/gateway.yaml", "content": appDraft}},
	}, cookie)
	if response.Code != http.StatusOK {
		t.Fatalf("replace draft = %d %s", response.Code, response.Body.String())
	}
	response = appRequest(t, app.Handler(), http.MethodPost, "/api/v1/config/validate?mode=xds", map[string]bool{
		"envoyValidate": false,
	}, cookie)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"ok":true`) {
		t.Fatalf("validate = %d %s", response.Code, response.Body.String())
	}
	response = appRequest(t, app.Handler(), http.MethodPost, "/api/v1/config/publish", map[string]string{
		"message": "app integration publish",
	}, cookie)
	if response.Code != http.StatusAccepted || !strings.Contains(response.Body.String(), `"state":"awaiting_confirm"`) {
		t.Fatalf("publish = %d %s", response.Code, response.Body.String())
	}
	response = appRequest(t, app.Handler(), http.MethodGet, "/api/v1/config/status", nil, cookie)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"published"`) || !strings.Contains(response.Body.String(), `"awaiting_confirm"`) {
		t.Fatalf("status = %d %s", response.Code, response.Body.String())
	}
}

func TestNewAppFailsWhenXDSServerTLSCannotLoad(t *testing.T) {
	cfg := testConfig("127.0.0.1:18000")
	cfg.DataDir = t.TempDir()
	cfg.Deliver.XDS.TLS = &config.XDSTLSConfig{
		CertFile: filepath.Join(cfg.DataDir, "missing.crt"),
		KeyFile:  filepath.Join(cfg.DataDir, "missing.key"),
	}
	app, err := NewApp(cfg, nil, discardLog())
	if app != nil || err == nil || !strings.Contains(err.Error(), "core: load xds server TLS") {
		t.Fatalf("NewApp() = (%v, %v), want xDS TLS load error", app, err)
	}
}

func TestNewAppMigratesHistoricalDataDirWithoutOverwritingTruth(t *testing.T) {
	t.Parallel()
	dataDir := t.TempDir()
	paths := map[string][]byte{
		"config.d/gateway.yaml":               []byte(appDraft),
		"versions/000007/config/gateway.yaml": []byte(appDraft),
		"certs/fixture-cert/tls.crt":          []byte("fixture certificate bytes\n"),
		"certs/fixture-cert/tls.key":          []byte("fixture private key bytes\n"),
	}
	for path, content := range paths {
		fullPath := filepath.Join(dataDir, path)
		if err := os.MkdirAll(filepath.Dir(fullPath), 0o700); err != nil {
			t.Fatal(err)
		}
		mode := os.FileMode(0o600)
		if strings.HasSuffix(path, "tls.crt") {
			mode = 0o644
		}
		if err := os.WriteFile(fullPath, content, mode); err != nil {
			t.Fatal(err)
		}
	}
	databasePath := filepath.Join(dataDir, "esgw.db")
	database, err := sql.Open("sqlite", databasePath)
	if err != nil {
		t.Fatal(err)
	}
	schema, err := os.ReadFile(filepath.Join("..", "store", "testdata", "schema-v1.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := database.Exec(string(schema)); err != nil {
		t.Fatal(err)
	}
	if _, err := database.Exec(`
INSERT INTO settings(key,value) VALUES('fixture','preserved');
INSERT INTO versions(seq,created_at,author,message,mode,ir_version,state,parent_seq,rollback_of,stats_json)
  VALUES(7,'2026-07-20T14:00:00Z','fixture','historical','xds','ir-fixture','effective',0,0,'{}');
INSERT INTO publish_runs(state,base_hash,errors_json,diff_json,created_at,updated_at)
  VALUES('EFFECTIVE','fixture-hash','[]','{}','2026-07-20T14:00:00Z','2026-07-20T14:01:00Z');
INSERT INTO users(id,username,password_hash,created_at)
  VALUES(11,'fixture-admin','fixture-phc','2026-07-20T14:00:00Z');
INSERT INTO certificates(name,sans_json,not_after,updated_at)
  VALUES('fixture-cert','["fixture.example"]',NULL,'2026-07-20T14:00:00Z');
`); err != nil {
		t.Fatal(err)
	}
	if err := database.Close(); err != nil {
		t.Fatal(err)
	}

	cfg := testConfig("127.0.0.1:0")
	cfg.DataDir = dataDir
	cfg.Deliver.XDS.AdminAddress = "127.0.0.1:29901"
	app, err := NewApp(cfg, nil, discardLog())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = app.Close() })
	ctx := context.Background()
	if value, ok, err := app.store.GetSetting(ctx, "fixture"); err != nil || !ok || value != "preserved" {
		t.Fatalf("setting = %q, %v, %v", value, ok, err)
	}
	if version, err := app.store.GetVersion(ctx, 7); err != nil || version.Author != "fixture" || version.State != "effective" {
		t.Fatalf("version = %+v, %v", version, err)
	}
	if user, err := app.store.UserByUsername(ctx, "fixture-admin"); err != nil || user.PasswordHash != "fixture-phc" || !user.PasswordUpdatedAt.Equal(user.CreatedAt) {
		t.Fatalf("user = %+v, %v", user, err)
	}
	if certificate, err := app.store.GetCertificate(ctx, "fixture-cert"); err != nil || certificate.Name != "fixture-cert" || certificate.Subject != "" {
		t.Fatalf("certificate = %+v, %v", certificate, err)
	}
	now := time.Date(2026, 7, 24, 12, 0, 0, 0, time.UTC)
	if err := app.store.CreateSession(ctx, store.Session{
		TokenHash: "post-upgrade-token", UserID: 11, CreatedAt: now, ExpiresAt: now.Add(time.Hour), AbsoluteExpiresAt: now.Add(24 * time.Hour),
	}); err != nil {
		t.Fatalf("create post-upgrade session: %v", err)
	}
	if _, err := app.store.CreatePublishRun(ctx, store.PublishRun{State: "EFFECTIVE", TriggerBy: "post-upgrade"}); err != nil {
		t.Fatalf("create post-upgrade publish run: %v", err)
	}
	for path, want := range paths {
		got, err := os.ReadFile(filepath.Join(dataDir, path))
		if err != nil || !bytes.Equal(got, want) {
			t.Fatalf("persistent file %s = %q, %v; want %q", path, got, err, want)
		}
	}
}

func TestAppCompositionMatrix(t *testing.T) {
	envoyPath := filepath.Join(t.TempDir(), "envoy")
	if err := os.WriteFile(envoyPath, []byte("#!/bin/sh\necho 'envoy version: build/1.39.0/Clean'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ESGW_ENVOY_PATH", envoyPath)
	for _, tc := range []struct {
		name    string
		mode    string
		managed bool
	}{
		{name: "xds file-only", mode: config.ModeXDS},
		{name: "xds managed", mode: config.ModeXDS, managed: true},
		{name: "static file-only", mode: config.ModeStatic},
		{name: "static managed", mode: config.ModeStatic, managed: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg := testConfig("127.0.0.1:18000")
			cfg.DataDir = t.TempDir()
			cfg.Deliver.Mode = tc.mode
			cfg.Deliver.XDS.NodeCluster = config.DefaultNodeCluster
			cfg.Deliver.XDS.AdminAddress = "unix:///tmp/esgw-matrix-admin.sock"
			cfg.Deliver.Static.OutputPath = filepath.Join(cfg.DataDir, "envoy", "envoy.yaml")
			cfg.Proc.Enabled = tc.managed
			if tc.managed && tc.mode == config.ModeXDS {
				certDir, err := filepath.Abs("../../testdata/certs")
				if err != nil {
					t.Fatal(err)
				}
				cfg.Deliver.XDS.TLS = &config.XDSTLSConfig{
					CertFile: filepath.Join(certDir, "www.crt"), KeyFile: filepath.Join(certDir, "www.key"),
					CAFile: filepath.Join(certDir, "ca.crt"), ClientCertFile: filepath.Join(certDir, "client.crt"),
					ClientKeyFile: filepath.Join(certDir, "client.key"),
				}
			}
			configDir := filepath.Join(cfg.DataDir, "config.d")
			if err := os.MkdirAll(configDir, 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(configDir, "gateway.yaml"), []byte(appDraft), 0o600); err != nil {
				t.Fatal(err)
			}
			app, err := NewApp(cfg, nil, discardLog())
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = app.Close() })
			if (app.xds != nil) != (tc.mode == config.ModeXDS) || (app.static != nil) != (tc.mode == config.ModeStatic) {
				t.Fatalf("mode composition xds=%v static=%v", app.xds != nil, app.static != nil)
			}
			if (app.supervisor != nil) != tc.managed {
				t.Fatalf("managed composition supervisor=%v", app.supervisor != nil)
			}
			if app.discovery == nil {
				t.Fatal("discovery composition is missing")
			}
			if tc.managed && tc.mode == config.ModeXDS {
				bootstrapPath := filepath.Join(cfg.DataDir, "envoy", "bootstrap.yaml")
				payload, err := os.ReadFile(bootstrapPath)
				if err != nil {
					t.Fatalf("managed xDS bootstrap: %v", err)
				}
				if !strings.Contains(string(payload), "envoy.transport_sockets.tls") ||
					!strings.Contains(string(payload), cfg.Deliver.XDS.TLS.ClientCertFile) ||
					!strings.Contains(string(payload), cfg.Deliver.XDS.TLS.CAFile) {
					t.Fatalf("managed xDS TLS bootstrap missing configured material:\n%s", payload)
				}
			}
			if tc.mode == config.ModeStatic {
				if _, err := os.Stat(cfg.Deliver.Static.OutputPath); err != nil {
					t.Fatalf("static artifact: %v", err)
				}
			}
			response := appRequest(t, app.Handler(), http.MethodPost, "/api/v1/auth/bootstrap", map[string]string{
				"username": "admin", "password": "long-enough-password",
			}, nil)
			if response.Code != http.StatusCreated {
				t.Fatalf("bootstrap = %d %s", response.Code, response.Body.String())
			}
			cookie := response.Result().Cookies()[0]
			response = appRequest(t, app.Handler(), http.MethodGet, "/api/v1/config/draft", nil, cookie)
			var draft struct {
				ResourceVersion string `json:"resourceVersion"`
			}
			if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &draft) != nil {
				t.Fatalf("draft = %d %s", response.Code, response.Body.String())
			}
			response = appRequest(t, app.Handler(), http.MethodPost, "/api/v1/config/preview", map[string]any{
				"expectedResourceVersion": draft.ResourceVersion, "envoyValidate": false,
			}, cookie)
			if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"mode":"`+tc.mode+`"`) {
				t.Fatalf("runtime mode preview = %d %s", response.Code, response.Body.String())
			}
		})
	}
}

func appRequest(t *testing.T, handler http.Handler, method, target string, body any, cookie *http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	var content []byte
	if body != nil {
		var err error
		content, err = json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
	}
	request := httptest.NewRequestWithContext(context.Background(), method, target, bytes.NewReader(content))
	if body != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	if method != http.MethodGet && method != http.MethodHead {
		request.Header.Set("X-ESGW-Request", "1")
	}
	if cookie != nil {
		request.AddCookie(cookie)
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}
