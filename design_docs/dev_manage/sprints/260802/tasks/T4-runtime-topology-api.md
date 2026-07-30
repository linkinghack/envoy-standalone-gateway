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
