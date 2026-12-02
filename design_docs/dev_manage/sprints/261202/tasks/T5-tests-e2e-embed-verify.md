# T5: 测试覆盖、Playwright E2E、Go Embed 构建与许可证核验

- 状态: 待开始

## 执行步骤
- [ ] 编写单元测试（API client、YAML AST 双向同步与 escape hatch 保留、格式化与组件渲染）
- [ ] 配置 Playwright（`desktop`、`mobile`、`real-desktop`）并安装 Chromium 与系统依赖
- [ ] 编写 `e2e/console.spec.ts`（桌面 + 移动全功能冒烟 + 零 console/CSP 违规断言）
- [ ] 编写 `e2e/real-gateway.spec.ts` 与 `e2e/kubernetes-real.spec.ts`（对齐仓库既有真实 e2e 脚本契约）
- [ ] 运行 `cd web && npm run check`、`node scripts/dependency-licenses.mjs`、`go test ./...`、`make build`
- [ ] 更新 Sprint 追踪文档并完成清晰粒度的 Git 提交
