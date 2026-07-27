package xds

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"fmt"
	"log/slog"
	"net"
	"os"

	"google.golang.org/grpc/credentials"
)

// LoadServerTLS loads the ADS server identity and optional client trust roots.
// A non-empty clientCAFile enables mutual TLS and requires a verified client cert.
func LoadServerTLS(certFile, keyFile, clientCAFile string) (*tls.Config, error) {
	certificate, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		return nil, fmt.Errorf("load server certificate: %w", err)
	}
	config := &tls.Config{
		MinVersion:   tls.VersionTLS12,
		Certificates: []tls.Certificate{certificate},
	}
	if clientCAFile == "" {
		return config, nil
	}
	pem, err := os.ReadFile(clientCAFile)
	if err != nil {
		return nil, fmt.Errorf("read client CA %q: %w", clientCAFile, err)
	}
	clientCAs := x509.NewCertPool()
	if !clientCAs.AppendCertsFromPEM(pem) {
		return nil, fmt.Errorf("client CA %q does not contain a parseable PEM certificate", clientCAFile)
	}
	config.ClientCAs = clientCAs
	config.ClientAuth = tls.RequireAndVerifyClientCert
	return config, nil
}

type loggingTransportCredentials struct {
	credentials.TransportCredentials
	log *slog.Logger
}

func (c *loggingTransportCredentials) ServerHandshake(rawConn net.Conn) (net.Conn, credentials.AuthInfo, error) {
	conn, authInfo, err := c.TransportCredentials.ServerHandshake(rawConn)
	if err != nil {
		c.log.Warn("xds: TLS handshake rejected", "remote", rawConn.RemoteAddr().String(), "error", err)
	}
	return conn, authInfo, err
}

func (c *loggingTransportCredentials) ClientHandshake(
	ctx context.Context,
	authority string,
	rawConn net.Conn,
) (net.Conn, credentials.AuthInfo, error) {
	return c.TransportCredentials.ClientHandshake(ctx, authority, rawConn)
}

func (c *loggingTransportCredentials) Clone() credentials.TransportCredentials {
	return &loggingTransportCredentials{
		TransportCredentials: c.TransportCredentials.Clone(),
		log:                  c.log,
	}
}

func loggingServerCredentials(config *tls.Config, log *slog.Logger) credentials.TransportCredentials {
	return &loggingTransportCredentials{
		TransportCredentials: credentials.NewTLS(config),
		log:                  log,
	}
}
