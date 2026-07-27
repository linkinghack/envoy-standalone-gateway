package xds

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	corev3 "github.com/envoyproxy/go-control-plane/envoy/config/core/v3"
	discoveryv3 "github.com/envoyproxy/go-control-plane/envoy/service/discovery/v3"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

type tlsFixtures struct {
	serverCert string
	serverKey  string
	serverCA   string
	clientCert string
	clientKey  string
	clientCA   string
	wrongKey   string
}

func loadTLSFixtures(t *testing.T) tlsFixtures {
	t.Helper()
	dir, err := filepath.Abs("../../../testdata/certs")
	if err != nil {
		t.Fatalf("resolve certificate fixtures: %v", err)
	}
	return tlsFixtures{
		serverCert: filepath.Join(dir, "www.crt"),
		serverKey:  filepath.Join(dir, "www.key"),
		serverCA:   filepath.Join(dir, "ca.crt"),
		clientCert: filepath.Join(dir, "client.crt"),
		clientKey:  filepath.Join(dir, "client.key"),
		clientCA:   filepath.Join(dir, "client-ca.crt"),
		wrongKey:   filepath.Join(dir, "blog.key"),
	}
}

func TestLoadServerTLS(t *testing.T) {
	fixtures := loadTLSFixtures(t)
	invalidCA := filepath.Join(t.TempDir(), "invalid-ca.pem")
	if err := os.WriteFile(invalidCA, []byte("not a certificate\n"), 0o600); err != nil {
		t.Fatalf("write invalid CA: %v", err)
	}

	tests := []struct {
		name         string
		certFile     string
		keyFile      string
		clientCAFile string
		wantErr      string
		wantMTLS     bool
	}{
		{name: "TLS", certFile: fixtures.serverCert, keyFile: fixtures.serverKey},
		{name: "mTLS", certFile: fixtures.serverCert, keyFile: fixtures.serverKey, clientCAFile: fixtures.clientCA, wantMTLS: true},
		{name: "missing certificate", certFile: filepath.Join(t.TempDir(), "missing.crt"), keyFile: fixtures.serverKey, wantErr: "load server certificate"},
		{name: "mismatched key", certFile: fixtures.serverCert, keyFile: fixtures.wrongKey, wantErr: "private key does not match public key"},
		{name: "missing client CA", certFile: fixtures.serverCert, keyFile: fixtures.serverKey, clientCAFile: filepath.Join(t.TempDir(), "missing-ca.crt"), wantErr: "read client CA"},
		{name: "invalid client CA", certFile: fixtures.serverCert, keyFile: fixtures.serverKey, clientCAFile: invalidCA, wantErr: "parseable PEM certificate"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			config, err := LoadServerTLS(test.certFile, test.keyFile, test.clientCAFile)
			if test.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), test.wantErr) {
					t.Fatalf("LoadServerTLS() error = %v, want substring %q", err, test.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("LoadServerTLS() unexpected error: %v", err)
			}
			if config.MinVersion != tls.VersionTLS12 {
				t.Errorf("MinVersion = %d, want TLS 1.2", config.MinVersion)
			}
			if len(config.Certificates) != 1 {
				t.Errorf("Certificates = %d, want 1", len(config.Certificates))
			}
			if test.wantMTLS {
				if config.ClientAuth != tls.RequireAndVerifyClientCert || config.ClientCAs == nil {
					t.Errorf("mTLS config = ClientAuth %v ClientCAs %v", config.ClientAuth, config.ClientCAs)
				}
			} else if config.ClientAuth != tls.NoClientCert || config.ClientCAs != nil {
				t.Errorf("TLS config unexpectedly requests client certificates: ClientAuth %v ClientCAs %v", config.ClientAuth, config.ClientCAs)
			}
		})
	}
}

func TestServerTLSHandshakeMatrix(t *testing.T) {
	fixtures := loadTLSFixtures(t)
	serverTLS, err := LoadServerTLS(fixtures.serverCert, fixtures.serverKey, fixtures.clientCA)
	if err != nil {
		t.Fatalf("LoadServerTLS: %v", err)
	}
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, nil))
	addr := serveOn(t, NewServer(testNodeID, serverTLS, logger))

	trustedServerCA := loadCertPool(t, fixtures.serverCA)
	trustedClient, err := tls.LoadX509KeyPair(fixtures.clientCert, fixtures.clientKey)
	if err != nil {
		t.Fatalf("load trusted client identity: %v", err)
	}
	untrustedClient, err := tls.LoadX509KeyPair(fixtures.serverCert, fixtures.serverKey)
	if err != nil {
		t.Fatalf("load untrusted client identity: %v", err)
	}

	tests := []struct {
		name        string
		certificate *tls.Certificate
		wantErr     bool
	}{
		{name: "trusted client", certificate: &trustedClient},
		{name: "missing client certificate", wantErr: true},
		{name: "client signed by wrong CA", certificate: &untrustedClient, wantErr: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			clientTLS := &tls.Config{
				MinVersion: tls.VersionTLS12,
				RootCAs:    trustedServerCA,
				ServerName: "www.example.com",
				NextProtos: []string{"h2"},
			}
			if test.certificate != nil {
				clientTLS.Certificates = []tls.Certificate{*test.certificate}
			}
			dialer := &tls.Dialer{Config: clientTLS}
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			conn, err := dialer.DialContext(ctx, "tcp", addr)
			if test.wantErr {
				if err != nil {
					return
				}
				// With TLS 1.3 the peer alert can arrive immediately after DialContext
				// returns. Force a read so the client observes the server-side rejection.
				_ = conn.SetDeadline(time.Now().Add(time.Second))
				_, err = conn.Read(make([]byte, 1))
				_ = conn.Close()
				if err == nil {
					t.Fatal("TLS connection remained usable, want client certificate rejection")
				}
				var netErr net.Error
				if errors.As(err, &netErr) && netErr.Timeout() {
					t.Fatal("TLS connection remained open until deadline, want client certificate rejection")
				}
				return
			}
			if err != nil {
				t.Fatalf("TLS handshake failed: %v", err)
			}
			_ = conn.Close()
		})
	}
	if !strings.Contains(logs.String(), "xds: TLS handshake rejected") {
		t.Fatalf("TLS rejection log missing from %q", logs.String())
	}
}

func TestTLSServerRejectsPlaintextADS(t *testing.T) {
	fixtures := loadTLSFixtures(t)
	serverTLS, err := LoadServerTLS(fixtures.serverCert, fixtures.serverKey, "")
	if err != nil {
		t.Fatalf("LoadServerTLS: %v", err)
	}
	addr := serveOn(t, NewServer(testNodeID, serverTLS, nil))

	conn, err := grpc.NewClient(addr, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatalf("grpc.NewClient: %v", err)
	}
	defer func() { _ = conn.Close() }()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	stream, err := discoveryv3.NewAggregatedDiscoveryServiceClient(conn).StreamAggregatedResources(ctx)
	if err != nil {
		return
	}
	if err := stream.Send(&discoveryv3.DiscoveryRequest{Node: &corev3.Node{Id: testNodeID}}); err != nil {
		return
	}
	if _, err := stream.Recv(); err == nil {
		t.Fatal("plaintext ADS connection succeeded against TLS server")
	}
}

func loadCertPool(t *testing.T, path string) *x509.CertPool {
	t.Helper()
	pem, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read CA %s: %v", path, err)
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(pem) {
		t.Fatalf("parse CA %s", path)
	}
	return pool
}
