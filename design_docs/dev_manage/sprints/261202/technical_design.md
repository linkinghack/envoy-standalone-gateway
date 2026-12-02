# Sprint 261202 技术设计文档：全新管理控制台架构

## 1. 架构与技术选型

| 维度 | 选型 | 理由 |
| --- | --- | --- |
| 框架与构建 | React 19 + TypeScript 5 + Vite 6 | 轻量、极速构建、原生 ESM、产物无缝 `go:embed` |
| 路由 | `react-router-dom` v7 | 清晰的分页 URL 结构、面包屑、深链接直达单个资源与发布记录 |
| 服务端状态 | `@tanstack/react-query` v5 | 统一缓存、轮询（发布确认、运行状态、统计）、并发失效刷新 |
| 样式与设计体系 | Tailwind CSS v4（静态编译至 `/assets/*.css`）+ `DESIGN.md` Token | 严格满足 `Content-Security-Policy: default-src 'self'`，零运行时 `<style>` 注入、零内联 `style` |
| 字体 | `@fontsource-variable/ibm-plex-sans` + `@fontsource/ibm-plex-mono` | 100% 本地自托管打包至 `/assets/`，符合 `DESIGN.md` 字体阶梯 |
| 图标 | `lucide-react` | 一致的线性工程仪表盘图标体系，按需 tree-shake |
| OpenAPI 契约 | `openapi-typescript` | 从 `../api/openapi.yaml` 生成 `src/api/generated.ts`，零手写漂移 |
| YAML AST 引擎 | `yaml` (eemeli/yaml v2) | 支持 `parseDocument` AST 级无损编辑，保留注释、顺序与 `envoyPatch` |
| 图表与拓扑 | 纯 React + 响应式 SVG（使用 SVG 原生属性而非 inline CSS） | 极小体积、100% CSP 合规、流畅缩放/平移/点击检查、支持 reset 断点渲染 |
| 单元测试 & E2E | Vitest + Testing Library + Playwright | 覆盖 API 客户端、YAML AST 同步、表单投影、页面渲染与真实浏览器交互 |

## 2. 严格 CSP 合规设计

后端 `internal/api/server.go` 强制下发：
```
Content-Security-Policy: default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'
```
因此前端遵循四条铁律：
1. 不使用 `style={...}` 动态内联样式（进度条/占比条/拓扑位移/图表坐标均使用 SVG presentation attributes 如 `width`、`x`、`y`、`transform="translate(...)"` 或静态 Tailwind class）。
2. 不使用运行时注入 `<style>` 的库（如 Monaco 的动态样式注入、CSS-in-JS）。YAML 源码编辑器采用自研高性能无损代码编辑器组件（行号槽 + 实时语法高亮覆盖层 + 错误行标注 + Tab 缩进 + 键盘友好 + `yaml` 语法与 Schema 校验），既 100% 通过严格 CSP，又保证首屏体积极轻且支持原生表单自动化测试。
3. 所有静态资源（JS/CSS/woff2）统一由 Vite 输出至 `/assets/`，符合 `server.go` 仅对 `/assets/*` 做静态文件分发、其余路径回退 `index.html` 的规则。
4. 构建脚本 `scripts/sync-embed.mjs` 负责清空并同步 `web/dist` 至 `../internal/console/ui`。

## 3. 信息架构与路由设计

```
/setup                         首次引导创建管理员账号
/login                         管理员登录
/                              概览工作台（健康/版本/流量/快捷向导/待发布提醒）
/topology                      实时生效流量拓扑（SVG 画布 + 搜索筛选 + 节点/边检查器）
/config/routes                 路由规则列表 + 抽屉/分栏编辑器（HTTP Rules & L4 Forward）
/config/listeners              入口监听器列表 + 编辑器（HTTP/HTTPS/TCP/TLS/UDP + SNI 证书选择）
/config/upstreams              后端服务列表 + 编辑器（静态端点/DNS/K8s Service 发现导入 + LB/健康检查/TLS/熔断）
/config/policies               可插拔策略列表 + 7 类策略专用表单
/config/gateway                Gateway 全局设置（AccessLog / HTTP 默认值 / 全局策略）
/config/yaml                   YAML 多文件工作区 + 原生专家模式（native）+ EnvoyResources + 编译产物检查器
/releases                      发布中心（标签页：校验与发布 / 发布记录 / 版本历史与回滚）
/runtime                       运行状态（标签页：Listeners / Clusters & Endpoints / Routes / Certificates）
/stats                         流量统计（时间窗口 5m/15m/1h/6h + KPI + 状态码分布 + SVG 时序图 + Route/Cluster 维度表）
/certificates                  托管证书库（上传 PEM/私钥、SAN 与过期预警、引用关系、受保护删除）
/system                        系统信息、Kubernetes 发现状态、Prometheus 端点说明、当前会话与修改密码
```

此外提供全局能力：
- **全局草稿状态条**：挂载在主工作区顶部，当检测到草稿与生效版本有差异或处于未发布状态时，提供一键「校验」「前往发布」。
- **全局命令面板 (`⌘K` / `Ctrl+K`)**：快速跳转到任意页面、配置对象或触发「快速创建反向代理」向导。
- **全局 Toast 通知中心**：清晰反馈保存、校验、发布、回滚、错误与 `409 CONFLICT`（附一键刷新草稿）。

## 4. 模块与目录结构

```
web/
├── index.html
├── package.json
├── vite.config.ts
├── tsconfig.json
├── playwright.config.ts
├── scripts/
│   └── sync-embed.mjs
├── e2e/
│   ├── console.spec.ts           # Mocked 桌面/移动端全流程验收
│   ├── real-gateway.spec.ts      # 真实 esgw+Envoy 集成验收（供 e2e/static-managed & s10-local）
│   └── kubernetes-real.spec.ts   # 真实 kind Kubernetes 发现与快照验收（供 e2e/kind）
└── src/
    ├── main.tsx
    ├── app.tsx
    ├── styles/
    │   └── index.css             # Tailwind v4 + DESIGN.md CSS tokens + fontsource
    ├── api/
    │   ├── generated.ts          # openapi-typescript 自动生成
    │   ├── types.ts              # 领域补充类型（status/config/compiled 等）
    │   ├── client.ts             # 统一 Fetch 封装（自动附带 X-ESGW-Request: 1、统一错误处理）
    │   └── queries.ts            # TanStack Query keys & hooks
    ├── lib/
    │   ├── yaml-sync.ts          # YAML AST 无损双向同步引擎 + escape hatch 检测 + 默认模板
    │   ├── format.ts             # 时间、耗时、字节、RPS、证书到期倒计时格式化
    │   └── utils.ts              # cn() 等工具
    ├── components/
    │   ├── ui/                   # 基础组件（Button, Badge, Card, Dialog, Drawer, Input, Select, Tabs, EmptyState, Toast）
    │   ├── layout/               # AppShell（深石墨导航栏 + 移动端抽屉 + 顶部草稿条 + Cmd-K 面板）
    │   ├── editor/               # YamlEditor（CSP 安全代码编辑器）、DiffViewer（源码/资源 Diff）
    │   ├── charts/               # TimeSeriesChart（SVG 折线/面积图含 reset 断点）、StatusBar
    │   └── topology/             # TopologyCanvas（可缩放拖拽 SVG 流量拓扑）
    └── features/
        ├── auth/                 # AuthGuard, SetupPage, LoginPage
        ├── overview/             # OverviewPage
        ├── topology/             # TopologyPage
        ├── config/
        │   ├── QuickProxyWizard.tsx
        │   ├── ConfigObjectDrawer.tsx   # 通用表单 ↔ YAML 双向编辑容器
        │   ├── KubernetesServicePicker.tsx
        │   ├── forms/            # ListenerForm, RouteForm, UpstreamForm, PolicyForm, GatewayForm
        │   ├── RoutesPage.tsx
        │   ├── ListenersPage.tsx
        │   ├── UpstreamsPage.tsx
        │   ├── PoliciesPage.tsx
        │   ├── GatewayPage.tsx
        │   └── YamlWorkspacePage.tsx
        ├── releases/             # ReleasesPage（预览/发布/运行态确认/版本历史/回滚）
        ├── runtime/              # RuntimePage（Listeners/Clusters/Routes/Certs）
        ├── stats/                # StatsPage（概览 + 维度表 + 曲线）
        ├── certificates/         # CertificatesPage
        └── system/               # SystemPage（系统信息 + 账号改密）
```

## 5. 表单 ↔ YAML 双向同步核心机制

- 编辑单个协议对象时，以 `yamlText` 作为唯一真相源。
- 切换到表单时通过 `yaml.parseDocument(yamlText)` 解析 AST，投影为结构化对象；若解析失败，自动阻止切到表单并在 YAML 视图显示行列错误。
- 表单修改任何字段时，通过 `doc.setIn(path, value)` / `doc.deleteIn(path)` 精确更新对应 AST 节点再序列化，完整保留原有注释、字段顺序以及未表单化的 `envoyPatch` 字段。
- 保存时调用 `PUT /api/v1/config/objects/{kind}/{name}?expectedResourceVersion=...`（Content-Type: `application/yaml` 保留原文），乐观锁冲突时弹出清晰提示并支持重新加载最新草稿。
