# 发行物校验

发行构建要求 Go、Node.js、Docker Buildx、`go-licenses`、`syft`、GNU tar/gzip 和 `sha256sum`。输出目录必须不存在，脚本不会删除或覆盖旧发行物；正式构建默认拒绝 dirty worktree：

```sh
VERSION=1.0.0 DIST_DIR="$PWD/dist/1.0.0" make release
DIST_DIR="$PWD/dist/1.0.0" make release-verify
```

只有本地开发证据允许显式设置 `ALLOW_DIRTY=1`；此时 `release-manifest.json` 会记录 `dirty: true`，不得将该目录用作正式候选。构建先写同文件系统临时目录，全部验证通过后才原子发布到 `DIST_DIR`，失败不留下半套产物。

每个 linux/amd64、linux/arm64 归档包含静态 `bin/esgw`、离线 `bin/esgw-release-verify`、systemd/容器/Kubernetes/Helm 交付文件、安装脚本、用户文档、协议规范/schema/examples、AGPL-3.0 LICENSE、第三方许可证 CSV 和 SPDX JSON SBOM。顶层同时提供：

- 两个 Linux 二进制归档；
- `esgw` 与 `esgw-all-in-one` 各自的 amd64/arm64 OCI archive；
- `release-manifest.json`，记录版本、revision、source date、工具链、Envoy/Kubernetes 支持矩阵以及每个 payload 的 size/SHA256；
- LICENSE、第三方许可证、SPDX 和覆盖全部 payload/manifest 的 `SHA256SUMS`。

`esgw-release-verify -dir <release-dir>` 不访问 registry，也不要求 Docker：它验证 SHA256 闭包、manifest 集合、归档结构，以及四个 OCI layout 的 descriptor、全部 blob digest、OS/architecture、uid 65532、healthcheck、OCI labels 和关键文件权限。也可以在源码树运行 `DIST_DIR=<release-dir> make release-verify`。

`v1.0.0` 已作为首个正式版本发布，其 artifact/tag、OpenAPI、配置 schema、
CLI 与 Helm 接口共同构成后续 `1.x` 兼容审查的已发布基线。后续候选除
通过 OpenAPI/Go/Web 生成 clean-diff、Helm values schema、CLI/config
测试和协议 conformance 外，还必须与该基线比较。

systemd 交付同时包含 `upgrade.sh` 与 `rollback.sh`。跨 SQLite schema 的回滚必须使用升级前 snapshot 同时恢复 binary、配置和数据；`esgw.previous.*` 仅用于无持久格式变化时的人工诊断，不是完整回滚事务。

`make systemd-upgrade-test` 与 `make image-upgrade-test` 从仓库历史提交 `df0953b` 构建旧管理面 binary/镜像，以真实 v1 SQLite/dataDir fixture 验证当前版本迁移，再分别成对恢复旧 binary/镜像和持久数据。门禁要求完整 git history，因此 CI checkout 使用 `fetch-depth: 0`。

发行前还应完成 `make portability-test`、全量 Go/Web 门禁、Envoy validate matrix 和四拓扑 e2e。脚本先用 `go-licenses` 拒绝 forbidden Go 依赖，再结合 Go module 与 npm lock 生成可审计清单；任一包缺少许可证元数据都会失败。OCI 基础层固定到 Envoy 1.39.0 的平台 digest；脚本不 push registry、不创建 tag/GitHub Release、不签名。

## 首发检查单

- 从 clean worktree 构建，不设置 `ALLOW_DIRTY`，并对最终目录执行 `esgw-release-verify -require-clean`；
- OpenAPI/Go/Web 生成 clean-diff、协议 conformance、Helm schema/render、CLI/config 测试全部通过；
- Go 全仓使用受限并发与内存，Web desktop/mobile、三 Envoy minor、四部署拓扑和双 Kubernetes minor 当前树矩阵全部通过；
- 两个二进制归档、四个 OCI archive、LICENSE、第三方许可证和 SPDX 共 9 个 manifest payload，`SHA256SUMS` 覆盖 payload 与 manifest；
- 固定 version/revision/`SOURCE_DATE_EPOCH` 的两次构建逐文件摘要一致；
- 发布说明已明确披露托管私钥与 xDS 客户端私钥明文落盘的已知限制，并指向 [`security.md`](security.md) 的权限、加密卷/备份和 Kubernetes 外部 Secret 缓解措施；
- 未经显式授权不 push registry、不创建 tag/GitHub Release、不签名。

正式 tag `vX.Y.Z` 由 `.github/workflows/release.yaml` 执行发布：同一
version/revision/source epoch 连续构建两份发行集合，clean verifier 通过且
逐文件 SHA256 一致后，推送 `esgw` 与 `esgw-all-in-one` 的 amd64/arm64
GHCR manifest，并先创建草稿 GitHub Release、上传 11 个文件、核对资产数量，
最后才转为正式 Release。任一步失败时不得发布草稿。`v1.0.0` 已按此流程
发布并建立首个兼容性基线。

首发仍有明确限制：配置协议名为 `esgw/v1alpha1`；xDS 已支持可选
TLS/mTLS，但多节点 node id 管理和证书热加载尚未实现；托管私钥与 xDS
客户端私钥虽要求 0600，仍是未接入 KMS/静态加密的明文文件。发布说明必须
保留这些披露，完整边界与缓解见 [`security.md`](security.md)。
