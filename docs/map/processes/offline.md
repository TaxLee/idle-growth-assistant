---
type: process
universe: live
status: verified
verified_on: 2026-12-08
revision: 'main @ a193c38 + 当前工作树'
consumes: [../objects/records.md, ../objects/backup.md]
produces: [../objects/records.md, ../objects/backup.md]
---

# 离线打开与更新应用

从同一浏览器和站点打开生产版，在设置中确认「离线已就绪」，即可关掉服务或断网重开。[启动与安装](../../../README.md)

## 执行路径

1. Vite 根据实际发布文件生成带摘要的清单。首次安装完整缓存后，浏览器可以直接从本地打开页面与图表。[构建配置](../../../vite.config.ts) · [资源缓存](../../../pwa/worker.js)
2. 设置页展示安装、就绪和更新状态。旧页面关闭后启用下载完整的新版，缓存清理只针对本应用的旧发布资源。[状态处理](../../../src/pwa/client.ts) · [设置面板](../../../src/pwa/OfflinePanel.tsx)
3. 离线录入使用同一套本机事务，换设备或清理浏览器前从设置导出完整备份。[录入](edit-history.md) · [恢复](restore.md)

## 变更影响

更改入口地址、资源名或更新策略时，复验冷启动、按需图表、真实历史离线往返及旧窗口并存。[完整历史](../../../e2e/m4.spec.ts) · [多版本升级](../../../e2e/pwa-upgrade.spec.ts)
