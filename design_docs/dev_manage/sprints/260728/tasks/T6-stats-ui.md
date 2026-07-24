# T6：流量统计控制台

## 目标

交付 route/cluster 时间窗口、核心指标、响应分布、近似延迟和连接/健康/熔断的专业响应式界面。

## 步骤

1. Stats 路由/queries；2. KPI 与 SVG 时序；3. route/cluster 表；4. stale/reset/empty/error；5. desktop/mobile tests。

## 进展

- 已完成第一阶段：新增 `/stats` Traffic 工作台与主导航入口，提供 5m/15m/1h/6h 窗口、route/cluster 维度切换、请求速率/成功率/P99/连接 KPI、轻量 SVG 趋势图和资源明细表。
- 已完成状态设计：stale、counter reset、无序列、首个样本、API 错误和采集起点均有明确文案；reset 断点不会被 SVG 跨线连接；移动端通过结构性堆叠和横向表格滚动保持可读性。
- 已完成质量门禁：`npm run typecheck`、11 个 Vitest、`npm run build` 和 Impeccable detector（`[]`）通过；临时解包 Ubuntu `libnspr4`/`libnss3` 后 Traffic desktop/mobile 2 passed，完整 browser matrix 9 passed/1 desktop-only expected skip。

## 验证证据

- `cd web && npm run typecheck`
- `cd web && npm run test -- --run`（11 tests）
- `cd web && npm run build`
- `node /home/linking/.agents/skills/impeccable/scripts/detect.mjs --json web/src/pages/stats-page.tsx web/src/app.tsx web/src/components/app-shell.tsx web/e2e/console.spec.ts` 返回 `[]`
- `LD_LIBRARY_PATH=/tmp/esgw-playwright-libs-w92Frw/root/usr/lib/x86_64-linux-gnu cd web && npm run e2e`（9 passed，1 desktop-only expected skip；依赖仅临时解包，不写入仓库）。
