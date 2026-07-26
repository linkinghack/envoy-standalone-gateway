# Sprint 260731 进度追踪

| Task | 内容 | 状态 |
|---|---|---|
| T1 | 建立产品视觉方向与 `DESIGN.md` | 已完成 |
| T2 | 全局 token、字体、控件、面板重构 | 已完成 |
| T3 | 应用壳、导航、认证流程重设计 | 已完成 |
| T4 | 首页、配置、健康、流量页面语义收口 | 已完成 |
| T5 | 生成嵌入式控制台并通过检查 | 已完成 |
| T6 | 实时拓扑页面与高级可视化 | 后续迭代 |
| T7 | 重构 Objects 资源类型筛选与新建对象表单对比度 | 已完成 |
| T8 | 最近失败 CI 构建审计与逐项修复 | 进行中 |
| T9 | 修复 macOS 宿主运行容器 e2e 时的二进制架构错配 | 已完成 |

## 验证记录

- `npm run typecheck`：通过
- `npm run test`：6 个测试文件、15 项通过
- `npm run build`：通过，嵌入式控制台产物已更新

## T7 用户反馈修复

- 资源类型筛选从横向微型按钮改为两列、44px 高的选择网格。
- 筛选项使用 14px 字体，显示对应资源数量，并提供明显的整块选中态。
- 左侧对象区域扩展为 300px，筛选、对象列表、新建区形成明确层级。
- 新建对象的类型和名称字段使用高对比深色控件；输入文字、光标、placeholder 均可见。

## T8 CI 恢复

- 2026-07-25：审计 GitHub Actions run `30161204270`（HEAD `275e25f`）。15 个 job 中 10 个失败，归并为 Go lint、脚本执行位、systemd rollback 测试、Buildx OCI exporter、Web 文案定位、Docker runner 瞬态命名空间六类根因。
- 2026-07-25：开始按根因修复，并要求逐项复跑 Go/Web/packaging/Kubernetes/release/xDS 对应门禁；Docker runner 瞬态故障不得伪装成产品逻辑错误。
- 2026-07-26：定位本机 `npm run check` 的 Playwright 60 秒超时为 `all_proxy` 劫持 localhost 就绪探测；补齐 `NO_PROXY` 后完整 Web 门禁通过（15 单测、5 desktop e2e），并移除不属于桌面运维场景的 mobile Playwright 矩阵。
- 2026-07-26：复现 `e2e-xds` namespace 报错并确认其为次生错误：`esgw` 因旧 `-f /testdata/s1/input` 违反 `dataDir/config.d` 唯一真源约束先行退出。已将 S1 输入只读挂载到 `/var/lib/esgw/config.d`，同步 `-f` 路径，并在 namespace 重试耗尽时输出主容器状态与日志；Docker Desktop 本地 `make e2e-xds` 全断言通过。
- 2026-07-26：run `30171387951` 的 `delivery` 暴露 quickstart 固定安装镜像前置条件未在 CI 声明；job 现于 600 秒计时门禁前显式拉取 Envoy 1.39.0 与 http-echo 镜像，测试继续保持 fresh cache/layer/volume 和基础镜像缺失即失败语义。显式准备后的复跑又发现 prebuilt context 缺 `rootfs/`，现已同步发行目录权限布局、按 Docker server 架构构建 Linux binary 并增加容器内启动 smoke；本地完整 quickstart 125/600 秒通过，packaging/docs/portability 同步通过，手工复现文档已更新。
- 2026-07-26：run `30185392134`（HEAD `ddc3493`）已收敛至 14/15 job 通过，唯一失败为 `upgrade-rollback` 中的 `image-upgrade-test`：prebuilt all-in-one Dockerfile 所需的 `rootfs/` 与 `quickstart-gateway.yaml` 未进入临时 context。现已补齐与发行流程一致的目录/权限和示例文件，并按 Docker server 架构交叉编译 Linux 历史/当前二进制；本地 `make image-upgrade-test` 与 `make packaging-test` 均通过，待新一轮 CI 复核后关闭 T8。

## T9 容器 e2e 架构修复

- 2026-07-26：复现 `make e2e-static-managed` 将 macOS Mach-O 宿主二进制复制进 Linux Envoy 镜像，入口脚本执行时报 `Exec format error`。
- 容器二进制现按 Docker server 的 `linux/amd64` 或 `linux/arm64` 架构交叉编译到临时构建上下文，不再覆盖宿主 `bin/esgw`；镜像构建后立即在容器内执行 `esgw version`，将格式或架构错误前移为明确的构建阶段失败。
- 同步修复具有相同宿主二进制复制方式的 `e2e-topology-matrix`，其中 bootstrap 继续使用单独构建的宿主二进制生成。
- 首次完整复跑已通过镜像启动、真实 Envoy 热重启、发布和回滚，随后暴露 Objects 类型筛选新增数量后缀导致真实 Playwright 仍按旧精确名称定位；真实桌面与 Kubernetes 用例已改为在资源类型组内按 `Upstream <count>` 可访问名称定位。
- `bash -n e2e/static-managed/run.sh e2e/topology-matrix/run.sh`、`git diff --check`、`web/npm run typecheck` 均通过。
- macOS amd64 + Docker Linux amd64 本地 `make e2e-static-managed` 完整通过：真实 Envoy 启动/热重启、preview/publish/confirm/history/rollback、route/cluster stats、2 个 real-desktop 用例均成功，Kubernetes-only 用例按条件跳过。
- 同环境 `make e2e-topology-matrix` 完整通过：T1/T2 × xDS/static 四组合与零中断管理面重启断言全部成功。
