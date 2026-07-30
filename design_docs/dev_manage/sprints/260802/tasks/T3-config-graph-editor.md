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
