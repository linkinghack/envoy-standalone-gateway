# T1：配置 schema —— `deliver.xds.tls` 与非 loopback 放行

## 目标

esgw.yaml 支持 `deliver.xds.tls.{certFile,keyFile,clientCAFile,caFile,clientCertFile,clientKeyFile}`，strict decode 生效；证书/CA 可解析性在配置加载期前置校验；`validateListen` 按 tls 是否启用放行非 loopback 监听。

## 上游设计

- [../technical_design.md](../technical_design.md) §2（schema、校验规则、config 与 crypto 边界）
- [下发层设计 §2.7](../../../system_design/260717-1-deliver-layer-design.md)（硬校验语义）

## 涉及代码

- `internal/config/config.go`：`XDSConfig`（现状 :124-134，含「P2 预留」注释需改写）、`validateListen`（:408-433，单参数 → 双参数）、`Config.validate` 调用点（:279）、`XDSTLSConfig` 新类型。

## 执行步骤

1. 新增 `XDSTLSConfig{CertFile, KeyFile, ClientCAFile, CAFile, ClientCertFile, ClientKeyFile string}`；`XDSConfig` 增加 `TLS *XDSTLSConfig \`json:"tls"\``；改写「P2 预留」注释为已实现语义。
2. `validate()` 中新增 tls 校验块：
   - `tls != nil`：`certFile`/`keyFile` 必填，`tls.LoadX509KeyPair` 试解析；
   - `clientCAFile` 非空：`x509.NewCertPool().AppendCertsFromPEM` 必须为 true；
   - `caFile` 非空：同上可解析性校验；
   - `clientCertFile`/`clientKeyFile` 成对出现，非空时 `tls.LoadX509KeyPair` 试解析；`clientCAFile` 非空时二者必填（mTLS 下 bootstrap 必须携带客户端身份）；
   - `caFile == "" && clientCAFile == ""` → 报错（无法为接入 bootstrap 提供信任锚，technical_design §2.1/§4）。
3. `validateListen(listen string, tlsEnabled bool)`：非 loopback 且 `!tlsEnabled` 维持拒绝（错误信息改为引用 `deliver.xds.tls`，去掉 "reserved for P2" 字样）；`tlsEnabled` 放行；loopback 均合法。更新 `Config.validate` 调用点与函数注释。
4. `applyDefaults` 不动 `TLS`。

## 测试

`internal/config/config_test.go` 增补：

- strict decode：`tls` 全字段/部分字段/未知子字段（拒绝）；
- 正向：tls 完整 + 非 loopback 放行；tls + loopback 放行；无 tls + loopback 不变；
- 负向：无 tls + 非 loopback 拒绝（错误信息含 `deliver.xds.tls`）；缺 keyFile；cert/key 不配对；CA 不可解析；caFile/clientCAFile 双空；clientCAFile 设置但缺 clientCertFile/clientKeyFile；clientCertFile/clientKeyFile 缺其一。
- 证书材料可先用临时自签（testhelper 生成）或等 T4 的 testdata 证书——优先临时生成，避免跨 task 依赖。

## 验收

- `go test ./internal/config/` 全绿；存量测试零改动通过（默认明文行为不变）。
- 对应 requirements A1、A2。

## 进展记录

- 2026-07-27：新增 `XDSTLSConfig` 六字段与 `XDSConfig.TLS` 指针，strict decode 已覆盖全字段、部分字段和未知子字段。
- 2026-07-27：配置加载期完成服务端/客户端证书密钥配对解析、CA PEM 解析、信任锚和 mTLS 客户端身份约束校验。
- 2026-07-27：`validateListen` 演进为 `(listen, tlsEnabled)`；明文非 loopback 继续拒绝，启用 TLS 后放行全部网卡、非 loopback IP 和主机名，loopback 两种模式均合法。
- 2026-07-27：`go test -count=1 ./internal/config/` 通过；沙箱外 `go test -count=1 ./...` 除既有 macOS `/proc` 假设导致的 `internal/proc.TestSupervisorAdoptsVerifiedProcessWithoutSpawn` 外其余包通过；`git diff --check` 通过。
