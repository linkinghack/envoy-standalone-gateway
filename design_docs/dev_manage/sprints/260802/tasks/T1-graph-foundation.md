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
