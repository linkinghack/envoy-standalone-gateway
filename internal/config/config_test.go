package config

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/linkinghack/envoy-standalone-gateway/internal/protocol"
)

func defaultConfig() *Config {
	return &Config{
		DataDir: DefaultDataDir,
		Deliver: DeliverConfig{
			Mode: ModeXDS,
			XDS: XDSConfig{
				Listen:       DefaultListen,
				NodeID:       DefaultNodeID,
				NodeCluster:  DefaultNodeCluster,
				AdminAddress: DefaultAdminAddress,
				AckTimeout:   protocol.Duration{Duration: DefaultAckTimeout},
			},
			Static: StaticConfig{OutputPath: filepath.Join(DefaultDataDir, "envoy", "envoy.yaml")},
		},
		Proc: ProcConfig{
			LiveTimeout: protocol.Duration{Duration: defaultLiveTimeout}, DrainTime: protocol.Duration{Duration: defaultDrainTime},
			ParentShutdownTime: protocol.Duration{Duration: defaultParentShutdown}, AdoptPolicy: DefaultAdoptPolicy,
			RestartBackoff: RestartBackoffConfig{
				Initial: protocol.Duration{Duration: defaultBackoffInitial}, Max: protocol.Duration{Duration: defaultBackoffMax},
				ResetAfter: protocol.Duration{Duration: defaultBackoffResetAfter}, GiveUpPer10m: defaultGiveUpPer10m,
			},
		},
		API: APIConfig{Listen: DefaultAPIListen, Topology: DefaultTopology},
		State: StateConfig{
			ReadyInterval: protocol.Duration{Duration: 10 * time.Second}, StatsInterval: protocol.Duration{Duration: 10 * time.Second},
			ClustersInterval: protocol.Duration{Duration: 15 * time.Second}, ConfigInterval: protocol.Duration{Duration: time.Minute},
			CertsInterval: protocol.Duration{Duration: 5 * time.Minute},
		},
		Disco: DiscoConfig{
			Enabled: DiscoAuto, ResyncInterval: protocol.Duration{Duration: 10 * time.Minute},
			CacheSyncTimeout: protocol.Duration{Duration: 30 * time.Second},
		},
	}
}

func TestLoadFile(t *testing.T) {
	certDir, err := filepath.Abs("../../testdata/certs")
	if err != nil {
		t.Fatalf("resolve test certificate directory: %v", err)
	}
	serverCert := filepath.Join(certDir, "www.crt")
	serverKey := filepath.Join(certDir, "www.key")
	mismatchedKey := filepath.Join(certDir, "blog.key")
	caFile := filepath.Join(certDir, "ca.crt")
	clientCAFile := filepath.Join(certDir, "client-ca.crt")
	clientCert := filepath.Join(certDir, "client.crt")
	clientKey := filepath.Join(certDir, "client.key")
	invalidCAFile := filepath.Join(t.TempDir(), "invalid-ca.pem")
	if err := os.WriteFile(invalidCAFile, []byte("not a certificate\n"), 0o600); err != nil {
		t.Fatalf("write invalid CA fixture: %v", err)
	}

	tests := []struct {
		name    string
		content string // 写入临时文件的内容
		noFile  bool   // true 表示不写文件（模拟文件不存在）
		want    *Config
		wantErr string // 期望错误信息子串（与 want 互斥）
	}{
		{
			name:    "文件不存在返回错误（serve 要求显式配置）",
			noFile:  true,
			wantErr: "no such file",
		},
		{
			name:    "空文件 = 全默认值",
			content: "",
			want:    defaultConfig(),
		},
		{
			name:    "空文档 = 全默认值",
			content: "---\n",
			want:    defaultConfig(),
		},
		{
			name: "全字段",
			content: `
dataDir: /tmp/esgw-data
deliver:
  mode: xds
  xds:
    listen: 127.0.0.2:19000
    nodeID: edge-1
    nodeCluster: edge
    adminAddress: 127.0.0.1:9901
    ackTimeout: 30s
  static:
    outputPath: /tmp/esgw-data/rendered/envoy.yaml
proc:
  enabled: true
  envoyPath: /usr/local/bin/envoy
  baseID: 42
  liveTimeout: 20s
  drainTime: 5m
  parentShutdownTime: 8m
  adoptPolicy: restart
  restartBackoff:
    initial: 2s
    max: 20s
    resetAfter: 2m
    giveUpPer10m: 7
api:
  listen: 0.0.0.0:8080
  topology: sidecar
state:
  readyInterval: 2s
  statsInterval: 3s
  clustersInterval: 4s
  configInterval: 5s
  certsInterval: 6s
disco:
  enabled: on
  namespaces: [team-b, team-a, team-b]
  resyncInterval: 7m
  cacheSyncTimeout: 20s
`,
			want: &Config{
				DataDir: "/tmp/esgw-data",
				Deliver: DeliverConfig{
					Mode: ModeXDS,
					XDS: XDSConfig{
						Listen:       "127.0.0.2:19000",
						NodeID:       "edge-1",
						NodeCluster:  "edge",
						AdminAddress: "127.0.0.1:9901",
						AckTimeout:   protocol.Duration{Duration: 30 * time.Second},
					},
					Static: StaticConfig{OutputPath: "/tmp/esgw-data/rendered/envoy.yaml"},
				},
				Proc: ProcConfig{
					Enabled: true, EnvoyPath: "/usr/local/bin/envoy", BaseID: 42,
					LiveTimeout: protocol.Duration{Duration: 20 * time.Second}, DrainTime: protocol.Duration{Duration: 5 * time.Minute},
					ParentShutdownTime: protocol.Duration{Duration: 8 * time.Minute}, AdoptPolicy: "restart",
					RestartBackoff: RestartBackoffConfig{
						Initial: protocol.Duration{Duration: 2 * time.Second}, Max: protocol.Duration{Duration: 20 * time.Second},
						ResetAfter: protocol.Duration{Duration: 2 * time.Minute}, GiveUpPer10m: 7,
					},
				},
				API: APIConfig{Listen: "0.0.0.0:8080", Topology: "sidecar"},
				State: StateConfig{
					ReadyInterval: protocol.Duration{Duration: 2 * time.Second}, StatsInterval: protocol.Duration{Duration: 3 * time.Second},
					ClustersInterval: protocol.Duration{Duration: 4 * time.Second}, ConfigInterval: protocol.Duration{Duration: 5 * time.Second},
					CertsInterval: protocol.Duration{Duration: 6 * time.Second},
				},
				Disco: DiscoConfig{
					Enabled: DiscoOn, Namespaces: []string{"team-a", "team-b"},
					ResyncInterval:   protocol.Duration{Duration: 7 * time.Minute},
					CacheSyncTimeout: protocol.Duration{Duration: 20 * time.Second},
				},
			},
		},
		{
			name: "部分字段缺省项取默认值",
			content: `
deliver:
  xds:
    listen: "[::1]:18000"
`,
			want: func() *Config {
				c := defaultConfig()
				c.Deliver.XDS.Listen = "[::1]:18000"
				return c
			}(),
		},
		{
			name:    "未知 proc 嵌套字段报错",
			content: "proc:\n  enabled: true\n  killUnknown: true\n",
			wantErr: `unknown field "killUnknown"`,
		},
		{
			name: "tls 全字段 strict decode 通过且非 loopback 放行",
			content: fmt.Sprintf(`
deliver:
  xds:
    listen: 0.0.0.0:18000
    tls:
      certFile: %q
      keyFile: %q
      clientCAFile: %q
      caFile: %q
      clientCertFile: %q
      clientKeyFile: %q
`, serverCert, serverKey, clientCAFile, caFile, clientCert, clientKey),
			want: func() *Config {
				c := defaultConfig()
				c.Deliver.XDS.Listen = "0.0.0.0:18000"
				c.Deliver.XDS.TLS = &XDSTLSConfig{
					CertFile: serverCert, KeyFile: serverKey, ClientCAFile: clientCAFile,
					CAFile: caFile, ClientCertFile: clientCert, ClientKeyFile: clientKey,
				}
				return c
			}(),
		},
		{
			name: "tls 部分字段（服务端 TLS）strict decode 通过且 loopback 合法",
			content: fmt.Sprintf(`
deliver:
  xds:
    tls:
      certFile: %q
      keyFile: %q
      caFile: %q
`, serverCert, serverKey, caFile),
			want: func() *Config {
				c := defaultConfig()
				c.Deliver.XDS.TLS = &XDSTLSConfig{CertFile: serverCert, KeyFile: serverKey, CAFile: caFile}
				return c
			}(),
		},
		{
			name: "mTLS 允许 clientCAFile 同时作为 Envoy 信任锚",
			content: fmt.Sprintf(`
deliver:
  xds:
    tls:
      certFile: %q
      keyFile: %q
      clientCAFile: %q
      clientCertFile: %q
      clientKeyFile: %q
`, serverCert, serverKey, clientCAFile, clientCert, clientKey),
			want: func() *Config {
				c := defaultConfig()
				c.Deliver.XDS.TLS = &XDSTLSConfig{
					CertFile: serverCert, KeyFile: serverKey, ClientCAFile: clientCAFile,
					ClientCertFile: clientCert, ClientKeyFile: clientKey,
				}
				return c
			}(),
		},
		{
			name: "tls 未知子字段 strict decode 拒绝",
			content: fmt.Sprintf(`
deliver:
  xds:
    tls:
      certFile: %q
      keyFile: %q
      caFile: %q
      minimumVersion: "1.3"
`, serverCert, serverKey, caFile),
			wantErr: `unknown field "minimumVersion"`,
		},
		{
			name:    "多文档报错（esgw.yaml 为单文档）",
			content: "deliver:\n  mode: xds\n---\ndeliver:\n  mode: xds\n",
			wantErr: "single YAML document",
		},
		{
			name:    "mode 非法枚举",
			content: "deliver:\n  mode: grpc\n",
			wantErr: `deliver.mode "grpc" invalid`,
		},
		{
			name:    "mode: static 为合法枚举",
			content: "deliver:\n  mode: static\n",
			want: func() *Config {
				c := defaultConfig()
				c.Deliver.Mode = ModeStatic
				return c
			}(),
		},
		{
			name:    "非 loopback listen 拒绝：0.0.0.0",
			content: "deliver:\n  xds:\n    listen: 0.0.0.0:18000\n",
			wantErr: "deliver.xds.tls",
		},
		{
			name:    "非 loopback listen 拒绝：具体外网 IP",
			content: "deliver:\n  xds:\n    listen: 192.168.1.10:18000\n",
			wantErr: "deliver.xds.tls",
		},
		{
			name:    "非 loopback listen 拒绝：空 host 即全部网卡",
			content: "deliver:\n  xds:\n    listen: \":18000\"\n",
			wantErr: "deliver.xds.tls",
		},
		{
			name:    "非 loopback listen 拒绝：非 IP 字面量主机名无法静态判定",
			content: "deliver:\n  xds:\n    listen: gw.internal:18000\n",
			wantErr: "deliver.xds.tls",
		},
		{
			name: "tls 放行非 loopback 主机名",
			content: fmt.Sprintf(`
deliver:
  xds:
    listen: gw.internal:18000
    tls:
      certFile: %q
      keyFile: %q
      caFile: %q
`, serverCert, serverKey, caFile),
			want: func() *Config {
				c := defaultConfig()
				c.Deliver.XDS.Listen = "gw.internal:18000"
				c.Deliver.XDS.TLS = &XDSTLSConfig{CertFile: serverCert, KeyFile: serverKey, CAFile: caFile}
				return c
			}(),
		},
		{
			name:    "loopback 边界：127.0.0.0/8 全段接受",
			content: "deliver:\n  xds:\n    listen: 127.1.2.3:18000\n",
			want: func() *Config {
				c := defaultConfig()
				c.Deliver.XDS.Listen = "127.1.2.3:18000"
				return c
			}(),
		},
		{
			name:    "loopback 边界：localhost 按 loopback 接受（T1 取舍）",
			content: "deliver:\n  xds:\n    listen: localhost:18000\n",
			want: func() *Config {
				c := defaultConfig()
				c.Deliver.XDS.Listen = "localhost:18000"
				return c
			}(),
		},
		{
			name:    "listen 端口非法",
			content: "deliver:\n  xds:\n    listen: 127.0.0.1:notaport\n",
			wantErr: "invalid port",
		},
		{
			name:    "listen 缺端口不可解析",
			content: "deliver:\n  xds:\n    listen: 127.0.0.1\n",
			wantErr: "not a valid host:port",
		},
		{
			name:    "tls 缺 certFile",
			content: fmt.Sprintf("deliver:\n  xds:\n    tls:\n      keyFile: %q\n      caFile: %q\n", serverKey, caFile),
			wantErr: "certFile is required",
		},
		{
			name:    "tls 缺 keyFile",
			content: fmt.Sprintf("deliver:\n  xds:\n    tls:\n      certFile: %q\n      caFile: %q\n", serverCert, caFile),
			wantErr: "keyFile is required",
		},
		{
			name: "tls cert/key 不配对",
			content: fmt.Sprintf(`
deliver:
  xds:
    tls:
      certFile: %q
      keyFile: %q
      caFile: %q
`, serverCert, mismatchedKey, caFile),
			wantErr: "private key does not match public key",
		},
		{
			name: "tls cert 文件不可读",
			content: fmt.Sprintf(`
deliver:
  xds:
    tls:
      certFile: %q
      keyFile: %q
      caFile: %q
`, filepath.Join(certDir, "missing.crt"), serverKey, caFile),
			wantErr: "no such file",
		},
		{
			name: "tls CA PEM 不可解析",
			content: fmt.Sprintf(`
deliver:
  xds:
    tls:
      certFile: %q
      keyFile: %q
      caFile: %q
`, serverCert, serverKey, invalidCAFile),
			wantErr: "does not contain a parseable PEM certificate",
		},
		{
			name: "mTLS client CA PEM 不可解析",
			content: fmt.Sprintf(`
deliver:
  xds:
    tls:
      certFile: %q
      keyFile: %q
      clientCAFile: %q
      clientCertFile: %q
      clientKeyFile: %q
`, serverCert, serverKey, invalidCAFile, clientCert, clientKey),
			wantErr: "clientCAFile",
		},
		{
			name: "tls 缺少 Envoy 信任锚",
			content: fmt.Sprintf(`
deliver:
  xds:
    tls:
      certFile: %q
      keyFile: %q
`, serverCert, serverKey),
			wantErr: "caFile or clientCAFile is required",
		},
		{
			name: "mTLS 缺客户端身份",
			content: fmt.Sprintf(`
deliver:
  xds:
    tls:
      certFile: %q
      keyFile: %q
      clientCAFile: %q
      caFile: %q
`, serverCert, serverKey, clientCAFile, caFile),
			wantErr: "clientCertFile and clientKeyFile are required",
		},
		{
			name: "客户端证书缺 keyFile",
			content: fmt.Sprintf(`
deliver:
  xds:
    tls:
      certFile: %q
      keyFile: %q
      caFile: %q
      clientCertFile: %q
`, serverCert, serverKey, caFile, clientCert),
			wantErr: "clientCertFile and clientKeyFile must be configured together",
		},
		{
			name: "客户端私钥缺 certFile",
			content: fmt.Sprintf(`
deliver:
  xds:
    tls:
      certFile: %q
      keyFile: %q
      caFile: %q
      clientKeyFile: %q
`, serverCert, serverKey, caFile, clientKey),
			wantErr: "clientCertFile and clientKeyFile must be configured together",
		},
		{
			name: "客户端 cert/key 不配对",
			content: fmt.Sprintf(`
deliver:
  xds:
    tls:
      certFile: %q
      keyFile: %q
      caFile: %q
      clientCertFile: %q
      clientKeyFile: %q
`, serverCert, serverKey, caFile, clientCert, mismatchedKey),
			wantErr: "private key does not match public key",
		},
		{
			name:    "adminAddress 形态非法：非 unix:/// 前缀的相对 socket 路径",
			content: "deliver:\n  xds:\n    adminAddress: unix://run/esgw.sock\n",
			wantErr: "want unix:///<path> or host:port",
		},
		{
			name:    "adminAddress 形态非法：unix:/// 空路径",
			content: "deliver:\n  xds:\n    adminAddress: unix:///\n",
			wantErr: "empty socket path",
		},
		{
			name:    "adminAddress 形态非法：其他 scheme",
			content: "deliver:\n  xds:\n    adminAddress: tcp://127.0.0.1:9901\n",
			wantErr: "want unix:///<path> or host:port",
		},
		{
			name:    "adminAddress 形态非法：host:port 端口越界",
			content: "deliver:\n  xds:\n    adminAddress: 127.0.0.1:0\n",
			wantErr: "invalid port",
		},
		{
			name:    "ackTimeout 非法时长字符串",
			content: "deliver:\n  xds:\n    ackTimeout: soon\n",
			wantErr: "invalid duration",
		},
		{
			name:    "ackTimeout 非正值报错",
			content: "deliver:\n  xds:\n    ackTimeout: -5s\n",
			wantErr: "positive duration",
		},
		{
			name:    "static output 必须为绝对路径",
			content: "deliver:\n  static:\n    outputPath: relative/envoy.yaml\n",
			wantErr: "must be absolute",
		},
		{
			name:    "static runtime admin 必须为 UDS",
			content: "deliver:\n  mode: static\n  xds:\n    adminAddress: 127.0.0.1:9901\n",
			wantErr: "requires deliver.xds.adminAddress",
		},
		{
			name:    "parent shutdown 安全下限",
			content: "proc:\n  parentShutdownTime: 119s\n",
			wantErr: "at least 2m",
		},
		{
			name:    "live timeout 必须短于 parent shutdown",
			content: "proc:\n  liveTimeout: 3m\n  parentShutdownTime: 2m\n",
			wantErr: "must be shorter",
		},
		{
			name:    "adopt policy 严格枚举",
			content: "proc:\n  adoptPolicy: kill\n",
			wantErr: "proc.adoptPolicy",
		},
		{
			name:    "backoff initial 不超过 max",
			content: "proc:\n  restartBackoff:\n    initial: 31s\n    max: 30s\n",
			wantErr: "initial must not exceed max",
		},
		{
			name:    "api listen 必须显式 host",
			content: "api:\n  listen: :8080\n",
			wantErr: "host is empty",
		},
		{
			name:    "api topology 非法枚举",
			content: "api:\n  topology: unknown\n",
			wantErr: "api.topology",
		},
		{
			name:    "state interval 必须为正",
			content: "state:\n  statsInterval: -1s\n",
			wantErr: "state.statsInterval",
		},
		{
			name:    "disco enabled 严格枚举",
			content: "disco:\n  enabled: maybe\n",
			wantErr: "disco.enabled",
		},
		{
			name:    "disco namespace 必须是 DNS label",
			content: "disco:\n  namespaces: [Team_A]\n",
			wantErr: "invalid Kubernetes namespace",
		},
		{
			name: "disco namespace 数量有上限",
			content: func() string {
				namespaces := make([]string, MaxDiscoveryNamespaces+1)
				for index := range namespaces {
					namespaces[index] = fmt.Sprintf("team-%02d", index)
				}
				return "disco:\n  namespaces: [" + strings.Join(namespaces, ", ") + "]\n"
			}(),
			wantErr: "at most 32",
		},
		{
			name:    "disco resync interval 必须为正",
			content: "disco:\n  resyncInterval: -1s\n",
			wantErr: "disco.resyncInterval",
		},
		{
			name:    "disco cache sync timeout 必须为正",
			content: "disco:\n  cacheSyncTimeout: -1s\n",
			wantErr: "disco.cacheSyncTimeout",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "esgw.yaml")
			if !tt.noFile {
				if err := os.WriteFile(path, []byte(tt.content), 0o600); err != nil {
					t.Fatalf("write test file: %v", err)
				}
			}
			got, err := LoadFile(path)
			if tt.wantErr != "" {
				if err == nil {
					t.Fatalf("LoadFile() = %+v, want error containing %q", got, tt.wantErr)
				}
				if !strings.Contains(err.Error(), tt.wantErr) {
					t.Fatalf("LoadFile() error = %q, want substring %q", err, tt.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("LoadFile() unexpected error: %v", err)
			}
			if !reflect.DeepEqual(got, tt.want) {
				t.Errorf("LoadFile() = %+v, want %+v", *got, *tt.want)
			}
		})
	}
}
