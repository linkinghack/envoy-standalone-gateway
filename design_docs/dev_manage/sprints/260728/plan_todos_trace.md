# Sprint 260728 任务拆分与进展追踪

| ID | 任务 | 状态 | 验收 |
|---|---|---|---|
| T1 | 发布确认、superseded、timeout recheck 与异步回滚不变量 | 已完成 | store/conf unit + state integration |
| T2 | 双视角 preview、publish run 与版本 API/OpenAPI | 已完成 | contract + API integration + snapshot concurrency |
| T3 | JSON Schema 表单与 YAML 无损双向编辑 | 已完成 | schema form unit + real API round-trip + responsive UI |
| T4 | Releases 发布流、历史/diff/compiled/回滚 UI | 已完成 | real desktop/mobile publish + rollback |
| T5 | Route stat prefix 与统计查询语义 | 已完成 | proto/unit + real Envoy stats |
| T6 | route/cluster 统计控制台 | 已完成 | metrics UX + responsive tests |
| T7 | 跨模块 e2e、全门禁与 S10 收口 | 已完成 | A1–A8 + clean diff |

## 冲刺日志

| 日期 | 事项 |
|---|---|
| 2026-07-23 | S9 A1–A8 关闭后启动 S10；审计确认版本/状态 API 骨架可复用，但发布确认、双 diff、表单双向、统计维度与控制台均未达到 P1 完成口径；冻结七任务与不降级边界，T1 开始。 |
| 2026-07-23 | T1 完成：确认事务唯一化 effective、超时仅复检同一 IR、回滚恢复原子化且重新进入真实确认链；包级 race、全仓 test/vet/lint 通过，T2 开始。 |
| 2026-07-23 | T2 完成：双视角 preview、publish run 查询/recheck、preview token 并发基线、结构化发布证据和 immutable snapshot hash 校验落地；Go 聚焦测试、API contract、Web 类型/单测/构建通过。 |
| 2026-07-23 | T3 开始并完成第一阶段：配置页改为 Objects/YAML 双视图，schema-driven 表单覆盖六种协议 kind、variant/array/scalar 与 preserved JSON 字段；Impeccable detector 清洁，真实 API round-trip 与 Releases 联动待后续。 |
| 2026-07-23 | T3 第二阶段：variant matching 按 schema 证据选择，RawJSON 无效输入进入表单 validity 并禁用保存；新增 interaction coverage，Web 11 tests/typecheck/build 通过。 |
| 2026-07-23 | T4 第一阶段：新增 Releases 导航/路由和 Operate 工作台，串接 preview、publish、publish-run polling/recheck、version history、source/compiled/双 diff 和 rollback 二次确认；Web tests/typecheck/build 与 Impeccable detector 通过，真实浏览器/API 联动待后续。 |
| 2026-07-23 | T3/T4 第二阶段：Configuration 发布改为 preview-token 强制门禁并在 draft 刷新时清除旧 preview；Releases 新增 desktop/mobile Playwright fixture，临时解包 host 缺失的 NSS/NSPR 后 browser matrix 7 passed/1 expected skip。 |
| 2026-07-24 | T5 完成代码阶段：Route.stat_prefix、Envoy 1.37–1.39 JSON stats 白名单/quantiles、完整资源名、counter rate/reset、typed overview（latency/health/circuit）和低内存 ring 收口；聚焦 Go 四包与 golden 全绿，新增 `e2e/stats` 真实 fixture。 |
| 2026-07-24 | T5 真实证据闭环：官方 Envoy v1.39.0 下两 route (`rt/demo/alpha|beta`) 与两 cluster (`us/blue|green`) 独立 counter 全部为正；产品 M-STATE collector 连接同一 admin 后四条 query-layer rate 也独立为正。 |
| 2026-07-24 | T6 完成：新增 Traffic 工作台 `/stats`、窗口/维度切换、KPI/SVG 趋势、资源明细与 stale/reset/empty/error 响应式状态；Web typecheck/test/build、Impeccable detector 和临时 NSS/NSPR 下 browser matrix 9 passed/1 expected skip。 |
| 2026-07-24 | T7 真实联调发现并修正四个跨模块根因：M-CORE 把 ConfigAPI mode 固定 xDS、Web preview/历史证据固定 xDS、M-STATE 未读取 static bootstrap `esgw.config_version`、Rollback UI 文案允许覆盖但请求固定 `force=false`；新增组成/API/state 回归。 |
| 2026-07-24 | T3/T4 真实证据闭环：新增 `e2e/s10-local`，临时数据目录下实际 `esgw serve` + 官方 Envoy v1.39.0 + embedded console desktop/mobile 4 passed；表单创建/YAML 往返/删除/修改、preview-token publish、M-STATE confirm、历史选择与异步 rollback 全部真实通过，最终五版 parent 链连续且 `rollbackOf=1`。 |
| 2026-07-24 | T7 门禁进展：受限全仓 Go 22.34s 全绿（RSS 433020 KiB、无 swap/OOM），Web 11 unit + build + 9 browser passed/1 expected skip，vet、临时 golangci-lint v2（0 issues）、protocol-check、生成稳定性与 diff check 通过；Docker Desktop WSL integration 未启用，故无 bind-mount fixture 与最终 A8 仍待。 |
| 2026-07-24 | T7/S10 收口：移除 `e2e/static-managed` 的宿主 `jq` 依赖后，无 bind-mount OCI fixture 全通过；真实 Envoy 发布窗口零失败探针、管理面接管同一 PID、route/cluster stats、坏草稿 last-good、双 diff/compiled、线性异步 rollback 与 embedded console desktop/mobile 4 tests 全部验证，A1–A8 关闭。 |

## 验收核验

| ID | 状态 | 证据 |
|---|---|---|
| A1 发布状态机 | 已核验 | Store 原子 transition；conf confirm/recheck/rollback 集成测试 |
| A2 preview/双 diff | 已核验 | `internal/conf/resource_diff_test.go`、`internal/api/config_handlers_test.go`、OpenAPI/生成 clean diff、publish run 和 snapshot concurrency 证据 |
| A3 表单↔YAML | 已核验 | Web schema/interaction 11 tests；`e2e/s10-local` desktop/mobile 真实 Policy create→YAML→form→delete 与 Upstream update；resourceVersion/filesystem truth 全链路 |
| A4 版本/回滚 | 已核验 | `e2e/s10-local` desktop/mobile 真实 preview-token publish→M-STATE effective→history→force rollback publish；五版 parent 链与 rollbackOf 断言 |
| A5 route/cluster stats | 已核验 | compile/state/API unit；官方 Envoy v1.39.0 下两 route/cluster raw counter 与 M-STATE query-layer rate 均独立通过 |
| A6 统计控制台 | 已核验 | `web/src/pages/stats-page.tsx`、Web typecheck/test/build、Impeccable detector、Traffic desktop/mobile 与完整 browser matrix 9 passed/1 expected skip |
| A7 真实跨模块 e2e | 已核验 | 本机真实 `esgw serve` + 官方 Envoy + embedded console 已通过 form/YAML、发布/回滚和 route/cluster stats；`e2e/static-managed` 无 bind-mount OCI 形态进一步通过发布确认、管理面接管、版本证据与 desktop/mobile 4 tests |
| A8 全量门禁 | 已核验 | bounded Go 全绿（RSS 433020 KiB）、Web unit/build/browser、real local e2e、无 bind-mount Docker e2e、vet、golangci-lint 0 issues、protocol-check、OpenAPI regeneration stable、diff check 全通过 |
