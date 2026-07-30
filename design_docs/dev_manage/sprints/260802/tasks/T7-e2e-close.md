# T7：真实链路、文档与 Sprint 收口

## 目标

以真实 Envoy 证明 Graph 配置到发布、生效拓扑和指标的完整闭环，更新用户
文档、嵌入产物与 Sprint 证据。

## 步骤

1. 增加 Graph HTTP 配置→validate→preview→publish→200 e2e。
2. 覆盖 weighted/Policy、L4、外部修改 409。
3. xDS/static 下断言真实 topology edge 与 Endpoint health。
4. 发送真实流量并断言 QPS/连接/2xx/5xx overlay。
5. 更新 configuration/operations 文档与截图/可访问操作说明。
6. 生成嵌入式控制台，跑全量 Go/Web/API/e2e/packaging 门禁。
7. 更新 plan/requirements 验收证据并关闭 Sprint。

## 验收

- A1~A8 均有可复现证据。
- 全仓 CI 绿色。
- 每个 Task 保持独立、清晰 commit；无巨型收尾提交。
