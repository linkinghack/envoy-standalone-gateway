# Sprint 260805 进度追踪

| Task | 内容 | 状态 |
|---|---|---|
| T1 | 控制台正文可读性与双图默认疏密优化 | 已完成 |

## 开工基线

- 开工日期：2026-07-31
- 代码基线：工作区无未提交改动
- 协议决策：不修改网关配置协议、OpenAPI 或服务端状态结构

## 过程记录

- 2026-07-31：通过 CodeGraph 追踪 `ConfigurationPage → CodeEditor`、
  `ConfigurationPage → ConfigGraphWorkspace → projectConfig → DagreLayoutEngine`
  与 `TopologyPage → RuntimeTopologyWorkspace → projectRuntimeTopology →
  DagreLayoutEngine`。
- 2026-07-31：确认根因是 15px 根字号叠加 rem 工具类、Monaco 13px 硬编码、
  图局部 0.58～0.68rem 字号，以及 S17 的 96/32px 层级/节点间距。
- 2026-07-31：统一正文/紧凑字号为 15/13px，Monaco 提升为 15/24px，图节点、
  边标签和筛选控件同步提升；共享布局初步改为 168/72px 间距和 48px margin。
- 2026-07-31：根据默认视口反馈继续微调，共享布局提高为 512/256px；两图
  `fitView` 改为显式 1% 留白和 1.35 小图缩放上限，并增加浏览器级画布利用率
  与屏幕节点间距断言。
- 2026-07-31：Web typecheck 与 38/38 单测通过；继续 production build、定向
  Playwright 和视觉核验。
- 2026-07-31：production build、画布占用与屏幕节点间距回归通过；并行浏览器
  全套 8/9 通过，唯一失败为 6 worker 争用时性能采样 10885ms 超过 10000ms，
  同用例单 worker 隔离复跑通过（首次可交互 2943ms、heap 76.6MB、最大 long
  task 966ms），功能与布局断言无失败。最终 512/256px 逻辑间距、1% fit view
  留白及全局字号阶梯经用户实际查看确认符合预期，冲刺收口。
- 2026-07-31：发布前 main CI 暴露最右侧 cluster 的端点按钮会被选中后出现的
  右侧检查器遮挡；在检查器的 Endpoint health 区增加同等展开/收起操作，
  mock 定向回归及完整 static-managed 真实 Envoy 链路通过。
- 2026-07-31：三张控制台展示图压缩为 1800px 宽并加入 README；同步 Helm、
  Kubernetes raw、部署文档与 `v1.0.1` 发布说明。main CI run `30641760288`
  16/16 全绿后在 commit `307855c` 创建 `v1.0.1` tag；release run
  `30642489272` 成功发布 11 个校验资产，以及同时包含 linux/amd64、
  linux/arm64 的 `esgw` 与 `esgw-all-in-one` GHCR manifest。

## 验收

- [x] 全局正文与紧凑字号阶梯
- [x] Monaco 编辑区域可读性
- [x] 配置图工具栏、筛选区与图内正文
- [x] 流量拓扑筛选区与图内正文
- [x] 双图默认节点间距与初始 fit view
- [x] Web build/e2e 与用户视觉验收
