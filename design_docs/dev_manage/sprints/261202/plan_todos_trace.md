# Sprint 261202 任务拆解与进度追踪

- **分支**: `feat/console-redesign`
- **周期**: 2026-12-02
- **状态**: 进行中

## 任务清单

| Task | 标题 | 跟踪文档 | 状态 |
| --- | --- | --- | --- |
| T0 | 环境依赖准备（Node 24 / npm / gofumpt）与旧前端彻底清理 | 本表记录 | 已完成 |
| T1 | 工程脚手架、OpenAPI 类型生成、API Client、YAML AST 同步引擎与设计体系基础组件 | [tasks/T1-scaffold-api-design-system.md](tasks/T1-scaffold-api-design-system.md) | 待开始 |
| T2 | 控制台壳层（AppShell + ⌘K + 草稿条）、认证引导流、概览工作台与实时流量拓扑 | [tasks/T2-shell-auth-overview-topology.md](tasks/T2-shell-auth-overview-topology.md) | 待开始 |
| T3 | 网关配置工作台（Routes / Listeners / Upstreams / Policies / Gateway / YAML 专家工作区 / 快速反代向导 / K8s Service 导入） | [tasks/T3-config-workbench-wizard.md](tasks/T3-config-workbench-wizard.md) | 待开始 |
| T4 | 发布中心（预览 Diff / 发布 / 生效确认 / 版本历史 / 回滚）、运行状态、流量统计、证书库与系统账号页 | [tasks/T4-release-runtime-stats-system.md](tasks/T4-release-runtime-stats-system.md) | 待开始 |
| T5 | 单元测试、Playwright 桌面/移动/真实链路测试、Go embed 构建验证与许可证检查 | [tasks/T5-tests-e2e-embed-verify.md](tasks/T5-tests-e2e-embed-verify.md) | 待开始 |

## 变更日志

- `2026-12-02`: 安装 Node.js v24.23.0、npm 11.21.3、gofumpt；新建分支 `feat/console-redesign` 并提交删除旧前端（commit `64465b3`）。
- `2026-12-02`: 创建 Sprint 261202 需求、技术设计与任务追踪文档。
