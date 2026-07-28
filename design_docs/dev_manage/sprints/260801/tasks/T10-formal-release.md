# T10：v1.0.0 正式发布

## 目标

在 S14 A1~A7 和最终 main CI 全部通过后，把同一已验证提交作为
`v1.0.0` 源码、发行制品、GHCR 镜像与 GitHub Release 的唯一基线。

## 发布前一致性

- Helm chart `version/appVersion`、raw manifest、用户 Kubernetes 文档和
  README 状态统一为 1.0.0；
- Release Notes 明确能力、支持矩阵、校验方法与私钥明文等已知限制；
- tag-only workflow 使用 tag 去掉 `v` 后的语义版本，拒绝其他 tag 形态。

## 原子发布流程

1. 在 tag 精确 revision/source epoch 上构建两份 9-payload + manifest/
   SHA256 集合；
2. 两份均通过 `esgw-release-verify -require-clean`，再逐文件比较 SHA256；
3. 将四个 OCI archive 推送为 `esgw`、`esgw-all-in-one` 的 amd64/arm64
   临时 tag，并组装 `1.0.0` 与 `latest` 双架构 manifest；
4. 创建 draft GitHub Release，上传 11 个顶层文件并核对资产数量；
5. 上述步骤全部成功后才将 draft 转为正式 latest Release；
6. 核对 tag/revision、Release 资产、匿名镜像拉取和离线 verifier，再更新
   Sprint/roadmap 的最终发布记录。

## 失败语义

- 构建、复现、镜像或资产任一步失败，Release 必须保持 draft 或不存在；
- 已公开 Release 不允许 workflow rerun 以 `--clobber` 静默覆盖；
- 不生成签名：仓库尚未冻结签名身份/密钥或 keyless provenance 契约，
  1.0.0 的发布门禁以 SHA256、SPDX、tag revision 和 GitHub Actions 证据为准。

## 完成记录（2026-07-29）

- main commit `71c004e0bc77eae52fd40831f7a96ced513f7cf7` 的 CI run
  `30378748794` 以 16/16 job 全绿通过；
- annotated tag `v1.0.0` 精确指向上述 commit，release workflow run
  `30379483875` 成功完成两次 clean 构建、逐文件复现、镜像与资产发布；
- GitHub Release 为 latest、非 draft、非 prerelease，共 11 个公开资产；
  manifest 包含 9 个 payload，revision 正确且 `dirty=false`；
- 两个 GHCR `1.0.0` manifest 均可匿名拉取，且仅包含
  `linux/amd64`、`linux/arm64`；
- 独立下载的全部资产通过 `SHA256SUMS` 与
  `esgw-release-verify -require-clean`，amd64 Linux 二进制输出
  `esgw 1.0.0`。

T10 已完成。发布后仅追加状态与证据文档，不移动或改写 `v1.0.0` tag。
