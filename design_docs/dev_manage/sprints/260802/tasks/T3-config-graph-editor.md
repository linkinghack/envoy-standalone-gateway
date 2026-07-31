# T3：配置 Graph workspace

## 目标

把 Graph 作为 Objects/YAML 之外的第三种配置编辑视图，完成创建、连线、
检查器、undo/redo、批量保存和现有发布闭环。

## 步骤

1. 配置页新增 Graph tab 与 lazy workspace。
2. 实现 palette、search/filter、canvas、toolbar、minimap、inspector。
3. 实现 Create/Update/Connect/Disconnect/Reorder/Rename/Delete commands。
4. 实现 inline policy、weighted backend、HTTP/L4 terminal 行为。
5. 接入 batch save、dirty guard、409 保留/恢复、server diagnostics。
6. 接入 validate/preview/publish，复用现有 query invalidation。

## 验收

- HTTP/HTTPS/TCP/TLS/UDP 关系可由 Graph 配置。
- pointer 与 inspector keyboard 操作产生相同 mutation。
- 未支持的 EnvoyResources/字段不丢失并可跳转 expert/YAML。
- 保存后重新投影与画布语义一致。

## 完成记录（2026-07-31）

- [x] Configuration 新增第三个 `Graph` tab；workspace 通过 `lazy()` 加载，
  Objects/YAML 与既有 validate/preview/publish 链路保持不变。
- [x] React Flow workspace 包含 search、dependency focus、palette、canvas、
  minimap、zoom controls、显式 auto layout、inspector 与窄屏 list fallback。
- [x] Create/Update/Connect/Disconnect/Reorder/Rename/Delete、100 步
  undo/redo、dirty guard/beforeunload 和 layout-only drag 已接入。
- [x] Listener→Route、HTTP rule→weighted Upstream、L4 forward、共享
  Policy→Gateway/Listener/Route/rule、Certificate attachment 与 terminal
  均使用 T1 attachment ID；检查器 relationship selector 是拖线的键盘等价
  操作。
- [x] Route traffic edge 直接显示 host/SNI、priority、method/path 及复杂条件/
  weight 摘要；label 可聚焦并打开 edge inspector，完整 ARIA 文案与 mutation
  JSON path 可读。
- [x] inspector 复用完整 protocol schema form；inline Policy、weight、
  redirect/direct response 及标量字段均可编辑。EnvoyResources 保持只读并
  跳转 expert/YAML，不做有损结构化重写。
- [x] Graph save 使用 T2 一次 atomic batch；409/其他失败不清空本地 model，
  成功后重新 fetch/project，validate/preview/publish 仍要求无 dirty edit。
- [x] Web typecheck、25/25 单测与 production build 通过；Graph 产物为独立
  263.12 kB / gzip 85.89 kB JS chunk 和 15.87 kB CSS chunk，主入口 JS
  455.33 kB，证明非 Graph 页面不拉入图实现。
