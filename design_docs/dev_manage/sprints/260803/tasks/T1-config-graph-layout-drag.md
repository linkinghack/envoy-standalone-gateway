# T1：配置图布局与拖拽修复

## 执行步骤

1. 复现并定位首次布局和受控拖拽链路。
2. 为配置投影提供稳定 semantic lane 与节点尺寸。
3. 将拖拽中间态留在 React Flow 本地 state，松手时提交 history。
4. 增加 projection、浏览器拖拽和规模性能回归。
5. 运行完整 Web 门禁并收口 Sprint。

## 完成结果

- [x] 未连线对象仍按 Listener → Route → Upstream 排列。
- [x] Route rule 列表不再使用统一小高度参与布局。
- [x] pointer move 期间节点实时更新。
- [x] pointer up 后保留原有 undo/redo 与 layout-only 语义。
- [x] 未修改网关配置协议或服务端 API。
