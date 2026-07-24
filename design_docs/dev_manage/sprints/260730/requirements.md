# Sprint 260730 需求：1.0 稳定化与 M2 收口

## 目标

在 S9–S11 已交付全部 P1 功能的基础上，形成可发布、可升级、可回滚、可审计的 1.0：建立完整 P1 需求—实现—测试证据矩阵，明确首发契约与存储迁移口径，复核资源与安全边界，验证所有受支持 Envoy/Kubernetes/Web/部署拓扑，并生成可重复校验的发行物。

## 开工审计

- S9 已完成 P1 数据面、协议 schema/spec/examples 与三版本真实 Envoy 矩阵；S10 已完成双向编辑、发布/回滚和统计控制台；S11 已完成 discovery、T3a Helm、管理面 metrics 与双 Kubernetes minor 运行时矩阵。
- 当前发行脚本已有 linux/amd64、linux/arm64 归档、许可证、SPDX SBOM 与 SHA256，但 1.0 总门禁仍需把 portability、镜像双架构、升级/回滚、协议兼容和全部真实矩阵收敛为单一可审计入口。
- `esgw/v1alpha1` 是目前唯一真实发布和大量配置样例使用的协议版本；仓库没有已发布的 beta/stable schema 或多版本转换器。仅为 1.0 产品版本重命名 apiVersion 会制造无收益迁移和伪稳定承诺，因此本 Sprint 必须先做兼容审计，再决定是否升配置 API 版本。
- 工作树包含连续 S10/S11 交付，不能以清空或重写历史掩盖缺口；所有门禁继续使用有界 Go 并行度与内存限制，避免 WSL OOM。

## 范围

- 全部 P1 FR 与 NFR 的需求—实现—单元/集成/真实运行证据矩阵；
- 配置协议、OpenAPI、SQLite migration、文件布局、CLI/环境变量与部署 values 的首发契约审计；
- systemd、Docker、Kubernetes 的升级/回滚/备份恢复路径，失败后 last-good 与持久数据不变量；
- 安全复核：监听面、鉴权/CSRF、Secret、文件权限、RBAC、容器权限、依赖许可证/SBOM、敏感日志和 metric labels；
- 资源复核：空载 RSS、Go 测试内存、镜像/归档、缓存/series/cardinality 上限与长期 goroutine/临时文件边界；
- 四平台交叉构建、双架构 Linux 归档与 OCI 镜像、校验和、许可证和 SPDX SBOM；
- Envoy 支持矩阵、P1 组合流量、四拓扑、static managed、Web desktop/mobile、kind 双版本与非 k8s 回归；
- 1.0 release checklist、已知限制、升级说明和 M2 最终证据矩阵。

## 非范围

- FR-6.3 动态 Kubernetes Service/EDS、T3b 多节点、xDS mTLS；
- OIDC、多用户/RBAC、审计、GitOps 控制器、CRD/Gateway API；
- HTTP/3、Wasm、分布式限流、长期指标存储；
- 为追求“stable”名称而无依据地改变现有协议字段或默认值；
- 发布到外部 registry、创建 git tag/GitHub Release 或签名密钥操作（需要显式发布授权）。

## 验收标准

1. 每条 P1 FR/NFR 都有明确结论和直接证据，模板/单测证据与真实运行证据分栏，未验证项不得写成通过；
2. 首发契约明确：当前配置、OpenAPI、CLI 与 Helm 面内部一致；SQLite 历史开发 schema 和持久化目录可正确迁移或明确拒绝；正式 `1.0.0` 发布后再以其 artifact/tag 建立后续兼容基线；
3. 升级失败可回滚 binary/image 与持久数据，systemd、Docker、Kubernetes 至少各有可重复验证路径；
4. 安全/资源审计无未解释的 P0/P1 缺口，空载 RSS <150MiB，Go 全仓测试在 `GOMEMLIMIT=768MiB` 下通过；
5. 四平台构建、双架构 Linux 归档/镜像、许可证、SPDX SBOM、SHA256 与内容清单可重复校验；
6. Go/Web/OpenAPI/protocol/docs/packaging、三 Envoy minor、四拓扑、P1 traffic、static managed 与双 Kubernetes minor 全部通过；
7. roadmap、Sprint index、系统设计状态、用户文档、1.0 checklist 与 M2 证据矩阵同步，S12 A1–A8 全关闭后才标记 M2 完成。
