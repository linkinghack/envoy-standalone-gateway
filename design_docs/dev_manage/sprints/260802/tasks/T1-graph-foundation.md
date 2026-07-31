# T1：Graph foundation 与配置投影

## 目标

建立与页面解耦的 Graph 基础设施、配置对象可逆投影、三层身份、稳定 ID、
Route 条件边标签、连接矩阵、Dagre 布局与规模 fixture。

## 步骤

1. 精确 pin `@xyflow/react` 与 `@dagrejs/dagre`，记录 license。
2. 建立 `web/src/features/graph/` 共享 canvas/layout/a11y 层。
3. 建立 `web/src/features/config-graph/` 的 node/edge/command 类型。
4. 实现 `projectConfig`、`diffObjects`、`canConnect`。
5. 实现 canonical/attachment/materialized identity 基础类型与 Route match
   label formatter/ARIA formatter。
6. 覆盖 Route 多 Listener、Upstream 多 rule、Certificate 多 Listener、
   HTTP/L4、Policy、inline policy、EnvoyResources 与未知字段 fixture。
7. 添加 small/design-max fixture 和 layout 基准。

## 验收

- no-op 投影无 mutation；稳定排序和 ID 测试通过。
- 连接矩阵与协议规则一致。
- hostname/SNI、priority、path、method 与复杂条件 count 标签稳定、可读。
- 指标/样式更新不会进入 layout API。
- 非图页面 bundle 不包含 Graph chunk。

## 完成记录（2026-07-31）

- [x] 精确引入 `@xyflow/react@12.11.2`、`@dagrejs/dagre@3.0.0`
  （均为 MIT），并补齐 Dagre TypeScript 类型。
- [x] 建立页面无关的 `GraphLayoutEngine` 与 LR Dagre 实现；输入只含稳定
  node/edge/size，不接受指标和样式数据。
- [x] 建立 canonical entity、attachment、materialized instance、
  ConfigNode/Edge/ObjectMutation 类型。
- [x] 实现纯函数 `projectConfig`、`diffObjects`、`canConnect`、显式自动
  布局与稳定 ID/排序。
- [x] Route label 覆盖 hostname、SNI、rule priority、method、path、
  header/query 详情、weight、redirect/direct response 与完整 ARIA 文案。
- [x] small fixture 覆盖 Route 多 Listener、weighted backend、共享 Policy、
  inline Policy、托管 Certificate、terminal、EnvoyResources 与未知字段；
  design-max fixture 覆盖 20 Listener/100 Upstream/200 rule。
- [x] `npm run typecheck` 通过；`projection.test.ts` 6/6 通过，design-max
  投影得到 320 nodes/400 traffic edges，测试总耗时约 2.2s。
- [x] 当前 App 尚未引用 Graph 入口，因此现有非图页面 bundle 不包含新增
  Graph 模块；T3/T5 将继续以 route/tab `lazy()` 保持 chunk 边界。
