# Sprint 261202 需求文档：管理控制台全新重构（Clean-Slate Console Redesign）

## 1. 背景与目标

Envoy Standalone Gateway 的后端能力（抽象协议编译、xDS/static 下发、草稿与不可变版本、状态采集、时间序列统计、证书管理、Kubernetes 环境发现、实时流量拓扑）已完备，但原有前端控制台体验不佳、操作流不顺手。

本次冲刺在新分支 `feat/console-redesign` 上**彻底删除旧前端工程**，完全不参考历史前端实现，仅基于产品需求（`design_docs/requirements/`）、系统架构与协议/API 设计（`design_docs/system_design/`）、`api/openapi.yaml` 及 `DESIGN.md`（Control Room Instrument Panel），从零构建一套专业、高效、直觉化的 Web 管理控制台。

## 2. 用户价值与核心改进方向

1. **Nginx/HAProxy 运维直觉化配置**：
   - 将日常高频操作（`Route` / `Listener` / `Upstream` / `Policy` / `Gateway`）拆分为清晰独立的一等导航视图，不再把五类资源挤在难用的杂烩页面中。
   - 提供「30 秒快速创建反向代理」向导（基于 `POST /api/v1/config/objects/batch` 原子创建 Listener + Upstream + Route），让首次配置门槛低于 10 分钟（NFR-1）。
   - 每个配置对象提供**场景模板预设**、**跨对象智能选择器**（如 Route 自动列出 Listener 与 Upstream，选定 L4 Listener 自动切换为 L4 Forward 表单；Listener TLS 直接选择托管证书 `ref:` 或文件路径）。
2. **YAML 为底、表单零损耗双向编辑（U5 / FR-4.2）**：
   - 任何对象在可视化表单与 YAML 源码间无缝切换，基于 `yaml` AST 编辑，不丢注释与字段顺序。
   - 含 `envoyPatch` 等高级字段时以只读片段安全保留并明确标注，避免误吞配置。
3. **随处可见的草稿态与安全发布闭环（FR-4.5）**：
   - 顶栏全局草稿状态条实时反映未发布变更，一键校验 / 预览 / 发布。
   - 发布中心提供「校验与预览（源码 Diff + 编译资源 Diff）→ 确认发布（携带 `previewToken` 与 `expectedResourceVersion`）→ 实时生效确认（轮询 `PublishRun` / 支持超时 Recheck）」以及「版本历史、双版本对比、一键回滚（载入草稿或直接发布）」。
4. **真实数据面观测与实时流量拓扑（FR-4.3 / FR-4.4）**：
   - 概览首页一眼看清数据面健康、生效版本、流量脉冲、未发布状态与快捷操作。
   - 交互式实时流量拓扑（消费 `GET /api/v1/status/topology`），清晰呈现 `Listener → VirtualHost/Route → Cluster → Endpoint`，支持缩放、平移、搜索筛选、节点详情抽屉与关联指标展示。
   - 运行状态（Listeners / Clusters & Endpoints / Routes / Certs）与流量统计（`5m/15m/1h/6h` 窗口、RPS、成功率 `1-5xx/total`、延迟分位近似、状态码分布、SVG 时序曲线与 reset 断点标记）。
5. **环境感知与专家能力完整覆盖**：
   - Kubernetes 环境下（`GET /api/v1/disco/environment` `state=active`），在 Upstream 表单内无缝提供 Service 搜索、端口与就绪端点快照导入（支持静态快照填充或 `kubernetesService` 引用）；非 k8s 环境零打扰。
   - 专家工作区支持多文件草稿编辑、原生 Envoy static 模式（`sourceType=native`）、`EnvoyResources` 管理与编译产物（IR JSON + Static YAML）查看与导出。
   - 证书库支持上传 PEM 证书链与私钥（私钥只进不出）、查看 SAN/过期倒计时/引用关系与受保护删除。
6. **严格安全与工程集成要求**：
   - 100% 兼容管理面严格 CSP（`default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'`），无内联脚本、无运行时 `<style>` 注入、无外部 CDN 资源。
   - 保持 `Makefile`、`ci.yaml`、`internal/console` Go embed 及现有 `e2e/` 脚本的构建与测试接口完整兼容。

## 3. 验收标准

| 编号 | 验收项 | 验证方式 |
| --- | --- | --- |
| A1 | 旧前端已在新分支彻底删除，新工程从零构建 | Git commit history |
| A2 | OpenAPI 类型自动生成且与 `api/openapi.yaml` 零漂移 | `cd web && npm run generate && git diff --exit-code` |
| A3 | 全量 TypeScript 类型检查与 Vitest 单元测试通过 | `make web-test` |
| A4 | 生产构建成功并同步至 `internal/console/ui`，`go test ./internal/console/...` 与 `make build` 通过 | `make web-build && go test ./... && make build` |
| A5 | Playwright 桌面端（1440×900）与移动端（390×844）全链路测试通过且无 console/CSP 报错 | `make web-e2e` |
| A6 | 依赖许可证合规（`scripts/dependency-licenses.mjs` 全部包具备有效 license 字段） | `node scripts/dependency-licenses.mjs` |
| A7 | 兼容 `e2e/static-managed`、`e2e/s10-local`、`e2e/kind` 调用的 Playwright `real-desktop` 与 `e2e/kubernetes-real.spec.ts` 契约 | Playwright config & spec check |
