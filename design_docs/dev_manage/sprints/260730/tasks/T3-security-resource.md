# T3：安全、资源与并发边界复核

## 目标

把 1.0 管理面的安全假设和资源上限从“实现看起来有限”提升为可执行契约：逐项核对外部监听、认证/CSRF、敏感数据、文件权限、容器/systemd/Kubernetes 权限、供应链、HTTP 与 Envoy admin 输入、discovery cache、统计序列、goroutine 和临时文件生命周期；修复可由合法输入触发的无界或不必要峰值，并保存空载 RSS、长期运行和受限 Go 门禁证据。

NFR-5 不因本任务而改写：当前 xDS 无 mTLS，托管私钥仍以 0600 明文文件持久化，因此“敏感配置只经加密通道或外部 Secret 管理”明确未达成。T3 只证明现有边界和降低风险，不用文件权限证据替代传输加密或外部 Secret 生命周期。

## 审计矩阵

| 分组 | 核对对象 | 必须证明的边界 | 证据 |
|---|---|---|---|
| 外部攻击面 | API、xDS、Envoy admin、metrics、gateway | API 默认 loopback，非 loopback ADS 拒绝；admin 固定只读 allowlist；HTTP 5s header/30s read/2m write/60s idle/64KiB header | `config_test`、`client_test`、`serve_test`、`make resource-test` |
| 身份与浏览器 | bootstrap/login/session/logout/CSRF | Argon2、session hash/expiry、HttpOnly/SameSite/Secure 语义、所有 mutation CSRF；IP/account 各 4096 key + overflow + 10m retention | `internal/auth/*_test.go`、`internal/api/server_test.go`、operation contract |
| 持久数据 | SQLite、config、versions、cert/key、backup、tmp | dataDir/版本/证书目录 0700，文件/key 0600；同目录 temp + fsync + rename；备份拒绝 symlink；私钥不进 API/日志/metrics | store/conf/certstore/proc/packaging 权限与失败清理测试 |
| 进程/容器 | systemd、OCI、Helm/raw | uid 65532、健康检查、示例可读；systemd hardening；容器/Pod cap drop、seccomp、最小 RBAC、可选 NetworkPolicy | `make image-smoke kubernetes-test packaging-test` |
| 输入容量 | JSON/YAML、admin JSON/Prometheus、query limit | JSON 1MiB、对象 2MiB、admin 16MiB；pagination ≤1000、discovery/series ≤200；超限显式错误 | `server_test`、`client_test`、API handler tests、OpenAPI |
| 内存集合 | series、inflight、subscriber、backoff、discovery informer | series 5000×2160；inflight/admin path 和 backoff path 为封闭 allowlist；订阅 buffer 8/16；discovery 32 namespace、5000 Service、10000 Slice、100000 endpoint address | state/xDS/discovery/auth 容量、top-K、超限与并发测试 |
| 生命周期 | poll/confirm/informer/proc goroutine、temp files | state stop、publisher detach、discovery Wait 同步 join；ticker/cancel 释放；所有 CreateTemp/stage 失败 defer 清理 | stop/join 单测、Clang race、temp 实现逐项审计 |
| 供应链 | modules/npm、licenses、SBOM、images | `go.sum`/`package-lock.json` 锁定；许可证/SBOM/双架构 image 在 T4 发行门禁统一生成 | T3 确认输入边界；artifact 结果归 T4，不提前宣称完成 |
| 资源基线 | 空载、Argon2 暂态、测试、archive/image | steady 47756 KiB <153600 KiB；启动峰值 176448 KiB；series 最大 heap 93447704 bytes；受限 Go 全仓通过 | `make resource-test`、`/usr/bin/time -v`、最大容量测试 |

## 已发现风险与处置

1. **P1：统计查询不必要的全量复制。** `Series` 先调用 `Snapshot` 复制最多 5000 条、每条 2160 点的全部缓冲，再应用 dimension/name/metric 过滤；合法的窄查询仍可瞬时分配约 86 MiB。改为在 store 锁内先匹配 key、只复制命中的逻辑长度点，并为最大 cardinality 窄查询增加分配/结果回归。
2. **P1：Envoy admin 响应上限缺少截断检测。** `io.LimitReader(..., 16MiB)` 在响应超限时可能把截断内容当作完整 body 返回。改为读取 `limit+1` 并显式拒绝；Prometheus 代理同样使用有界 copy。
3. **P1：管理 HTTP 慢连接边界不完整。** 当前只有 `ReadHeaderTimeout` 与 `IdleTimeout`。补齐保守的 request read/write timeout 和 `MaxHeaderBytes`，并用构造测试固定配置，避免未来回退。
4. **P1：认证限流 key 可被攻击者无界扩张。** 每个新客户端 IP 与用户名永久留在 `byIP`/`accounts` map。改为 10 分钟过期清理、各 4096 个独立 key 上限和共享 overflow bucket；超限时保持保守限流，而不是通过驱逐绕过爆破保护。
5. **P1：discovery 缓存与查询暂存集合隐含依赖集群规模。** 原 SharedInformer 缓存 Service/EndpointSlice 全对象，namespace 个数、对象数、endpoint children 和搜索匹配暂存均无机器上限。改为最多 32 namespace、5000 Service、10000 EndpointSlice、100000 endpoint address；单对象端口 64、endpoint address 5000；缓存对象只保留查询字段，LIST/watch 超限锁存 `CACHE_CAPACITY_EXCEEDED`，搜索用有界 top-K。
6. **P1：后台停止只 cancel、不 join。** discovery informer、publisher 订阅和 state poll/confirm 在组合根关闭时可能短暂越过 Store 关闭边界。补 `Wait`/done channel，同步等待 worker 退出；重复 stop 幂等，并以 race 覆盖。
7. **P1：all-in-one quickstart 示例父目录不可遍历。** uid 65532 无法读取 `/usr/share/esgw/examples/quickstart-gateway.yaml`。两种 Dockerfile 显式创建 0755 目录，image smoke 验证示例可读；quickstart 随机端口改由 Docker 原子分配，避免 TOCTOU。
8. **已量化：series 最大容量。** 5000×2160 理论原始值 86.4MB；当前测试实际 Go heap 93447704 bytes（约 89.1MiB），低于 128MiB 契约；窄查询仅复制一条逻辑采样。
9. **已知偏差：NFR-5 未达成。** xDS mTLS、外部 Secret 管理属于明确非范围；T3 文档和最终矩阵保持未达成，不降级为“已接受即通过”。

## 验证记录

- `make quickstart-test`：fresh Go cache、no-cache OCI layer、fresh volume、ready + real proxy，82 秒，目标 600 秒；
- `make image-smoke`：两类镜像 uid 65532、healthcheck、Envoy 1.39.0 和 quickstart 示例可读通过；
- `make resource-test`：steady RSS 47756 KiB、peak 176448 KiB、binary 71471266 bytes、target 153600 KiB；
- 最大 series 容量：heap 93447704 bytes；5000 cardinality 窄查询只复制一个逻辑 sample；
- `CC=clang CGO_ENABLED=1 ... go test -race -p 1 ./internal/disco ./internal/conf ...`：discovery capacity/informer 与 publisher subscription 通过；
- `go test ... -fuzz FuzzLoadFileMalformedInputReturns -fuzztime=5s`：80248 次执行通过；
- `make kubernetes-test`：Helm schema/policy/kubeconform/raw clean-diff/Envoy validate 通过；
- 最终受限全仓回归：30.22 秒，maximum RSS 937996 KiB，无 swap；`GOMAXPROCS=2 GOMEMLIMIT=768MiB go test -p 1 ./... -count=1` 全通过；
- Web 最终门禁：`npm run typecheck && npm run test && npm run build`，6 files / 15 tests 与生产构建通过；
- packaging 最终门禁：`make packaging-test image-smoke kubernetes-test docs-test` 全通过，覆盖安装生命周期、两类非 root 镜像、Helm/raw schema 与 policy、Envoy validate、文档配置示例。

## 执行步骤

1. 固化 HTTP、admin、series、discovery、subscriber、文件权限与 metric label 的边界清单；
2. 实现 series 先过滤后复制与逻辑长度 snapshot，增加最大 cardinality 和并发回归；
3. 实现 admin JSON/Prometheus 16MiB 硬上限与超限错误测试；
4. 固化管理 HTTP timeout/header 配置并验证慢请求退出语义；
5. 审计 goroutine、channel、timer、临时文件与 informer 退出，修复可重复增长；
6. 增加可重复空载 RSS/启动时间/快速安装计时 runner，区分 esgw 与 Envoy 进程；
7. 串行执行 race/fuzz smoke、受限全仓、packaging/security/docs 门禁，记录峰值；
8. 更新安全/配置/运维文档、requirements matrix 和 Sprint trace 后关闭 A4。

## 验收

- [x] 安全/资源矩阵每项有实现位置与直接测试或运行证据；
- [x] 所有管理请求体、admin 响应、搜索、series/cardinality 均有机器上限；
- [x] 最大 cardinality 的窄统计查询不复制无关 series；
- [x] poll/confirm/subscriber/informer/temp 生命周期无重复增长；
- [x] 空载 esgw RSS <150MiB，Argon2 暂态可回收且口径可复现；
- [x] Go 全仓在 `GOMEMLIMIT=768MiB`、`-p 1` 下通过；
- [x] NFR-5 继续明确标记未达成，不以权限硬化替代加密/Secret 结论；
- [x] T3 证据、用户文档、系统设计和 trace 同步。
