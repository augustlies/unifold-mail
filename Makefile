# Unifold —— 构建、测试与 Lint 的统一入口（AGENTS.md 第 3 节）

BACKEND_DIR := backend
WEB_DIR     := web
BIN         := $(BACKEND_DIR)/bin/unifold
# The SPA is embedded from this directory (go:embed cannot reach ../web/dist).
SPA_DIST    := $(BACKEND_DIR)/internal/api/dist
GO          ?= go
PNPM        ?= pnpm

.DEFAULT_GOAL := help

.PHONY: help test test-backend lint build gen-api dev dev-backend dev-web clean

help: ## 显示可用命令
	@grep -hE '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

test: test-backend ## 跑通全部自动化测试（后端 + 已初始化的前端包）
	@if [ -f packages/shared/package.json ]; then $(PNPM) --filter @unifold/shared test; else echo "skip @unifold/shared tests (not initialised yet)"; fi
	@if [ -f $(WEB_DIR)/package.json ]; then $(PNPM) --filter @unifold/web test; else echo "skip @unifold/web tests (not initialised yet)"; fi

test-backend: ## 后端单元测试（含竞态检测）
	cd $(BACKEND_DIR) && $(GO) test -v -race ./...

lint: ## 后端 go vet + 前端类型检查与 Lint
	cd $(BACKEND_DIR) && $(GO) vet ./...
	@if [ -f packages/shared/package.json ]; then $(PNPM) --filter @unifold/shared typecheck; else echo "skip @unifold/shared typecheck (not initialised yet)"; fi
	@if [ -f $(WEB_DIR)/package.json ]; then $(PNPM) --filter @unifold/web typecheck; else echo "skip @unifold/web typecheck (not initialised yet)"; fi

gen-api: ## 由 docs/openapi.yaml 生成共享 TypeScript 类型
	$(PNPM) --filter @unifold/shared gen-api

build: ## 编译单二进制（前端产物经 go:embed 打包）
	@if [ -f $(WEB_DIR)/package.json ]; then \
		$(PNPM) --filter @unifold/web build && \
		rm -rf $(SPA_DIST) && mkdir -p $(SPA_DIST) && cp -R $(WEB_DIR)/dist/. $(SPA_DIST)/; \
	else \
		echo "skip web build (not initialised yet)"; \
	fi
	cd $(BACKEND_DIR) && CGO_ENABLED=0 $(GO) build -trimpath -ldflags "-s -w" -o bin/unifold ./cmd/unifold

dev: ## 同时启动后端 (:8080) 与前端开发服 (:5173)
	$(MAKE) -j2 dev-backend dev-web

dev-backend: ## 启动 Go 后端
	cd $(BACKEND_DIR) && $(GO) run ./cmd/unifold serve

dev-web: ## 启动 Vite 前端开发服
	$(PNPM) --filter @unifold/web dev

clean: ## 清理构建产物
	rm -rf $(BIN) $(WEB_DIR)/dist $(SPA_DIST)
