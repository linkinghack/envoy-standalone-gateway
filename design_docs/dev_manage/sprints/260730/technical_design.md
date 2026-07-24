# Sprint 260730 技术设计

## 1. 收口原则

S12 不再增加产品功能面，工作对象是“已经实现的 P1 是否能作为 1.0 被长期维护”。每个结论必须绑定四层证据：静态契约、自动化单元/集成、真实运行、发行/运维复现。缺任一层时只记录对应证据强度，不用低层证据替代高层结论。

所有 Go 门禁默认使用：

```bash
env GOMAXPROCS=2 GOMEMLIMIT=768MiB go test -p 1 ./... -count=1
```

race/fuzz 等独立高开销门禁按包分组串行执行，记录峰值；禁止恢复无界 `go test ./...` 作为本地验收命令。

## 2. 首发契约与版本策略

本项目尚未发布历史版本，S12 不设置虚构的 `1.0` compatibility baseline，也不拿当前工作树与自身比较来声称向后兼容。当前树是首个 `1.0.0` 的候选契约；本 Sprint 只验证协议/OpenAPI/Go/Web 生成结果、Helm schema、CLI/config 测试之间的内部一致性。实际发布的 `1.0.0` artifact/tag 才能成为后续 `1.x` 的历史兼容基线。

### 2.1 产品版本与配置 API 解耦

二进制 1.0 不等于配置 API 必须命名为 v1。`esgw/v1alpha1` 已形成协议规范、schema、conformance、用户样例和持久草稿；当前没有历史 beta/stable 版本需要转换，也没有证据证明字段已达到永久稳定。S12 默认决策为：

- 1.0 继续读取和写回 `esgw/v1alpha1`，不做无语义变化的批量改名；
- 记录候选首发契约；实际 `1.0.0` 发布后，`1.x` 变更才按兼容规则审查；
- 未来 v1beta1/v1 必须同时提供旧版本 reader、确定性转换器、双 schema 和 migration fixture，再允许成为默认输出；
- 协议 alpha 状态作为 1.0 已知限制显式披露，不把产品 1.0 表述为配置 API 永久稳定。

### 2.2 其他契约面

- OpenAPI：通过 spec-first 生成、operation 完整性与 Go/Web clean-diff 保证当前树内部一致；首发后再冻结历史基线；
- SQLite：migration 单向追加且可重复，启动前备份；旧 binary 回滚必须配套恢复数据快照；
- 文件布局：`config.d`、`native.yaml`、`versions`、`certs`、SQLite 和 run 文件边界冻结；临时文件只在 `${dataDir}/tmp`；
- CLI/配置/env：已文档化参数与 `esgw.yaml` strict schema 保持兼容；Helm values 由 JSON schema 守护未知字段和类型；
- 编译产物不是兼容 API，升级后可重编译，但 effective source 和版本记录不可丢失。

## 3. 升级与回滚验证

建立可自动化的升级 fixture：旧版布局/数据库/草稿 → 新 binary 启动/migrate → API 与 compile/publish smoke → 回滚时恢复升级前备份。systemd `DESTDIR` 测试验证配置保留、原子 binary 替换和 previous binary；Docker 验证 volume 不被镜像层覆盖；Kubernetes 验证 PVC、Recreate 单写者和 Helm upgrade/rollback 后对象/发布历史仍在。

运行时不变量：升级管理面期间 Envoy 保持 last-good；新进程 readiness 前不宣告成功；失败不得覆盖 operator 配置或删除旧 binary/volume snapshot。对不可逆 SQLite migration 明确“binary + 数据快照一起回滚”。

## 4. 安全与资源审计

安全矩阵按外部攻击面、持久数据、进程/容器权限、Kubernetes RBAC/NetworkPolicy、供应链五组审查。测试直接解析 systemd unit、Docker image config、Helm render、OpenAPI auth policy、Prometheus labels 和日志字段。Secret/密码/配置正文不得进入 metrics 或普通结构化日志。

资源矩阵记录：空载 RSS、启动 Argon2 暂态回收、Go test 峰值、discovery informer cache、stats series 容量、HTTP/body/admin 响应边界、临时目录生命周期、goroutine 退出和 image/archive size。现有上限必须有常量/测试；无界集合、无限 retry 或 decoder 不推进均列为阻断问题。

discovery 不以 Kubernetes 集群规模作为隐含无限预算：namespace informer 数、Service/EndpointSlice 对象数、endpoint address 总数和单对象 children 均有硬上限；缓存只保留查询需要字段。LIST 或 watch 超限进入显式 degraded，不能截取任意对象后继续宣称 active。搜索以有界 top-K 暂存结果，详情和静态 endpoint 快照通过 `truncated`/容量错误区分完整与不完整结果。

## 5. 发行物设计

发行输入由 git tree、`VERSION`、`SOURCE_DATE_EPOCH` 和锁文件确定。输出至少包含：

- linux/amd64、linux/arm64 静态归档；四平台 CLI 交叉构建作为 portability 证据；
- linux/amd64、linux/arm64 的 esgw 与 all-in-one OCI image build 证据；
- AGPL LICENSE、第三方许可证 CSV、SPDX JSON SBOM、SHA256SUMS；
- docs、protocol schema/spec/examples、systemd/Docker/Kubernetes/Helm 交付文件；
- release manifest，列版本、commit/source date、Go/Node/Envoy/Kubernetes 支持矩阵与文件摘要。

本 Sprint只生成和验证本地/CI artifact，不 push registry、不签名、不创建 tag。外部发布动作留给获得凭据和显式授权后的 release workflow。

## 6. 最终矩阵

总门禁分层执行：

1. 静态：format/lint/vet、OpenAPI/protocol/raw manifest clean-diff、docs links、licenses/SBOM；
2. 单元：有界 Go 全仓、分包 race/fuzz smoke、Web typecheck/Vitest/build；
3. Envoy：1.37.5/1.38.3/1.39.0 validate 与 P1 static/ADS 组合真实流量；
4. 运行拓扑：T1/T2 × xDS/static、managed publish/rollback/stats、浏览器 desktop/mobile；
5. Kubernetes：1.33.12/1.34.8 Helm、discovery/UI、xDS/proxy/metrics/PVC；
6. 发行：portability、install/upgrade、image smoke、resource baseline、archives/images/checksums/SBOM。

每个 runner 保存失败诊断，成功只记录稳定摘要。S12 最终矩阵引用具体命令和版本，不写“CI 已覆盖”作为唯一证据。
