所有命令都从仓库根目录运行：

## 1. 基础检查

go version
node --version
docker version
docker buildx version

git diff --check
git diff HEAD --summary

期望：

- Go 为 1.26.x
- Node 为 v24.x
- git diff --check 无输出
- git diff HEAD --summary 能看到相关脚本从 100644 变成 100755

如果使用 nvm：

nvm use 24

## 2. Go lint

env \
GOCACHE=/private/tmp/esgw-verify-go-cache \
GOLANGCI_LINT_CACHE=/private/tmp/esgw-verify-lint-cache \
golangci-lint run ./...

期望：

0 issues.

## 3. Linux 环境全仓 Go 测试

不要直接在 macOS 跑 make test，internal/proc 中部分测试依赖 Linux /proc。用容器模拟 CI：

docker run --rm \
-v "$PWD:/src" \
-w /src \
-e GOMAXPROCS=2 \
-e GOMEMLIMIT=768MiB \
golang:1.26 \
sh -lc 'go test -p 1 ./...'

期望所有包最终通过，没有 FAIL。

## 4. 安装与回滚脚本

先验证本机入口：

make packaging-test

再验证 Ubuntu 环境：

docker run --rm \
-v "$PWD:/src" \
-w /src \
ubuntu:24.04 \
packaging/tests/install_test.sh

两者期望输出：

packaging install lifecycle: ok

## 5. Web 完整门禁

cd web
npm ci
npx playwright install chromium
npm run check
cd ..

这会依次运行：

- OpenAPI 类型生成
- TypeScript 检查
- 全部 Web 单元测试
- 生产构建
- desktop、窄屏、reduced-motion 与 Graph 规模 Playwright 测试

如果 Playwright 报 `Executable doesn't exist`，说明当前依赖版本对应的 Chromium 尚未安装，重新执行 `npx playwright install chromium`。项目配置会显式让 `127.0.0.1` 和 `localhost` 绕过代理，避免 `all_proxy` 等开发机代理变量劫持本地 Vite 就绪探测。

成功时退出码为 0。之后确认生成物没有意外漂移：

git diff --exit-code -- api/openapi.yaml web/src/api/generated.ts internal/console/ui

## 6. Kubernetes 打包门禁

make kubernetes-test

应依次通过：

- Helm lint
- RBAC/security policy
- kubeconform
- raw manifest clean-diff

如果只在拉取下面这个公共镜像时出现 registry: denied：

docker pull ghcr.io/yannh/kubeconform:v0.7.0

那是本机 GHCR 认证或网络问题。可以改由 GitHub Actions 验证；它不属于仓库逻辑错误。

## 7. xDS 和 static 真实链路

make e2e-xds

期望最终看到：

e2e-xds: all assertions passed

然后运行：

make e2e-static-managed

这会覆盖真实 Envoy、Graph 原子保存与 409、发布、回滚、真实生效拓扑、
Endpoint health、指标和 desktop 控制台。

最后验证 L4 数据面：

make e2e-l4

期望看到 TCP、TLS passthrough SNI、未知 SNI 拒绝和 UDP 全部通过。

## 8. Delivery job

先准备 quickstart 计时口径中的固定安装镜像；下载不计入产品从构建到首个代理响应的 600 秒门禁：

```sh
docker pull envoyproxy/envoy:v1.39.0
docker pull hashicorp/http-echo:latest
```

然后运行：

```sh
make packaging-test docs-test resource-test quickstart-test portability-test
```

随后验证两个镜像：

```sh
docker build -f packaging/docker/Dockerfile.esgw -t esgw:verify .
docker build -f packaging/docker/Dockerfile.all-in-one -t esgw-all-in-one:verify .
```

## 9. Release 构建

先安装 CI 锁定工具：

go install github.com/google/go-licenses@v1.6.0
go install github.com/anchore/syft/cmd/syft@v1.49.0
export PATH="$(go env GOPATH)/bin:$PATH"

创建一个不存在的输出路径：

release_parent=$(mktemp -d /private/tmp/esgw-release-verify.XXXXXX)
release_output="$release_parent/output"

当前工作树有修复改动，所以本地验证要允许 dirty 构建：

ALLOW_DIRTY=1 \
VERSION=ci \
DIST_DIR="$release_output" \
make release

验证发行物：

go run ./packaging/release/verify -dir "$release_output"
find "$release_output" -maxdepth 1 -type f -print | sort

重点确认日志里不再出现：

OCI exporter is not supported for the docker driver

构建脚本会自动创建临时 docker-container builder，并在结束时清理。检查是否残留：

docker buildx ls | rg 'esgw-release-'

无输出是正常的。

因为这里用了 ALLOW_DIRTY=1，不要加 -require-clean；代码提交后，远端 CI 会执行 clean release 验证。

## 10. 完整 kind 双版本矩阵

这两项最重，每项最长约 35 分钟：

ESGW_KIND_VERSION=1.33.12 make e2e-kind
ESGW_KIND_VERSION=1.34.8 make e2e-kind

建议先完成 1–9，再跑这两项。

目前我已经确认通过的项目是：

- Go lint：0 issues
- 受影响 Go 包测试
- Web npm run check
- macOS 和 Ubuntu packaging-test
- Kubernetes Helm lint 与安全策略检查
