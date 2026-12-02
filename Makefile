# Unifold —— 构建、测试与 Lint 的统一入口（AGENTS.md 第 3 节）

BACKEND_DIR := backend
WEB_DIR     := web
BIN         := $(BACKEND_DIR)/bin/unifold
# The SPA is embedded from this directory (go:embed cannot reach ../web/dist).
SPA_DIST    := $(BACKEND_DIR)/internal/api/dist
GO          ?= go
PNPM        ?= pnpm

.DEFAULT_GOAL := help

.PHONY: help test test-backend itest license-check lint build gen-api ai-catalog dev dev-backend dev-web clean demo-up demo-seed demo-reset

help: ## 显示可用命令
	@grep -hE '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

test: test-backend ## 跑通全部自动化测试（后端 + 已初始化的前端包）
	@if [ -f packages/shared/package.json ]; then $(PNPM) --filter @unifold/shared test; else echo "skip @unifold/shared tests (not initialised yet)"; fi
	@if [ -f $(WEB_DIR)/package.json ]; then $(PNPM) --filter @unifold/web test; else echo "skip @unifold/web tests (not initialised yet)"; fi

test-backend: ## 后端单元测试（含竞态检测）
	cd $(BACKEND_DIR) && $(GO) test -v -race ./...

GREENMAIL_IMAGE ?= greenmail/standalone:2.1.15

itest: ## 可选集成测试：起 GreenMail 容器（需 docker），跑 -tags integration 用例后删容器；make test 不跑
	@command -v docker >/dev/null 2>&1 || { echo "make itest 需要 docker（施工机没有 docker 时只在 CI 跑）"; exit 1; }
	@name=unifold-itest-greenmail-$$$$; \
	trap 'docker rm -f '"$$name"' >/dev/null 2>&1 || true' EXIT INT TERM; \
	docker run -d --rm --name "$$name" -m 256m \
		-e JAVA_OPTS="-Xms32m -Xmx128m -Djava.net.preferIPv4Stack=true" \
		-e GREENMAIL_OPTS="-Dgreenmail.setup.test.smtp -Dgreenmail.setup.test.imap -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.auth.disabled" \
		-p 127.0.0.1:3025:3025 -p 127.0.0.1:3143:3143 $(GREENMAIL_IMAGE) >/dev/null && \
	cd $(BACKEND_DIR) && $(GO) test -tags integration -race -count=1 -run 'TestGreenMail' ./internal/imapengine/...

license-check: ## 依赖协议白名单与字体许可检查
	bash scripts/check-licenses.test.sh
	bash scripts/check-licenses.sh

lint: license-check ## 依赖与字体许可检查 + 后端 go vet + 前端类型检查
	cd $(BACKEND_DIR) && $(GO) vet ./...
	@if [ -f packages/shared/package.json ]; then $(PNPM) --filter @unifold/shared typecheck; else echo "skip @unifold/shared typecheck (not initialised yet)"; fi
	@if [ -f $(WEB_DIR)/package.json ]; then $(PNPM) --filter @unifold/web typecheck; else echo "skip @unifold/web typecheck (not initialised yet)"; fi
	bash scripts/check-personal-info.sh

gen-api: ## 由 docs/openapi.yaml 生成共享 TypeScript 类型
	$(PNPM) --filter @unifold/shared gen-api

ai-catalog: ## 从 models.dev 重新生成 AI 服务商目录快照
	cd $(BACKEND_DIR) && $(GO) run ./cmd/gen-ai-catalog -o internal/aiprovider/catalog/models-dev.json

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

# Judge demo instance (fake mail only): see scripts/demo-seed/README.md. Needs scripts/demo-seed/judge.env.
JUDGE_COMPOSE := docker compose -p unifold-judge -f scripts/demo-seed/compose.judge.yml --env-file scripts/demo-seed/judge.env

demo-up: ## Build and start the judge demo stack (Unifold + GreenMail), creating its directories and master key first
	bash scripts/demo-seed/reset.sh --init-only
	$(JUDGE_COMPOSE) up -d --build unifold greenmail

demo-seed: ## Fill the running judge stack with fake mail, mailboxes, the judge agent token and pending approvals
	$(JUDGE_COMPOSE) run --rm seed

demo-reset: ## Wipe the judge database and fake mail, restart the stack and reseed (add DEMO_RESET_ARGS=--build to rebuild)
	bash scripts/demo-seed/reset.sh $(DEMO_RESET_ARGS)
