# T4：1.0 发行物与双架构镜像收口

## 目标

把已有 Linux 双架构 tarball 扩展为可离线审计的 1.0 发行集合：同一源码、版本和 `SOURCE_DATE_EPOCH` 生成 linux/amd64、linux/arm64 二进制归档，两种产品镜像各自的 amd64/arm64 OCI archive，许可证、SPDX SBOM、release manifest 与 SHA256；任何架构遗漏、镜像元数据错误或摘要不一致都必须在发布前失败。

本任务只生成本地/CI artifact，不 push registry、不创建 manifest list/tag/GitHub Release、不签名。外部发布动作继续要求显式授权与凭据。

## 发行集合

| 类别 | 产物 | 关键不变量 |
|---|---|---|
| 二进制归档 | `esgw-<version>-linux-{amd64,arm64}.tar.gz` | `CGO_ENABLED=0`、版本注入、GNU tar 固定排序/uid/gid/mtime；含 docs、protocol、systemd/Docker/Kubernetes/Helm、LICENSE、许可证和 SBOM |
| OCI archive | `esgw-<version>-linux-<arch>.oci.tar` | scratch、uid 65532、readiness healthcheck、正确 OS/arch、预构建二进制与同一版本 |
| OCI archive | `esgw-all-in-one-<version>-linux-<arch>.oci.tar` | Envoy 1.39.0 基础镜像、uid 65532、示例可读、正确 OS/arch、同一预构建二进制 |
| 元数据 | `release-manifest.json` | schema version、产品版本、revision/dirty、source date、Go/Node/Envoy/Kubernetes 支持矩阵、每个 payload 的 size/SHA256/type/target |
| 供应链 | `THIRD_PARTY_LICENSES.csv`、`*.spdx.json` | Go forbidden license 拒绝；npm lock 每个 production package 有许可证；源码 SPDX 可审计 |
| 完整性 | `SHA256SUMS` | 覆盖所有 payload 与 manifest，但不自引用；离线 verifier 拒绝缺失、多余、摘要不符或结构错误 |

## 设计决策

### 1. OCI 构建

发行脚本先为每个架构交叉构建静态 `esgw`，再使用无编译阶段的 `Dockerfile.*-prebuilt` 和 BuildKit `type=oci` 导出。这样 arm64 产物不依赖宿主仿真执行，也不会在四次镜像构建中重复下载 Go modules。BuildKit 必须关闭 provenance/SBOM attestation（外层已有统一 SPDX），并接收 `SOURCE_DATE_EPOCH`；镜像 label 固定 version/revision/source URL。

每个 OCI archive 由 verifier 直接解析 OCI layout/index/manifest/config，而不是依赖把异架构镜像 load 到本机 daemon。验证至少包括 manifest/config digest、`linux/<arch>`、`User=65532:65532`、entrypoint、healthcheck 和两类镜像数量；amd64 镜像另由 `image-smoke` 运行验证。

### 2. Manifest 与摘要闭包

`release-manifest.json` 只列 payload（归档、OCI、许可证、SBOM），不列自身和 `SHA256SUMS`，避免递归摘要。生成 manifest 后，`SHA256SUMS` 覆盖 manifest 与全部 payload。verifier 同时验证：manifest 声明集合与目录 payload 集合完全相等、manifest 摘要与实际文件一致、`SHA256SUMS` 除自身外覆盖整个目录。

dirty tree 默认拒绝发行；仅开发验证可显式设置 `ALLOW_DIRTY=1`，manifest 必须记录 `dirty: true`，不得把该产物描述成正式 1.0 候选。

### 3. 首发契约门禁

项目此前没有任何正式发布版本，因此不存在可比较的历史兼容目标。把当前工作树保存为 `1.0` baseline 再与自身比较不能证明向后兼容，只会增加维护和绕过成本；该 checker 与快照已删除。

首发候选只验证当前树内部一致性：OpenAPI 生成 clean-diff、Go/Web operation 对齐、Helm values/schema/render、CLI/config tests，以及 `esgw/v1alpha1` 的 schema clean-diff 和 conformance。实际发布的 `1.0.0` artifact/tag 才成为后续 `1.x` 的历史兼容基线；T4 不伪造 stable v1，也不声称首发前已证明向后兼容。

### 4. 失败与清理

- 输出目录已存在、版本字符串不安全、dirty tree 未授权、工具缺失立即失败；
- 全部工作位于 `mktemp` stage，trap 删除；dist 先写临时目录，成功验证后再原子 rename 到目标，失败不留下半套发行物；
- BuildKit/许可证/SBOM/内部一致性检查任一步失败都不得生成成功 manifest；
- verifier 是独立入口，可在没有源码与 registry 的机器上只凭发行目录、`tar`/Node 或单一校验 binary 重验。

## 执行步骤

1. 重构 release builder 为临时输出、dirty policy、统一版本/revision/source date 输入；
2. 生成双归档与两类 × 双架构 OCI archive，注入标准 OCI labels；
3. 生成 release manifest、完整 SHA256 闭包和独立 verifier；
4. 增加 Make/CI 的 `release-verify` 与 artifact upload；
5. 执行内部一致性、portability、release、重复构建摘要、OCI inspect、amd64 image smoke 和许可证/SBOM 门禁；
6. 更新 `docs/release.md`、M2 matrix、Sprint trace 与 A5 证据。

## 验收

- [x] OpenAPI/protocol/Helm/CLI 当前树内部一致性门禁通过；
- [x] linux/amd64、linux/arm64 二进制归档均通过内容和版本检查；
- [x] esgw/all-in-one 的 amd64/arm64 OCI archive 均通过离线结构与元数据检查；
- [x] manifest、LICENSE、第三方许可证、SPDX 与 SHA256 形成完整可重验集合；
- [x] 固定输入重复构建摘要一致，dirty/半成品/已存在输出均安全失败；
- [x] CI 保存发行目录 artifact，但不 push、tag 或签名；
- [x] 用户发行文档与 M2/Sprint 证据同步，A5 在全部证据通过后关闭。

## 实施记录

- 曾建立首发前 compatibility baseline/checker，复核后确认项目没有历史发布目标，该机制只能把当前树与自身比较，不能证明向后兼容，现已完整删除。保留 OpenAPI/protocol clean-diff、Helm schema/render、CLI/config tests；正式 `1.0.0` 发布后再建立后续 `1.x` 基线。
- release builder 已改为 dirty 默认拒绝、同文件系统临时 stage、成功后原子 rename；开发证据必须 `ALLOW_DIRTY=1` 且 manifest 保留 `dirty: true`。实测 dirty 默认拒绝且目标 dist 不存在；两次 Docker Hub token 超时均未留下半套产物。
- 已生成两份二进制归档与 esgw/all-in-one × amd64/arm64 四份 OCI archive。Envoy 1.39.0 index digest `d59f…4fa66` 的平台 child 固定为 amd64 `f6e2…96a2`、arm64 `5edd…0292`；all-in-one prebuilt 使用纯 COPY，不要求 QEMU 执行目标架构命令。
- 离线 verifier 校验 SHA256/manifest 集合、tar 路径和必需文件、OCI layout/index/manifest/config、全部 blob digest/size、平台、非 root metadata、healthcheck、OCI labels，以及 binary/config/dataDir/quickstart example 的 uid/gid/mode。严格校验发现并修复 prebuilt `/var/lib/esgw` 隐式 0755，当前显式 0700。
- 清理后两次以相同 version/revision/`SOURCE_DATE_EPOCH` 构建最终 9 payload + manifest/SHA256，逐文件 SHA256 完全一致；两份目录分别位于 `/tmp/esgw-release-1.0.0-clean-a-1784853113`、`/tmp/esgw-release-1.0.0-clean-b-1784853113`。目录共 11 个文件且无 compatibility 文件，verifier 均通过。
- 最终 amd64/arm64 archive 约 22/20MiB，esgw OCI 约 21/19MiB，all-in-one OCI 约 88/82MiB；首份构建 1m50s、maximum RSS 939120KiB、无 swap，第二份 maximum RSS 925320KiB、无 swap。
- 当前树 `protocol-check`、Helm/Kubernetes、packaging、image smoke、docs、portability 与 release verifier 全部通过；CI release job 只保存 artifact，不 push、tag 或签名。T4/A5 完成。
