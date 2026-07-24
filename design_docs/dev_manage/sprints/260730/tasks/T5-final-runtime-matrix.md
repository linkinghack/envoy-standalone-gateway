# T5：最终 Envoy、Web 与 Kubernetes 真实矩阵

## 目标

不复用历史 Sprint 的成功状态，以当前树重新验证三 Envoy minor、P1 static/ADS 流量、四部署拓扑、managed 发布/回滚与控制台，以及双 Kubernetes minor 的 discovery/UI/xDS/proxy/metrics/PVC 链路。

## 验收

- [x] Envoy 1.37.5/1.38.3/1.39.0 × 10 个 static golden 全部通过 `--mode validate`；
- [x] 三个 Envoy minor 的 L4、extAuth、IPAccess/限流、downstream mTLS、熔断在 static/ADS 均通过，ADS 无 NACK；
- [x] T1/T2 × xDS/static 四拓扑通过，管理面重启期间真实流量零失败；
- [x] static-managed preview/publish/confirm/history/rollback、route/cluster stats、desktop/mobile UI 与热重启连续流量通过；
- [x] Web generate/typecheck、15 个 Vitest、build、desktop/mobile Playwright 当前树通过；
- [x] Kubernetes 1.33.12/1.34.8 的 Helm、discovery、真实 UI snapshot、xDS publish/ACK、代理、metrics、image upgrade、PVC snapshot rollback 与 Pod 重建恢复通过。

## 验证记录

- `make validate-matrix e2e-p1-xds`：三 Envoy minor 全矩阵通过；
- `make e2e-topology-matrix`：四拓扑与 zero-gap management restart 通过；
- `LD_LIBRARY_PATH=<临时解包运行库> make e2e-static-managed`：4 个适用 real desktop/mobile case 通过、2 个 Kubernetes-only case 按条件跳过；
- `ESGW_PLAYWRIGHT_LIBS=<临时解包运行库> make e2e-kind`：两个 pinned Kubernetes minor 完整运行链通过；
- WSL 缺少 Chromium 的 `libnspr4.so`/`libnss3.so`，仅在 `/tmp` 解包 Debian runtime library 后复验，没有修改系统或项目依赖。

T5 完成，A6/A7 核验通过。
