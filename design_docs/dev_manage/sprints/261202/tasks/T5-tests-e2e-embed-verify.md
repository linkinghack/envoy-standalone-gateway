# T5: 测试覆盖、Playwright E2E、Go Embed 构建与许可证核验

- 状态: 已完成

## 执行步骤
- [x] 编写单元测试（API client、YAML AST 双向同步与 escape hatch 保留、格式化、Auth 页面与 Topology 交互，5 个文件 13 项测试全部通过）
- [x] 配置 Playwright（`desktop`、`mobile`、`real-desktop`）并安装 Chromium 与系统依赖
- [x] 编写 `e2e/console.spec.ts`（桌面 1440×900 + 移动 390×844 全功能冒烟 + 严格 `default-src 'self'` CSP 零违规/零报错断言）
- [x] 编写 `e2e/real-gateway.spec.ts` 与 `e2e/kubernetes-real.spec.ts`（对齐仓库既有 `e2e/static-managed`、`e2e/s10-local`、`e2e/kind` 契约）
- [x] 运行 `cd web && npm run check`、`node scripts/dependency-licenses.mjs`（366 项依赖全部合规）、`go test -v ./internal/console/...`（`TestEmbeddedConsoleAssets` 通过）
- [x] 更新 Sprint 追踪文档并完成清晰粒度的 Git 提交

> 备注：当前开发机仅 1.9GiB 内存且无 Swap，未在本地重复链接完整 `cmd/esgw`（后端 Go 代码未做任何改动，Go embed 测试已通过，CI `build-test-lint` 将完成完整编译）。
