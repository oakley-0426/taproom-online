SHELL := /bin/bash
.DEFAULT_GOAL := help

.PHONY: help install check start lan dev build deps test test-db backup restore restore-check restore-drill db-init system-check system-install system-start system-tests system-stop
export BACKUP_FILE RESTORE_DB

help:
	@printf '%s\n' '软件开发商统一入口（Node跨平台，无需Mac安装器）' '  node scripts/system.mjs check|install|start|tests|stop' '  node scripts/system.mjs health --configured-env  显式只读数据检查，不加载.env' '  make system-check / system-start / system-tests / system-stop  对应统一入口'
	@printf '%s\n' '桶与酒头 · 常用操作' '  make install  首次安装环境、配置数据库并启动（需联网）' '  make check    检查 Mac 系统兼容性' '  make start    启动本地数据库和应用（Control+C 停止）' '  make lan      构建并启动局域网访问（Control+C 停止）' '  make dev      开发模式（数据库需已启动）' '  make build    修改代码后重新构建（先停止应用）' '  make deps     按锁定版本安装依赖' '  make test     类型、业务、酒款、图片规则和来源校验测试' '  make test-db  数据库集成测试（数据库需已启动）' '  make backup   备份业务数据到 backups（数据库需已启动）' '  make db-init  初始化数据库索引（数据库需已启动）'

	@printf '%s\n' '  make restore-check BACKUP_FILE=备份路径  仅校验备份' '  make restore BACKUP_FILE=备份路径 RESTORE_DB=新库名  恢复到新库' '  make restore-drill  备份当前数据并在独立库演练恢复'

install:
	@bash scripts/setup-macos.sh

check:
	@bash scripts/setup-macos.sh --check

start:
	@bash scripts/run-npm.sh internal

lan:
	@bash scripts/run-npm.sh internal:lan

dev:
	@bash scripts/run-npm.sh dev

build:
	@bash scripts/run-npm.sh build

deps:
	@bash scripts/run-npm.sh --ci

test:
	@bash scripts/run-npm.sh test:store-performance
	@bash scripts/run-npm.sh test:youzan
	@bash scripts/run-npm.sh test:monthly-report
	@bash scripts/run-npm.sh test:boards
	@bash scripts/run-npm.sh test:operations-observation
	@bash scripts/run-npm.sh test:v100
	@bash scripts/run-npm.sh test:poster-ui-feedback
	@bash scripts/run-npm.sh test:integrated
	@bash scripts/run-npm.sh test:v099
	@bash scripts/run-npm.sh test:supplier-catalog
	@bash scripts/run-npm.sh test:succession
	@bash scripts/run-npm.sh test:reconciliation
	@bash scripts/run-npm.sh test:supplier-portal
	@bash scripts/run-npm.sh test:system-management
	@bash scripts/run-npm.sh test:supplier-accounts
	@bash scripts/run-npm.sh test:fixed-suppliers
	@bash scripts/run-npm.sh test:v092
	@bash scripts/run-npm.sh test:v091
	@bash scripts/run-npm.sh test:v09
	@bash scripts/run-npm.sh test:preparation
	@bash scripts/run-npm.sh test:assistant-order-suggestions
	@bash scripts/run-npm.sh test:ui-clarity
	@bash scripts/run-npm.sh test:usability
	@bash scripts/run-npm.sh test:employee-mobile
	@bash scripts/run-npm.sh test:feishu-approval
	@bash scripts/run-npm.sh test:order-approval
	@bash scripts/run-npm.sh test:system-assistant-lifecycle
	@bash scripts/run-npm.sh test:purchase-orders
	@bash scripts/run-npm.sh test:purchase-payment-records
	@bash scripts/run-npm.sh test:assistant-workflow
	@bash scripts/run-npm.sh test:lifecycle
	@bash scripts/run-npm.sh test:local-trial
	@bash scripts/run-npm.sh test:system-assistant-diagnostics
	@bash scripts/run-npm.sh test:system-assistant-tools
	@bash scripts/run-npm.sh test:system-assistant-business
	@bash scripts/run-npm.sh test:voice-business-review
	@bash scripts/run-npm.sh test:system-assistant-receipt
	@bash scripts/run-npm.sh test:system-assistant-tencent
	@bash scripts/run-npm.sh test:development-journey
	@bash scripts/run-npm.sh test:catalog-purchase-price
	@bash scripts/run-npm.sh test:pricing
	@bash scripts/run-npm.sh test:procurement
	@bash scripts/run-npm.sh test:purchase-import
	@bash scripts/run-npm.sh test:purchase-document
	@bash scripts/run-npm.sh test:system-cli
	@bash scripts/run-npm.sh test:build-info
	@bash scripts/run-npm.sh test:data-health
	@bash scripts/run-npm.sh test:system-navigation
	@bash scripts/run-npm.sh test:data-integrity
	@bash scripts/run-npm.sh test:tap-control
	@bash scripts/run-npm.sh test:feedback
	@bash scripts/run-npm.sh test:permissions
	@bash scripts/run-npm.sh typecheck
	@bash scripts/run-npm.sh test:domain
	@bash scripts/run-npm.sh test:origin
	@bash scripts/run-npm.sh test:beers
	@bash scripts/run-npm.sh test:images
	@bash scripts/run-npm.sh test:materials
	@bash scripts/run-npm.sh test:search
	@bash scripts/run-npm.sh test:search-stream
	@bash scripts/run-npm.sh test:research
	@bash scripts/run-npm.sh test:searchpro
	@bash scripts/run-npm.sh test:catalog-filter
	@bash scripts/run-npm.sh test:image-storage
	@bash scripts/run-npm.sh test:posters
	@bash scripts/run-npm.sh test:backup
	@bash scripts/run-npm.sh test:drafts
	@bash scripts/run-npm.sh test:client-linkage

test-db:
	@bash scripts/run-npm.sh test:staff-board-db
	@bash scripts/run-npm.sh test:table-orders-db
	@bash scripts/run-npm.sh test:store-performance-db
	@bash scripts/run-npm.sh test:youzan-db
	@bash scripts/run-npm.sh test:daily-report-delivery-db
	@bash scripts/run-npm.sh test:monthly-report-db
	@bash scripts/run-npm.sh test:operations-observation-db
	@bash scripts/run-npm.sh test:poster-ui-feedback-db
	@bash scripts/run-npm.sh test:integrated-db
	@bash scripts/run-npm.sh test:v099-db
	@bash scripts/run-npm.sh test:supplier-catalog-db
	@bash scripts/run-npm.sh test:succession-db
	@bash scripts/run-npm.sh test:reconciliation-db
	@bash scripts/run-npm.sh test:supplier-portal-db
	@bash scripts/run-npm.sh test:system-management-db
	@bash scripts/run-npm.sh test:supplier-accounts-db
	@bash scripts/run-npm.sh test:fixed-suppliers-db
	@bash scripts/run-npm.sh test:v092-db
	@bash scripts/run-npm.sh test:v091-db
	@bash scripts/run-npm.sh test:preparation-db
	@bash scripts/run-npm.sh test:purchase-document-db
	@bash scripts/run-npm.sh test:usability-db
	@bash scripts/run-npm.sh test:booking-invoices-db
	@bash scripts/run-npm.sh test:order-approval-db
	@bash scripts/run-npm.sh test:feishu-approval-db
	@bash scripts/run-npm.sh test:system-assistant-lifecycle-db
	@bash scripts/run-npm.sh test:purchase-orders-db
	@bash scripts/run-npm.sh test:purchase-payment-records-db
	@bash scripts/run-npm.sh test:lifecycle-db
	@bash scripts/run-npm.sh test:system-assistant-business-db
	@bash scripts/run-npm.sh test:system-assistant-db
	@bash scripts/run-npm.sh test:supplier-labels-db
	@bash scripts/run-npm.sh test:catalog-purchase-price-db
	@bash scripts/run-npm.sh test:procurement-db
	@bash scripts/run-npm.sh test:purchase-import-db
	@bash scripts/run-npm.sh test:tap-control-tencent-db
	@bash scripts/run-npm.sh test:data-health-db
	@bash scripts/run-npm.sh test:account-setup-db
	@bash scripts/run-npm.sh test:data-integrity-db
	@bash scripts/run-npm.sh test:system-integration-db
	@bash scripts/run-npm.sh test:catalog-snapshot-db
	@bash scripts/run-npm.sh test:tap-control-db
	@bash scripts/run-npm.sh test:feedback-db
	@bash scripts/run-npm.sh test:permissions-db
	@bash scripts/run-npm.sh test:permissions-acceptance-db
	@bash scripts/run-npm.sh test:permissions-migration-db
	@bash scripts/run-npm.sh test:permissions-long-task-db
	@bash scripts/run-npm.sh test:permissions-session-db
	@bash scripts/run-npm.sh test:mongo
	@bash scripts/run-npm.sh test:search-db
	@bash scripts/run-npm.sh test:image-api-db
	@bash scripts/run-npm.sh test:files-db
	@bash scripts/run-npm.sh test:adoption-db
	@bash scripts/run-npm.sh test:catalog-delete-db
	@bash scripts/run-npm.sh test:catalog-editor-db
	@bash scripts/run-npm.sh test:backup-db
	@bash scripts/run-npm.sh test:poster-copy-db
	@bash scripts/run-npm.sh test:linkage-db

backup:
	@bash scripts/run-npm.sh backup

restore-check:
	@test -n "$$BACKUP_FILE" || { echo '用法：make restore-check BACKUP_FILE=backups/文件.json'; exit 1; }
	@bash scripts/run-npm.sh restore --file "$$BACKUP_FILE" --check

restore:
	@test -n "$$BACKUP_FILE" && test -n "$$RESTORE_DB" || { echo '用法：make restore BACKUP_FILE=backups/文件.json RESTORE_DB=新库名'; exit 1; }
	@bash scripts/run-npm.sh restore --file "$$BACKUP_FILE" --target "$$RESTORE_DB"

restore-drill:
	@bash scripts/run-npm.sh restore:drill

db-init:
	@bash scripts/run-npm.sh db:init

system-check:
	@node scripts/system.mjs check

system-install:
	@node scripts/system.mjs install

system-start:
	@node scripts/system.mjs start

system-tests:
	@node scripts/system.mjs tests

system-stop:
	@node scripts/system.mjs stop

# Requires a locally available Chromium/Playwright; uses synthetic responses only.
.PHONY: test-ui-buttons
test-ui-buttons:
	@bash scripts/run-npm.sh test:button-recovery-ui
