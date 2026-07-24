# T6：M2 证据、文档与 1.0 开发收口

## 目标

汇总 S12 当前树的契约、自动化、真实运行和发行证据，完成用户文档、roadmap 与 Sprint 状态同步。开发收口不执行外部发布，也不掩盖未达成需求。

## 最终门禁

- [x] 受限全仓 Go：24.96s，maximum RSS 946788KiB，无 swap；
- [x] Web generate/typecheck、15 tests、build、desktop/mobile Playwright；
- [x] protocol、packaging、image smoke、Kubernetes packaging、docs、portability；
- [x] 两次固定输入的 9-payload 发行集合逐文件 SHA256 一致，离线 verifier 全通过；
- [x] 三 Envoy minor、P1 static/ADS、四拓扑、static-managed 与双 Kubernetes minor 当前树真实矩阵；
- [x] `git diff --check` 通过。

## 收口结论

- 项目没有历史发布版本，首发前 compatibility checker/baseline 已删除；当前只证明首发候选内部一致性，实际 `1.0.0` artifact/tag 才能成为后续 `1.x` 基线；
- NFR-5 仍未达成：xDS 无 mTLS，托管 key 仍是 0600 明文文件，没有 KMS/静态加密或外部 Secret 生命周期；
- 未 push registry、未创建 tag/GitHub Release、未签名，dirty 开发证据不构成正式候选；
- S12 的开发、验证和文档工作完成，A1–A8 证据关闭；“开发收口”不表示上述限制消失或正式 `1.0.0` 已发布。
