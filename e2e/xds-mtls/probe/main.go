package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"flag"
	"fmt"
	"os"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:28000", "ADS address")
	caFile := flag.String("ca", "", "server CA PEM")
	certFile := flag.String("cert", "", "optional client certificate PEM")
	keyFile := flag.String("key", "", "optional client private key PEM")
	flag.Parse()

	pemBytes, err := os.ReadFile(*caFile)
	if err != nil {
		fail("read CA", err)
	}
	roots := x509.NewCertPool()
	if !roots.AppendCertsFromPEM(pemBytes) {
		fail("parse CA", fmt.Errorf("no certificates found"))
	}
	tlsConfig := &tls.Config{
		MinVersion: tls.VersionTLS12,
		RootCAs:    roots,
		ServerName: "127.0.0.1",
	}
	if *certFile != "" || *keyFile != "" {
		if *certFile == "" || *keyFile == "" {
			fail("load client identity", fmt.Errorf("cert and key must be paired"))
		}
		identity, loadErr := tls.LoadX509KeyPair(*certFile, *keyFile)
		if loadErr != nil {
			fail("load client identity", loadErr)
		}
		// Always send the selected identity even when the server's acceptable-CA
		// list does not name its issuer, so wrong-CA tests exercise verification
		// instead of degenerating into the no-certificate case.
		tlsConfig.GetClientCertificate = func(*tls.CertificateRequestInfo) (*tls.Certificate, error) {
			return &identity, nil
		}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	conn, err := grpc.DialContext(
		ctx,
		*addr,
		grpc.WithTransportCredentials(credentials.NewTLS(tlsConfig)),
		grpc.WithBlock(),
		grpc.WithReturnConnectionError(),
	)
	if err != nil {
		fail("connect", err)
	}
	_ = conn.Close()
	fmt.Println("connected")
}

func fail(stage string, err error) {
	_, _ = fmt.Fprintf(os.Stderr, "%s: %v\n", stage, err)
	os.Exit(1)
}
