# Sprint 260801 技术设计：xDS 可选 mTLS

## 0. 上游依据

- 需求：NFR-5（[01-initial-requirements-analysis.md](../../requirements/01-initial-requirements-analysis.md)）
- 终审决策：[02-security-functional-enhance.md 决策记录 D1](../../requirements/02-security-functional-enhance.md#决策记录2026-07-27)
- 系统设计：[260717-1 下发层设计 §2.7](../../system_design/260717-1-deliver-layer-design.md)（「非 loopback 必须配置 tls」硬校验与 tls 字段预留——本冲刺把预留落地，§2.7 文档同步归 T6）

## 1. 设计原则

1. **可选、默认零变化**：不配 `deliver.xds.tls` 时，配置校验、ADS server、接入 bootstrap 的行为与产物逐字节不变（既有 golden/e2e 不动）。
2. **单档语义**：`tls` 存在即强制 TLS（不存在「配了 tls 但仍接受明文」的档位）；`clientCAFile` 存在即升级 mTLS（`RequireAndVerifyClientCert`）。不给「仅 TLS 不校验客户端身份却跨主机」之外的复杂档位。
3. **错误前置**：证书/私钥/CA 的形态与可解析性在 esgw 配置加载期校验，不拖到首个连接。
4. **无新依赖**：stdlib `crypto/tls`、`crypto/x509` + 已有 `google.golang.org/grpc/credentials`；Envoy 侧用现有 go-control-plane 类型。

## 2. 配置 schema（T1）

esgw.yaml 新增（`internal/config/config.go`）：

```yaml
deliver:
  xds:
    listen: 0.0.0.0:18000        # 非 loopback 时 tls 必填
    tls:                          # 可选；存在即 ADS 仅接受 TLS
      certFile: /etc/esgw/xds/server.crt    # 必填（tls 存在时），PEM；ADS 服务端证书
      keyFile: /etc/esgw/xds/server.key     # 必填且与 certFile 配对
      clientCAFile: /etc/esgw/xds/client-ca.crt  # 可选；存在即 mTLS（强制校验客户端证书）
      caFile: /etc/esgw/xds/ca.crt          # 可选；Envoy 校验 ADS 服务端证书的信任锚，缺省 = clientCAFile
      clientCertFile: /etc/esgw/xds/client.crt   # 可选；写入接入 bootstrap 的客户端身份（与 clientKeyFile 成对）
      clientKeyFile: /etc/esgw/xds/client.key    # clientCAFile 存在时必填（mTLS 下 bootstrap 必须携带客户端身份）
```

Go 结构：

```go
type XDSConfig struct {
    Listen       string         `json:"listen"`
    NodeID       string         `json:"nodeID"`
    NodeCluster  string         `json:"nodeCluster"`
    AdminAddress string         `json:"adminAddress"`
    AckTimeout   protocol.Duration `json:"ackTimeout"`
    TLS          *XDSTLSConfig  `json:"tls"` // nil = 明文（现状）
}

type XDSTLSConfig struct {
    CertFile       string `json:"certFile"`       // ADS 服务端证书
    KeyFile        string `json:"keyFile"`
    ClientCAFile   string `json:"clientCAFile"`   // 存在即 mTLS
    CAFile         string `json:"caFile"`         // Envoy 侧信任锚，缺省 = ClientCAFile
    ClientCertFile string `json:"clientCertFile"` // 接入 bootstrap 的客户端身份
    ClientKeyFile  string `json:"clientKeyFile"`
}
```

同时删除 `XDSConfig` 注释中「TLS 字段为 P2 预留」的说法，改为指向本节。

### 2.1 校验规则（`Config.validate`）

- `tls != nil` 时：
  - `certFile`、`keyFile` 均必填（缺一报错）；`tls.LoadX509KeyPair` 试解析，配对/PEM 错误前置到配置加载。
  - `clientCAFile` 非空时：读文件、`x509.NewCertPool().AppendCertsFromPEM` 必须为 true（不可解析报错）。
  - `caFile` 非空时：同 clientCAFile 的可解析性校验。
  - `clientCertFile`/`clientKeyFile` 成对出现（缺一报错），非空时 `tls.LoadX509KeyPair` 试解析；**`clientCAFile` 非空（服务端强制 mTLS）时二者必填**——否则 bootstrap 渲染不出能通过握手的客户端身份。
  - `caFile == "" && clientCAFile == ""` → 报错（Envoy 侧无信任锚可写入 bootstrap，见 §4.3）。
- `validateListen(listen, tlsEnabled bool)`（签名变更，`config.go:408` 现状为单参数）：
  - 非 loopback 且 `!tlsEnabled` → 维持拒绝，错误信息更新为「non-loopback listen requires deliver.xds.tls」。
  - 非 loopback 且 `tlsEnabled` → 放行（§2.7 硬校验的正式形态）。
  - loopback 无论是否 tls 均合法（tls + loopback = 同机加固，允许）。
- `applyDefaults` 不触碰 `TLS`（零值 nil 即明文默认）。

### 2.2 配置层与 crypto 的边界

`internal/config` 直接 import `crypto/tls`、`crypto/x509` 做试解析（叶子包、无循环依赖）；**不**向外导出 `*tls.Config`——服务端 `*tls.Config` 的构建归 xds 包（§3），避免 config 包承载 crypto 策略。

## 3. ADS server TLS（T2）

现状：`internal/deliver/xds/server.go:189` `grpc.NewServer()` 零 option。

改动：

1. 新增 `internal/deliver/xds/tls.go`：

```go
// LoadServerTLS 由配置路径构建服务端 *tls.Config。
// MinVersion 硬编码 TLS 1.2；clientCAFile 非空时
// ClientAuth = RequireAndVerifyClientCert。
func LoadServerTLS(certFile, keyFile, clientCAFile string) (*tls.Config, error)
```

2. `NewServer` 签名演进为 `NewServer(nodeID string, tlsCfg *tls.Config, log *slog.Logger) *Server`（`tlsCfg == nil` 保持明文）。`Serve` 中：

```go
var opts []grpc.ServerOption
if s.tlsCfg != nil {
    opts = append(opts, grpc.Creds(credentials.NewTLS(s.tlsCfg)))
}
grpcSrv := grpc.NewServer(opts...)
```

3. 调用点仅 `internal/core/app.go:110`：`cfg.Deliver.XDS.TLS != nil` 时先 `LoadServerTLS`（失败即启动失败），再传入 `NewServer`。

4. 证书热加载：v1 不做——更换证书 = 重启 esgw（文档说明，见 T6）。理由：xDS 连接是长连接，热轮换需要 `GetCertificate` 回调 + 文件监听，复杂度与收益不匹配 1.0.0 范围。

### 3.1 测试

- `tls_test.go`：路径错误、配对错误、CA 不可解析三类负向；正向产出 `MinVersion/ClientAuth` 断言。
- `server_test.go` 增补：TLS server + 正确/缺失/错误 CA 签名的客户端三向握手矩阵（loopback，bufconn 或真实 127.0.0.1 端口）；明文 server 回归不变。

## 4. 接入 bootstrap transport（T3）

现状：`internal/deliver/xds/bootstrap.go` 的 `esgw_xds` static cluster 仅显式 h2，无 `transport_socket`。

改动：

1. `BootstrapOpts` 增加（指针、nil = 明文现状）：

```go
type BootstrapTLSOpts struct {
    CertFile string // 客户端证书（mTLS）；与 KeyFile 成对，可空 = 仅校验服务端
    KeyFile  string
    CAFile   string // 校验 ADS 服务端证书的 CA，tls 启用时必填
}
// BootstrapOpts.TLS *BootstrapTLSOpts
```

2. `buildBootstrap` 在 `opts.TLS != nil` 时为 `esgw_xds` cluster 设置：

```go
TransportSocket: &corev3.TransportSocket{
    Name: "envoy.transport_sockets.tls",
    ConfigType: &corev3.TransportSocket_TypedConfig{TypedConfig: any(UpstreamsTlsContext)},
}
// UpstreamTlsContext.CommonTlsContext:
//   TlsCertificates: [{CertificateChain:{Filename:CertFile}, PrivateKey:{Filename:KeyFile}}]  // 客户端证书非空时
//   ValidationContext: {TrustedCa:{Filename:CAFile}}
```

不做 SAN 匹配固定值：部署方证书 CN/SAN 各异，v1 信任锚即 CA；需要 SAN 钉扎的部署属 M3 增强（文档说明）。`sni` 不设置（IP/主机名直连语义由部署方自行保证证书覆盖）。

3. 两个调用点（`cmd/esgw/bootstrap.go`、`internal/core/app.go:386`）从 `cfg.Deliver.XDS.TLS` 装配 `BootstrapTLSOpts`：

| BootstrapTLSOpts 字段 | 取值 |
|---|---|
| `CAFile` | `tls.caFile`，为空时取 `tls.clientCAFile`（校验规则保证至少其一非空，§2.1） |
| `CertFile` / `KeyFile` | `tls.clientCertFile` / `tls.clientKeyFile`（Envoy 的客户端身份；`clientCAFile` 启用 mTLS 时必填，§2.1） |

注意 `tls.certFile/keyFile` 是 **ADS 服务端**证书，只在 esgw 进程侧使用；写入 bootstrap 的客户端身份是独立的 `clientCertFile/clientKeyFile` 字段——同机部署时用户可指向同一张双 EKU 证书，但不强制。

4. golden：新增 `testdata/bootstrap-xds-tls/`（`esgw.yaml` + `want-bootstrap.yaml`），既有 `testdata/bootstrap-xds/` 明文 golden 不变。渲染仍走 PGV `Validate()` 自检与确定性 YAML（现有管线不动）。

### 4.1 私钥落盘说明

客户端私钥路径写入 bootstrap、由 Envoy 进程读盘——与托管私钥同属 D3 已知限制范畴，T6 文档统一声明（权限 0600、加密磁盘/tmpfs 等缓解）。

## 5. 测试证书材料（T4）

`testdata/certs/gen.go` 增补（有效期与现有约定一致）：

- `xds-server.crt` / `xds-server.key`：`ca.crt` 签发，ServerAuth EKU，SAN `esgw-xds.test` + IP SAN `127.0.0.1`（覆盖 loopback 与主机名两类 e2e 连接形态）。
- 客户端身份：现有 `client.crt`/`client.key`（ClientAuth EKU）由独立的 client CA（`client-ca.crt`）签发，与服务端 `ca.crt` 不同体系。e2e 从简采用同一 CA 体系：增补 `xds-client.crt` / `xds-client.key`（`ca.crt` 签发、ClientAuth EKU），`clientCAFile = ca.crt`、`caFile = ca.crt`。
- README 表格同步；golden 只引用路径与 SAN，重生成不抖动。

## 6. e2e（T5）

新增 `e2e/xds-mtls/`（结构对齐 `e2e/xds/`：Dockerfile、docker-compose.yaml、esgw.yaml、run.sh、README.md）：

- esgw 以 `deliver.xds.listen: 0.0.0.0:18000` + `tls: {certFile, keyFile, clientCAFile, caFile}` 启动（证书挂载自 `testdata/certs`）。
- Envoy 侧以导出的 mTLS bootstrap 接入。
- 断言：
  1. 正向：ADS 连接建立、S1 级场景发布生效、真实流量 200；
  2. 负向：以**无客户端证书**的 bootstrap 起第二个探测容器（或以 grpcurl 明文/无证书探测），连接被拒且 esgw 日志可见握手失败；
  3. 负向：错误 CA 签名的客户端证书被拒。
- `Makefile` 增加 `e2e-xds-mtls` target 并接入既有 e2e 聚合/CI job（对齐 `e2e-xds` 的接线方式）；本地全量 `make e2e` 与远端 CI 绿为 A5/A6 证据。

## 7. 文档同步（T6）

- `docs/security.md`：「1.0 明确边界」增补私钥明文落盘已知限制 + 缓解（0600/0700、dataDir 加密磁盘或 tmpfs、备份排除或加密、k8s 外部挂载 secret 逃生通道）；「已实现的保护」增补 xDS mTLS 能力与配置示例；证书更换 = 重启的运维说明。
- `docs/release.md`：首发检查单增加「已知限制：托管私钥明文落盘（见 security.md）」声明项。
- `docs/configuration.md`：进程配置表增补 `deliver.xds.tls.*` 六字段。
- `design_docs/system_design/260717-1-deliver-layer-design.md` §2.7：把「tls P2 预留」表述更新为已实现形态（字段、单档语义、重启换证）；§8 DL3 行注明 mTLS 部分已由 S14 落地，剩余多节点 node id 管理仍属 FR-3.6 专项。
- 决策记录 D3 执行要求的「Kubernetes 环境外部挂载 secret 逃生通道」在 security.md 如实描述（当前 Helm/manifests 是否已支持额外挂载，按现状如实写；不支持则写为操作指引而非产品能力）。

## 8. 风险与边界

| 风险 | 处置 |
|---|---|
| golden 抖动：tls golden 引用证书路径与 SAN，重生成证书会改 SAN 显示？ | golden 只含文件路径（`filename:`），不含证书内容；SAN 不进 bootstrap（v1 不做 SAN 匹配），故稳定 |
| 用户配置仅服务端 TLS（无客户端 CA） | schema 允许（`clientCAFile` 可空），bootstrap 仅设 ValidationContext；文档明示该档防窃听不防冒充接入 |
| 证书轮换 | v1 = 重启换证，文档声明；热加载列 M3 |
| `XDSConfig.TLS` 增字段破坏 strict decode 兼容 | 新增可选指针字段，旧配置无 `tls` 键行为不变；存量配置零迁移 |

## 9. macOS `/proc` 单测闭环（T7）

### 9.1 问题

`Supervisor.Start` 的接管单测直接以当前测试进程作为已记录 Envoy，并调用
Linux `/proc/<pid>/exe` 实现做身份校验。macOS 没有该 procfs 路径，导致
“接管已验证进程”失败；“keep 策略在 readiness 未确认时降级”则因同一个
`/proc` 错误提前降级而误通过，没有覆盖目标分支。

### 9.2 决策

1. 保留进程身份检查及接管安全语义；它用于防止 PID 复用后接管或信号误伤
   无关进程，不以跳过测试规避。
2. `Supervisor` 内部持有未导出的 `processIdentityChecker` 函数依赖，
   `NewSupervisor` 默认装配真实实现，公开构造签名与生产调用点不变；单元
   测试注入身份检查结果，仅验证接管策略和 readiness 分支。
3. 真实实现按 build tag 隔离：
   - Linux：继续以 `kill(pid, 0)` + `/proc/<pid>/exe` + `os.SameFile`
     判断存活和可执行文件身份；
   - 非 Linux：对正 PID 返回包含 `GOOS` 的明确“不支持，要求 Linux
     `/proc`”错误。部署目标仍为 Linux，macOS 只承诺构建和开发测试可用，
     不伪造弱身份判断。
4. 增加 Linux 平台测试覆盖当前进程匹配、二进制不匹配、已退出 PID；
   非 Linux 平台测试覆盖明确的不支持错误。Supervisor 单测额外覆盖身份
   不匹配时不接管、改走 epoch 0 新启动。

### 9.3 验收

- macOS `go test -count=1 ./internal/proc` 与全仓 `go test -p 1 ./...` 通过；
- `go test -race -count=1 ./internal/proc` 通过；
- Linux 容器实际执行 `process_identity_linux_test.go` 通过；
- `make portability-test` 的 linux/darwin × amd64/arm64 四目标构建通过。
