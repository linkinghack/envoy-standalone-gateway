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

## 完成记录（2026-07-31）

- [x] static managed 真实浏览器从 Graph 创建共享 Policy 并挂到完整 Route，
  以一次 batch 保存两项 mutation，经 validate、preview、publish 和 Envoy
  hot restart 后持续返回 HTTP 200。
- [x] 真实浏览器覆盖外部 batch 更新造成的 409；本地 pending graph 保留，
  变更摘要仍可下载。发布历史继续满足线性 parent、effective 与 rollback。
- [x] static 与 xDS 均经认证调用 `/status/topology`，断言 Listener →
  VHost → Route → Cluster → Endpoint 的 source/target、Route hostname
  条件、backend/endpoint edge 与真实 Endpoint health。
- [x] static 真实流量后，运行拓扑显示非零 QPS/2xx，并保留 5xx、connection
  插槽；缺失值仍按 `—` 处理，不从配置权重推算流量。
- [x] L4 真实 Envoy 覆盖 TCP、两条 TLS passthrough SNI、未知 SNI 拒绝与
  UDP request/reply；修正测试容器复制 0600 私钥后的启动权限。
- [x] 修正真实 Envoy v1.39 structured `health_status` 解析，并去重 static
  bootstrap/active listener 的重复证据；兼容 legacy health 与 match 形态。
- [x] 更新 configuration、operations、build-validation 与 static/xDS e2e
  文档；Graph 三层身份明确不新增领域持久化。
- [x] 重新生成并提交 Go embed 控制台；OpenAPI/TypeScript/embed clean diff。
- [x] `make build test`、`make protocol-check`、`golangci-lint run ./...`、
  `npm run check`（37 Vitest、8 Playwright）、`make packaging-test docs-test
  portability-test` 全通过。
- [x] `make e2e-static-managed`（4 passed、1 环境条件 skipped）、
  `make e2e-xds`、`make e2e-l4` 全通过。
- [x] Kubernetes Helm lint、确定性渲染和 policycheck 通过；本机 GHCR
  对固定 kubeconform v0.7.0 镜像返回 registry denied，属于
  `docs/build-validation.md` 已记录的外部环境限制，schema 阶段留给远端 CI
  复核，不作为本 Sprint 功能阻断。
