# T1: 工程脚手架、OpenAPI 类型、API Client 与基础组件

- 状态: 待开始

## 执行步骤
- [ ] 创建 `web/package.json`、`vite.config.ts`、`tsconfig.json`、`index.html`、`scripts/sync-embed.mjs`
- [ ] 安装 npm 依赖（含 Tailwind v4、fontsource、lucide-react、yaml、TanStack Query、React Router、Vitest、Playwright）
- [ ] 配置 `npm run generate` 从 `../api/openapi.yaml` 生成 `src/api/generated.ts`
- [ ] 实现 `src/api/types.ts`、`src/api/client.ts`、`src/api/queries.ts`
- [ ] 实现 `src/lib/yaml-sync.ts`（YAML AST 无损编辑 + 模板预设）与 `src/lib/format.ts`
- [ ] 实现 `src/styles/index.css`（`DESIGN.md` Token + 零内联样式）与基础 UI 组件库（Button, Badge, Card, Dialog, Drawer, Input, Select, Tabs, EmptyState, Toast）
- [ ] 实现 CSP 安全的 `YamlEditor` 与 `DiffViewer`
