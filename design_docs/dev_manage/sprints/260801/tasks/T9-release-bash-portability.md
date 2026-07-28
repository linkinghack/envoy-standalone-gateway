# T9：正式发行构建的 Bash 3.2 兼容性

## 背景

在 clean `9a92bd0` 上以 `VERSION=1.0.0`、固定 revision/source epoch
执行正式发行构建时，依赖、许可证、SPDX 和 amd64 二进制阶段均通过，
首个 OCI 构建在 `build_image` 中失败：

```text
packaging/release/build.sh: line 116: build_args[@]: unbound variable
```

根因是 macOS 自带 Bash 3.2 在 `set -u` 下不允许展开空数组；Linux CI
使用的新版本 Bash 接受该写法，因此既有 release job 未覆盖此平台差异。

## 修复

- 将所有镜像始终需要的 `--provenance=false --sbom=false` 放入
  `build_args` 初始值；
- all-in-one 的 `ENVOY_IMAGE` 继续按条件追加；
- 保持 Buildx 命令参数和产物语义不变，同时消除空数组路径；
- 不使用 shellcheck 抑制或关闭 `set -u`。

## 验收

- `bash -n packaging/release/build.sh`；
- macOS clean worktree 生成并验证 `VERSION=1.0.0` 全套 9 payload；
- 相同 version/revision/source epoch 再构建一份并逐文件比较 SHA256；
- 提交后的 Linux 远端 CI release job 继续通过。
