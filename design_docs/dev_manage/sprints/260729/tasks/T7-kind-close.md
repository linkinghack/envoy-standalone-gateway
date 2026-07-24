# T7：kind 双版本 e2e 与 S11 收口

## 状态

已完成（2026-07-24）。Kubernetes `1.33.12` 与 `1.34.8` 的真实运行时链路均通过，S11 A1–A8 收口。

## 目标

用两个 Kubernetes minor 的真实安装、发现、快照发布、Envoy 确认、代理流量、管理面指标与 Pod 重建恢复，证明 FR-5.3、FR-5.5、FR-6.1、FR-6.2。模板、fake client 或单版本结果均不能替代此任务的运行时证据。

## 固定矩阵

| 组件 | 固定版本 |
|---|---|
| kind | `v0.32.0`，下载 SHA-256 `50030de23cf40a18505f20426f6a8506bedf13c6e509244bd1fa9463721b0f54` |
| Helm | `v3.19.0`，归档 SHA-256 `a7f81ce08007091b86d8bd696eb4d86b8d0f2e1b9f6c714be62f82f96a594496` |
| Kubernetes | `kindest/node:v1.33.12@sha256:3f5c8443c620245e4d355cfe09e96a91ead32ceaa569d3f1ca9edf0cb2fe2ff4` |
| Kubernetes | `kindest/node:v1.34.8@sha256:02722c2dedddcfc00febf5d27fbeb9b7b2c14294c82109ff4a85d89ac9ba3256` |
| Envoy | `envoyproxy/envoy:v1.39.0`，转成本地单平台镜像后导入 kind |

## 实现步骤

1. 新增 `e2e/kind/run.sh`，校验和固定下载 kind/Helm，构建 embedded console、esgw、Envoy 包装镜像与最小 backend 镜像；支持 `ESGW_KIND_VERSION` 单版本诊断。
2. 创建真实 Service、Deployment 与控制器生成的 EndpointSlice；Helm 安装 T3a 双容器拓扑，使用 kind `standard` StorageClass 动态 PVC。
3. 登录真实管理 API，断言 discovery active、namespace、候选、详情、target port 与 ready endpoint；由真实浏览器完成 Kubernetes Service 静态快照和对象保存。
4. 执行 preview/publish，等待 Envoy 对当前快照完成 xDS ACK，验证 publish run `EFFECTIVE`、后端 marker、管理面 metrics 与原始 `envoy_*` 隔离。
5. rollout restart Deployment，断言 Pod 已替换、PVC 中草稿/SQLite 发布记录仍在、discovery 恢复、代理继续可达。
6. 把双版本矩阵加入 CI，执行 Go/Web/文档/Helm/schema/policy/kubeconform/Envoy validate 与 clean-diff 门禁。

## 运行时偏差与根因修复

### 1. 全集群 namespace 契约

全集群 discovery 配置的 namespace 列表为空，但 UI 需要缓存中实际出现的 namespace。环境 API 改为 active 时读取 `ListNamespaces()`，并补 API 回归测试。

### 2. Envoy 1.39 探针 HTTP 版本

最初 exec probe 发送 HTTP/1.0，Envoy admin 返回 `426 Upgrade Required`，Pod 长期 `1/2` 并触发 Envoy 重启。探针统一改为 HTTP/1.1，带 `Host` 与 `Connection: close`；raw manifest 同步重生成并通过策略/validate 门禁。

### 3. 只读根文件系统保存草稿

对象 PUT 在 scratch + read-only root 容器中返回误导性 404。根因是草稿验证通过系统 `/tmp` 创建临时目录，而容器没有可写 `/tmp`。临时目录迁到 `${dataDir}/tmp`，测试以不存在的 `TMPDIR` 证明保存不再依赖系统临时目录。

### 4. xDS 生效确认误判

发布快照 `dcaaaeda1758` 已被 ADS 接受，Envoy 代理也应用成功，但 `/config_dump` 仍报告启动快照 `118ccf8e1519`，导致 30 秒后 TIMEOUT。两版配置的 xDS 资源体完全相同，差异只来自不进入动态资源体的编译输入；Envoy 对新 snapshot 完成 ACK，但会在 config dump 中保留未变化资源的旧 `version_info`。因此“所有 config dump version_info 必须等于 IR.Version”不是可靠的 xDS 正面确认条件。

修复后，M-DELIVER 按当前 IR 的非空类型与上一快照的类型并集建立 LDS/RDS/CDS/EDS/SDS required set（并集保证资源类型整体删除的空响应也必须 ACK），只接受 node、type URL 与当前 snapshot version 匹配的 ACK；全部 required 类型 ACK 后发出一次 `Confirmed` 事件。M-CONF 将该权威事件桥接为 M-STATE `ConfirmVersion`，继续复用既有 publish terminal event 与 metrics 路径。config dump 保留为状态视图、static metadata 确认和 xDS 超时排障信号，不再覆盖完整 ACK 集的正面结论。

回归覆盖：全部 required 类型到齐前不得确认、相同资源体但新 snapshot version 仍可确认、陈旧版本事件忽略、M-CONF 收到 delivery ACK 事件后自动转 `EFFECTIVE`。

## 运行时证据

以下命令分别完整通过，均包含 Helm install/rollout、真实 apiserver/EndpointSlice、embedded console Playwright、xDS publish/ACK、proxy、metrics 与 PVC 重启恢复：

```bash
ESGW_KIND_VERSION=1.33.12 make e2e-kind
ESGW_KIND_VERSION=1.34.8 make e2e-kind
```

两个版本最终均输出：

```text
runtime chain passed
kind e2e: pinned Kubernetes discovery, UI snapshot, xDS publish, proxy, metrics and PVC recovery matrix passed
```

## 质量门禁

```bash
env GOMAXPROCS=2 GOMEMLIMIT=768MiB go test -p 1 ./... -count=1
make kubernetes-test
make docs-test
cd web && npm run check
git diff --check
```

- 完整 Go 测试在 `768MiB` 限制下通过，未复现 WSL OOM；
- Kubernetes 门禁通过 Helm lint、严格 values schema、最小 RBAC/安全策略、五类 kubeconform render、Envoy validate 与 raw clean-diff；
- Web generate/typecheck、6 files / 15 Vitest、production build 通过；WSL 缺系统 `libnspr4.so` 时，使用 `ESGW_PLAYWRIGHT_LIBS` 对应的本地依赖夹具重跑 Playwright，11 passed / 1 expected skip；kind 中的真实 Kubernetes browser spec 两个版本均通过；
- 文档示例/部署配置与 `git diff --check` 通过。

## 验收结论

- [x] 双版本真实安装，不以 template 证据代替运行时；
- [x] 自动探测、Service/EndpointSlice 缓存、候选/详情与静态快照；
- [x] embedded console 保存平台中立 Upstream endpoints；
- [x] xDS 完整 ACK 驱动 `EFFECTIVE`，真实流量命中 backend；
- [x] `/metrics` 暴露管理面指标且不混入原始 Envoy 指标；
- [x] PVC 支撑 Pod 重建后的草稿、发布记录与流量恢复；
- [x] 非 Kubernetes、Go/Web/OpenAPI/Helm/文档门禁无回归；
- [x] roadmap、Sprint index、系统设计与需求矩阵同步完成。
