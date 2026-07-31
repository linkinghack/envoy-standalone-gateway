# T4：真实运行拓扑 parser 与 API

## 目标

从同一次 Envoy admin 快照解析 Listener → VHost/route action → Cluster →
Endpoint 的真实生效拓扑，并以 typed OpenAPI 暴露。

## 步骤

1. 增加 TrafficTopology/Node/Edge/MetricRef 内部模型。
2. 使用 Envoy admin v3 typed config dump 解析 LDS/RDS/static inline/L4。
3. 区分 canonical owner 与 materialized resource path；Route 多 Listener、
   Certificate 多 Listener 不跨实例错误折叠。
4. 生成实际 Envoy hostname/SNI/path/method/header/query match 摘要。
5. 与 clusters health snapshot 合并，保留 unowned native resources。
6. 将 topology 原子写入 DataPlaneState。
7. 增加 `/status/topology` handler 与显式 OpenAPI schema。
8. 添加多版本、xDS/static、HTTP/L4、unknown Any、partial parse fixture。

## 验收

- 每条 edge 的 source/target 存在，ID 唯一、输出确定。
- 不从 draft/IR 补数据。
- malformed Any 不使整个状态不可用。
- 旧 `/status/*` API 兼容。

## 完成记录（2026-07-31）

- 已实现 `TrafficTopology`、typed Envoy admin v3 parser 与原子
  `DataPlaneState.Topology` 快照；拓扑只使用同次
  `/config_dump?include_eds` 和 `/clusters?format=json` 证据。
- 已覆盖 RDS、static inline、多 Listener materialized Route、HTTP match、
  TCP/TLS SNI、UDP、weighted cluster、terminal、endpoint health、unowned
  native cluster。
- 未知顶层或嵌套 Any 产生带 resource path 的 warning，并保留可解析子图。
- 已增加显式 `GET /api/v1/status/topology` OpenAPI schema、operation registry、
  Go/TypeScript 生成物及 handler contract 测试。
- L4 Envoy stat prefix 从 Listener 身份细化为 `rt/<route>/forward`，用于
  owner 与未来 route metric join；协议 schema 和领域持久化均未改变。
- 验证：`go test ./internal/state ./internal/api ./internal/api/contract
  ./internal/compile`、`npm run typecheck` 通过；全量 Go golden 因上述
  stat prefix 预期变更已刷新并人工核对，仅包含 prefix/version 派生变化。
