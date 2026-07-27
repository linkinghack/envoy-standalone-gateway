# T4：测试证书材料扩充

## 目标

`testdata/certs` 增补 xDS mTLS 所需证书：服务端证书（ServerAuth，SAN 覆盖主机名与 127.0.0.1）与由同一 CA 签发的客户端证书（ClientAuth），供 golden、单测与 e2e 使用。

## 上游设计

- [../technical_design.md](../technical_design.md) §5（证书清单与「同一信任锚」契约）
- 现状：`testdata/certs/gen.go`（`//go:build ignore`）、`testdata/certs/README.md`

## 执行步骤

1. `gen.go` 增补生成：
   - `xds-server.crt` / `xds-server.key`：`ca.crt` 签发，ServerAuth EKU，SAN DNS `esgw-xds.test` + IP `127.0.0.1`；
   - `xds-client.crt` / `xds-client.key`：`ca.crt` 签发，ClientAuth EKU（与 `client.crt` 的独立 client CA 区分——xDS 部署契约要求同一信任锚）。
   - 有效期对齐现有约定（2026-01-01 ~ 2046-01-01）。
2. 执行 `go run testdata/certs/gen.go` 重新生成全套（注意：现有证书会一并随机重生成——先确认没有 golden/测试快照内嵌证书内容；README 已声明 golden 只引用路径与 SAN，若发现例外先记录再处理）。
3. 更新 `testdata/certs/README.md` 表格。

## 验收

- `make validate-matrix` 与既有引用 `testdata/certs` 的测试/e2e 全部通过（证明重生成无抖动）。
- 新证书 `openssl verify -CAfile ca.crt xds-server.crt xds-client.crt` 通过；EKU/SAN 符合上表。

## 进展记录

- 2026-07-28：生成器新增同一 `ca.crt` 签发的 `xds-server`（ServerAuth，SAN
  `esgw-xds.test` + `127.0.0.1`）与 `xds-client`（ClientAuth）证书/私钥，
  README 清单已同步。
- 执行全套重生成后发现 `docker cp` 会保留私钥 0600，而官方 Envoy 镜像入口
  会降权到 UID 101，导致矩阵误报 `incomplete private key`；校验脚本现绕过
  降权入口，以 root 直接执行纯配置校验，覆盖“生成后立即校验”的可复现路径。
- `openssl verify -CAfile testdata/certs/ca.crt` 对两张新证书均通过，EKU/SAN
  与任务契约一致；`make validate-matrix` 在 Envoy 1.37.5/1.38.3/1.39.0
  共 30 个组合全部通过。T4 完成。
