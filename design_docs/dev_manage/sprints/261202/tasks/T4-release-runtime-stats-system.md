# T4: 发布中心、运行状态、流量统计、证书库与系统账号页

- 状态: 已完成

## 执行步骤
- [x] 实现 `ReleasesPage`（草稿校验与变更预览源码/资源双视图 Diff、确认发布与 `previewToken` 保护、发布执行记录与实时生效轮询/超时 Recheck、版本历史列表、双版本 Diff 对比、一键回滚至草稿或直接发布）
- [x] 实现 `RuntimePage`（Envoy 实际生效状态：Listeners / Clusters & Endpoints 含 fail_flags / Routes & VirtualHosts / Certificates 含到期倒计时与原始详情抽屉）
- [x] 实现 `StatsPage` + `TimeSeriesChart`（`5m/15m/1h/6h` 时间窗口、KPI 指标卡、状态码分布条、SVG 时序图含 counter reset 断点、按 Route/Cluster 维度统计表）
- [x] 实现 `CertificatesPage`（上传 PEM 证书链与私钥、查看公钥与 SAN/过期预警/引用关系、受保护删除）
- [x] 实现 `SystemPage`（esgw/Envoy 版本与支持矩阵、部署拓扑与模式、K8s 发现环境诊断、Prometheus 抓取端点说明、当前会话信息与修改密码）
