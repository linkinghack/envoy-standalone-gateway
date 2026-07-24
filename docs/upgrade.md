# 升级与回滚

## systemd

先做一致备份并阅读发行说明，然后运行：

```sh
make build
sudo packaging/scripts/upgrade.sh ./bin/esgw
curl -fsS http://127.0.0.1:8080/readyz
sudo journalctl -u esgw --since '5 minutes ago'
```

升级脚本先停止管理面以完成 SQLite WAL 收尾；`KillMode=process` 下托管 Envoy 继续按 last-good 提供数据面。脚本在 `/var/backups/esgw/upgrade-<UTC>-<pid>/` 保存旧 binary、`/etc/esgw`、`/var/lib/esgw`、systemd unit 和 tmpfiles 配置，再原子替换 binary、重启并等待 `/readyz`。30 秒内未 ready 会自动成对恢复 binary 与 snapshot，并以非零状态退出。若管理 API 不在默认地址，升级时设置 `ESGW_UPGRADE_HEALTH_URL`。snapshot 包含账号、会话和私钥，目录/归档权限固定为 0700/0600；rollback 拒绝备份根目录外路径和 symlink。

若 readiness、配置或兼容检查失败，使用升级命令输出的 snapshot 路径回滚：

```sh
sudo packaging/scripts/rollback.sh /var/backups/esgw/upgrade-<UTC>-<pid>
curl -fsS http://127.0.0.1:8080/readyz
```

SQLite migration 只向前执行。rollback 脚本总是把旧 binary 与升级前的完整持久快照一起恢复，不允许旧 binary 直接打开新 schema；回滚前的新 binary 会另存为 `/usr/local/bin/esgw.failed.<timestamp>`，便于离线排障。不要只使用兼容保留的 `esgw.previous.*` 文件做跨 schema 回滚。

## Docker

镜像标签应固定到版本而非 `latest`。升级前备份 volume，拉取/构建新标签，检查 compose diff 后重建：

```sh
docker compose -f packaging/compose/all-in-one.yaml config
docker compose -f packaging/compose/all-in-one.yaml up -d --build
docker compose -f packaging/compose/all-in-one.yaml ps
```

all-in-one 重建会重启数据面；需要零数据面重启的升级路径应把 Envoy 外置。回滚必须先停止写入 volume 的 gateway，再同时恢复旧镜像标签和升级前 volume 归档；不能只切换旧镜像。具体备份边界见[备份与恢复](backup-restore.md)。

## Kubernetes

持久化安装固定单副本并使用 `Recreate`，避免 Helm upgrade 窗口出现两个 PVC writer。升级前先取得应用一致的 PVC snapshot/存储后端快照，再升级到固定 image tag：

```sh
helm upgrade esgw ./packaging/helm/esgw -n esgw --reuse-values --set image.tag=<new-version> --wait
kubectl -n esgw rollout status deployment/esgw-esgw
```

若新 Pod 不能 ready，先把 Deployment 缩容到 0，恢复升级前 PVC snapshot，再执行 `helm rollback esgw <revision> -n esgw --wait`。SQLite migration 后不得只做 Helm revision 回滚而保留新数据。恢复后验证登录、草稿、版本历史、证书索引、实际代理流量和 `/metrics`。
