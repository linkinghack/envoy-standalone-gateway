# T9：容器 e2e 二进制架构一致性

## 问题

`e2e-static-managed` 和 `e2e-topology-matrix` 通过宿主 `make build` 生成 `esgw`，再直接复制到基于 Linux Envoy 的测试镜像。macOS 上该产物为 Mach-O；即使 CPU 架构相同，Linux 容器也无法执行并报 `Exec format error`。当 Docker server 架构与宿主 CPU 架构不同，该方式同样会生成错误架构的 ELF。

## 执行步骤

1. 从 Docker server 查询实际运行架构，并将 `x86_64`/`aarch64` 归一化为 Go 的 `amd64`/`arm64`。
2. 以 `CGO_ENABLED=0 GOOS=linux GOARCH=<docker-arch>` 构建镜像内二进制，同时保留 Makefile 的版本注入参数。
3. 将容器产物直接写入临时 Docker context，不覆盖宿主 `bin/esgw`；拓扑矩阵另建宿主产物执行 bootstrap。
4. 镜像构建后立即在容器内执行 `esgw version`，先于完整场景验证可执行格式和架构。
5. 复跑 shell 语法检查和 `make e2e-static-managed`；若架构修复后暴露后续独立失败，继续修正过期门禁并复跑到完整通过。

## 验收标准

- macOS + Linux Docker server 上不再把 Mach-O 二进制复制进镜像。
- `amd64` 和 `arm64` Docker server 均映射到对应的 Go 架构；未知架构以明确错误退出。
- 镜像内 `esgw version` smoke 通过后才启动 e2e 场景。
- `make e2e-static-managed` 完整通过。

## 结果

- 已完成脚本修复及镜像内启动 smoke。首次完整复跑不再出现格式错误，并通过热重启、发布和回滚阶段；同步修正随后暴露的 Objects 类型筛选 Playwright 过期定位。
- `make e2e-static-managed` 完整通过：2 个适用 real-desktop 用例通过，1 个 Kubernetes-only 用例按条件跳过。
- `make e2e-topology-matrix` 完整通过：T1/T2 × xDS/static 四组合及零中断管理面重启全部通过。
