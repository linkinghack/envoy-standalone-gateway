# T6：文档同步（已知限制 + mTLS 指引）

## 目标

按决策记录 D3 执行要求与 T1~T5 落地形态，同步四份用户/设计文档。本 task 是 NFR-5 闭环的最后一块，完成后冲刺验收 A7 达成。

## 上游设计

- [../technical_design.md](../technical_design.md) §7
- [决策记录 D3 执行要求](../../../../requirements/02-security-functional-enhance.md#决策记录2026-07-27)

## 执行步骤

1. `docs/security.md`：
   - 「已实现的保护」增补 xDS 可选 TLS/mTLS（配置示例、单档语义、证书更换 = 重启 esgw、v1 无热加载）；
   - 「1.0 明确边界」增补**托管私钥明文落盘**已知限制 + 缓解：tls.key 0600 / 目录 0700、dataDir 置于加密磁盘或 tmpfs、备份排除或加密、Kubernetes 环境外部挂载 secret 逃生通道（按当前 Helm/manifests 现状如实写——不支持额外挂载则写为操作指引而非产品能力）；xDS 客户端私钥同属此限制。
2. `docs/release.md`：首发检查单增加已知限制声明项（指向 security.md）。
3. `docs/configuration.md`：进程配置表增补 `deliver.xds.tls.*` 六字段（certFile/keyFile/clientCAFile/caFile/clientCertFile/clientKeyFile）与非 loopback 规则。
4. `design_docs/system_design/260717-1-deliver-layer-design.md`：
   - §1.3 配置草案的 `# tls: ... P2 预留` 注释更新为已实现字段；
   - §2.7 两条「P2 预留」表述更新为已实现形态；
   - §8 DL3 行注明 mTLS 已由 S14 落地，剩余多节点 node id 管理仍属 FR-3.6 专项。

## 验收

- 四份文档与代码行为一致（字段名、默认值、错误信息可对照 `internal/config`）；
- `bash scripts/docs-test.sh`（或既有 docs 校验）通过；
- requirements A7 达成，可提请关闭冲刺。

## 进展记录

- 2026-07-28：`docs/security.md` 已补充 xDS TLS/mTLS 配置、单档语义、
  换证重启要求，以及托管/xDS 客户端私钥明文落盘的权限、加密卷/tmpfs、
  备份缓解。Kubernetes 逃生通道按现状写明需自维护 post-renderer/Kustomize/
  私有 chart 补丁，官方 chart/raw 尚无额外挂载开关。
- `docs/release.md` 首发检查单已增加已知限制披露；`docs/configuration.md`
  已补齐六字段表和非 loopback 规则；下发层设计 §1.3/§2.7/§8 已更新为
  S14 落地形态。
- `make docs-test`、`go build ./...` 与 T1~T5 目标包回归通过；
  `make test` 仍有既有 macOS `/proc` 假设失败，另一次 watcher 时序抖动在
  `go test -count=3 ./internal/conf` 复跑全部通过。T6/A7 完成。
