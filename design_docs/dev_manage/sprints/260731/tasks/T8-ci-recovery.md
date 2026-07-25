# T8：最近失败 CI 构建审计与恢复

## 目标

检查当前 HEAD 最近一次 GitHub Actions 失败构建，保留可审计的原始错误映射，逐项修复仓库内可行动问题，并复跑对应门禁。

## 失败基线

- Workflow run：`30161204270`
- Commit：`275e25fc9e9d32065cc0bc631d2061c6d33f02f2`
- 时间：2026-07-25T14:13:00Z
- 结果：15 个 job 中 10 个失败

| Job | 原始错误 | 根因分类 | 状态 |
|---|---|---|---|
| `build-test-lint` | 59 issues：gofumpt 1、revive 51、staticcheck 7 | 新增 Go 代码未通过全量 lint | 修复中 |
| `e2e-xds` | `namespace path: lstat /proc/.../ns/net: no such file or directory` | `serve -f` 仍指向旧的 `/testdata/s1/input`，违反 `dataDir/config.d` 唯一真源约束，esgw 先退出后使共享 netns 消失；另保留真实 runc 瞬态故障的有界重试 | 已修复；本地 `make e2e-xds` 通过 |
| `e2e-s10-static` | 登录后找不到旧首页标题 `The edge, at a glance.` | 控制台重设计后真实测试定位未同步 | 修复中 |
| `upgrade-rollback` | `packaging-test` 无诊断退出 1 | `rollback.sh` 无执行位，错误又被负向测试重定向 | 修复中 |
| `delivery` | `packaging-test` 无诊断退出 1 | 同上 | 修复中 |
| `release` | `OCI exporter is not supported for the docker driver` | release 固定使用默认 `docker` Buildx builder | 修复中 |
| `kubernetes-packaging` | `packaging/kubernetes/verify.sh: Permission denied` | Git 索引执行位缺失 | 修复中 |
| `e2e-kind (1.33.12)` | `e2e/kind/run.sh: Permission denied` | Git 索引执行位缺失 | 修复中 |
| `e2e-kind (1.34.8)` | `e2e/kind/run.sh: Permission denied` | Git 索引执行位缺失 | 修复中 |
| `web` | 5 项 Playwright 找不到旧标题/旧导航标签 | 控制台重设计后 mock e2e 定位未同步 | 已修复；本地 `npm run check` 通过 |

## 执行步骤

1. 修正所有由 Make/CI 直接执行的 shell 脚本 mode，并让 packaging 负向用例区分“安全拒绝”和“脚本不可执行”。
2. 让 release 自动选择或创建支持 OCI exporter 的 `docker-container` builder，同时保持本地显式 builder 覆盖能力。
3. 修复 59 项 Go lint，不通过降低 lint 规则绕过。
4. 将 Playwright 定位同步到当前已交付的页面标题和导航名称，覆盖桌面 mock 与真实网关用例；移除不符合产品使用场景的移动端项目。
5. 对 xDS compose 启动的已知 Docker/runc 瞬态故障做有界清理重试，不放宽任何流量或 ACK 断言。
6. 复跑受影响的本地门禁，并记录不能在本机完整验证的环境矩阵。

## xDS 根因修正

- 2026-07-26：在 Docker Desktop 复现后单独启动 `esgw`，确认 namespace 报错是次生错误；主容器首先以 `core: config directory /testdata/s1/input must equal dataDir source /var/lib/esgw/config.d` 退出。
- Compose 将同一份 S1 输入只读挂载至 `/var/lib/esgw/config.d`，并让 `serve -f` 指向该唯一真源；证书仍经 `/testdata` 挂载，配置内容和 golden 输入均不改写。
- namespace 重试耗尽时附带输出 esgw 状态和日志，使主容器退出不再被误判为纯 runc 瞬态故障。
- Docker Desktop 29.6.2 / Compose 5.3.1 本地执行 `make e2e-xds` 通过：A7 ready、A2 五类资源、A4 三方版本一致、A5 五类 ACK、A3 四项真实流量断言全部成功。

## Web 本地验证补充

- 本机设置 `all_proxy=http://127.0.0.1:7890` 且未设置 `NO_PROXY` 时，Vite 在 206ms 内监听 `127.0.0.1:4173`，直接访问返回 200；Playwright 的 `webServer` 探测却经代理连续返回 502，最终在 60 秒超时。
- Playwright 配置现在显式将 `127.0.0.1`、`localhost` 合并进大小写两种 `NO_PROXY` 环境变量，不依赖操作系统代理绕过列表。
- 管理控制台按桌面运维场景验收，移除默认和真实网关 mobile project 及 mobile-only 用例。
- Node 24.18.0 下执行 `npm run check`：6 个 Vitest 文件、15 项单测、生产构建和 5 项 desktop Playwright 全部通过；端到端部分耗时 6.4 秒。

## 验收标准

- `golangci-lint run ./...`、受限 Go 全仓测试通过；
- `npm run check` 通过，desktop mock e2e 与真实测试定位一致，本地代理不会劫持 webServer 就绪探测；
- `make packaging-test` 在 Linux 通过，且失败时输出明确诊断；
- 所有直接执行脚本在 Git 索引中为 `100755`；
- release builder 检查在 `docker` driver 下不会进入必然失败的 OCI export；
- xDS 仅重试已识别的 runtime namespace 瞬态错误，其他 compose 错误立即失败；
- 最终变更与 run `30161204270` 的每个失败 job 一一对应。
