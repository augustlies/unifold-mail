# syntax=docker/dockerfile:1
#
# Unifold 单容器镜像：前端构建 → 静态 Go 二进制（go:embed 打包 SPA）→ 精简运行时。
# 目标是在 1 vCPU / 1GB RAM 上运行，最终镜像必须小于 60MB（AGENTS.md 铁律 2）。

# ---------- Stage 1：构建 packages/shared 与 web/dist ----------
FROM node:22-alpine AS web
WORKDIR /src
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

# 只复制清单文件，依赖层可以在源码变化时复用缓存
COPY pnpm-workspace.yaml ./
COPY pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/shared/tsconfig.json packages/shared/
COPY web/package.json web/
RUN pnpm install --frozen-lockfile

COPY packages/shared/src packages/shared/src
COPY web/src web/src
COPY web/vite.config.ts web/tailwind.config.ts web/tsconfig.json web/components.json web/
COPY web/public web/public
# 默认皮肤（KW-01）：留空为白瓷；演示部署可 --build-arg VITE_DEFAULT_SKIN=kiroween。
# 只决定「用户没选过皮肤时」的默认值，用户在设置里的选择永远优先。
ARG VITE_DEFAULT_SKIN=""
ENV VITE_DEFAULT_SKIN=${VITE_DEFAULT_SKIN}
# 默认界面语言：留空为 zh-CN；演示部署可 --build-arg VITE_DEFAULT_LOCALE=en-US。
# 只决定「没有保存过语言偏好」时的默认值；用户或账号里保存的偏好永远优先。
ARG VITE_DEFAULT_LOCALE=""
ENV VITE_DEFAULT_LOCALE=${VITE_DEFAULT_LOCALE}
RUN pnpm --filter @unifold/web build

# ---------- Stage 2：CGO_ENABLED=0 静态编译单二进制 ----------
FROM golang:1.23-alpine AS backend
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
# 前端产物必须落在 go:embed 能看到的包目录内，主机上的旧产物先清掉
RUN rm -rf ./internal/api/dist
COPY --from=web /src/web/dist ./internal/api/dist
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/unifold ./cmd/unifold

# ---------- Stage 3：运行时 ----------
FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata

WORKDIR /app
COPY --from=backend /out/unifold /usr/local/bin/unifold

ENV UNIFOLD_DB_PATH=/app/data/unifold.db
# 数据卷只放 SQLite 与缓存；主密钥由独立挂载的 /etc/unifold 提供（铁律 5）
VOLUME ["/app/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/api/v1/system/health || exit 1

ENTRYPOINT ["unifold"]
CMD ["serve"]
