# T2：配置、存储与部署升级/回滚硬化

## 目标

把“新库可 reopen”和“文档写了备份命令”提升为真实 1.0 升级契约：历史 SQLite schema、文件真源、版本、账户、证书和 last-good 在升级中可验证保留；失败迁移不留下半升级数据库；systemd、Docker volume、Kubernetes PVC 均有可重复的 binary/image + 数据快照回滚路径。

## 设计约束

1. SQLite migration 按版本单调追加，每个版本的 DDL 与 `schema_migrations` 记录在同一事务提交；
2. 新库直接执行同一 migration 序列，不维护一份独立“最新 schema”绕过历史步骤；
3. 当前程序遇到高于自身支持版本的数据库必须拒绝启动，不能猜测兼容；
4. fixture 以真实历史提交 `d219577`（v1）、`1b7d690`（publish columns）和 `9e285c6`（auth/certificate columns）的 schema 为依据，不手写一个方便通过的近似旧库；
5. migration 验证数据值、索引、foreign key、列默认值和 schema version，不只验证 `Open` 返回 nil；
6. 不自动降级数据库。旧 binary 回滚必须与升级前 SQLite/file snapshot 一起执行；
7. 配置协议 source、`versions/*/config`、`certs` 是持久真源，旧 Envoy artifact 可重编译且不作为兼容承诺；
8. 所有 Go 验证继续使用 `GOMAXPROCS=2 GOMEMLIMIT=768MiB go test -p 1`，避免 WSL OOM。

## 执行步骤

1. 将 M-STORE schema 重构为显式、事务化、可顺序执行的 migration table；
2. 增加 v1/v2/v3 真实旧库 fixture builder，写入 settings/version/publish/user/session/certificate 数据；
3. 验证每个旧版本升级到 current 后数据、默认值、索引和所有 schema version 完整；
4. 增加 future-version 拒绝、坏旧 schema 失败与事务 rollback 后无半新增列/版本记录测试；
5. 建立完整旧 dataDir fixture，经新 binary 启动、API/compile/publish smoke 后验证 source/history/certs；
6. 扩展 systemd `DESTDIR`、Docker volume 和 kind PVC runner，演练升级失败与配套快照恢复；
7. 更新升级/备份文档、配置域设计和 Sprint 追踪，保存真实命令与诊断。

## 当前进展

- [x] 从 git 历史提取 v1/v2/v3 的真实 schema 形态；
- [x] M-STORE 改为 v1→v3 显式事务 migration；新库与旧库执行同一序列；
- [x] v1/v2 数据保留、历史 v1 部分列状态、future/gap 拒绝、失败全事务回滚和“version=3 但 schema 漂移”测试；
- [x] 完整 dataDir fixture 经 `core.NewApp` 启动迁移，逐字节保留草稿、不可变版本 source、证书与 key，并证明升级后可继续写 session/publish run；
- [x] systemd `upgrade.sh` 生成 0700/0600 一致 snapshot，`rollback.sh` 成对恢复 binary/config/data/unit；路径与 symlink 负例已覆盖；
- [x] `systemd_upgrade_test.sh` 从真实历史提交 `df0953b` 构建旧 binary，验证 v1 dataDir→当前 migration→旧 binary+旧 dataDir 恢复后重新 ready；
- [x] `image_upgrade_test.sh` 从同一历史提交构建旧 OCI image，验证 named volume migration 和旧 image+volume snapshot 回滚；
- [x] kind Kubernetes 1.34.8 真实完成 revision 1→2 image upgrade、PVC 一致 snapshot 恢复、`helm rollback 1`、登录/草稿/发布历史/代理恢复及再次 Pod 重建；
- [x] `make test` 默认加入 `GOMAXPROCS=2 GOMEMLIMIT=768MiB -p 1`，升级回滚独立 CI job 使用完整 git history；
- [x] `docs/upgrade.md`、`docs/backup-restore.md`、`docs/release.md` 与配置域系统设计同步；
- [x] Kubernetes 1.33.12 同链复验与最终全仓门禁。

## 已执行证据

- `env GOMAXPROCS=2 GOMEMLIMIT=512MiB go test -p 1 ./internal/store -count=1`：通过；
- `env GOMAXPROCS=2 GOMEMLIMIT=768MiB go test -p 1 ./internal/store ./internal/auth ./internal/certstore ./internal/conf ./internal/core -count=1`：通过；
- `make packaging-test systemd-upgrade-test`：staged lifecycle 与真实历史 binary/dataDir 回滚均通过；
- `make image-upgrade-test`：Docker 29.6.2 下真实历史 image、v1 named volume migration 和成对回滚通过；
- `make kubernetes-test`：Helm/schema/policy/kubeconform/raw clean-diff 通过；
- `ESGW_KIND_VERSION=1.34.8 make e2e-kind`：真实 Helm/PVC upgrade+rollback 及 S11 全链通过；首次运行暴露非 root helper 无权恢复挂载点 mtime，改用 `tar --touch` 后完整重跑通过。
- `ESGW_KIND_VERSION=1.33.12 make e2e-kind`：真实 discovery、浏览器快照、xDS publish/ACK、代理与 metrics 通过；revision 1→2 升级、PVC 一致快照恢复、`helm rollback 1`、旧镜像重启和持久状态恢复全链通过。

## 验收结论

SQLite 历史迁移与 systemd、Docker、Kubernetes 三种部署路径均已具备可重复的升级和成对回滚证据。Kubernetes 1.33.12/1.34.8 两个支持 minor 均验证 image + PVC snapshot 不变量；A2 兼容与迁移、A3 升级与回滚可关闭。T2 完成。
