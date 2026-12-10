# 公开试用部署

当前 Netlify 测试版为 `2026-12-10.22`。已用 360px Chromium 验证线上版本和离线重开。[手机测试入口](https://preeminent-alfajores-0515f7.netlify.app/)

档位 1 原始备份和转生属性截图保存在本机。检出源码后，依赖这些本机样本的拟合复现、备份恢复和属性截图测试会自动跳过。已有的等级历史 TXT 继续作为常规回归夹具。

生产构建完成后，执行以下命令为原项目生成站点专用 ZIP。在原 Netlify 项目上传该 ZIP。离线清单同时接受原始 HTML 和已核对的平台标记；平台若变更标记，应重新比对实际 HTML 并验证离线重开。

```sh
python3 scripts/package-trial.py --netlify-site-id 33c0792d-4826-40b7-9d93-f70a7b5dd19f
```

首次打开后可直接手动记等级。等设置显示「离线已就绪」，关闭页面并断网重开，核对之前保存的等级。截图录入第一次选图需要联网；识别成功后，再断网选择另一张图验证离线识别。

## 历史候选版 RC1

应用版本为 `2026-12-10.13`，本地 Git 标签为 `trial-2026-12-10.13-rc1`。交付目录 `release-artifacts/` 包含静态 ZIP、SHA-256 校验文件和验收记录。部署者上传解压后的站点内容，玩家使用固定 HTTPS 网址。

玩家固定入口为 [无限升级·成长助手](https://preeminent-alfajores-0515f7.netlify.app/)。RC1 部署使用带有 Netlify 托管标记摘要的专用包。重发 RC1 时请使用 `release-artifacts/idle-growth-2026-12-10.13-rc1-netlify.zip`。包的重建方式和线上手机模拟结果见[验收记录](../release-artifacts/RC1-验收记录.md)。

## 部署到固定网址

1. 在一个长期使用的静态托管项目中选定主域名。可以沿用该项目的默认 HTTPS 域名，也可以先绑定自己的域名再邀请玩家。整个应用使用域名根路径，例如 `https://你的域名/overview`；项目子目录需要另行适配。
2. 校验 ZIP 后解压。打开输出文件夹应直接看到 `index.html`、`tutorial.html`、`sw.js`、`assets/` 和 `icons/`。把整批文件作为一次部署发布到站点根目录。使用 Netlify 时可在项目的 Deploys 页面拖入这个文件夹，后续更新继续部署到同一个项目。[Netlify 手动部署](https://docs.netlify.com/deploy/create-deploys/#drag-and-drop)
3. 包内的 `_redirects` 将六条应用路由内部改写为 `/index.html` 并返回 200，`_headers` 配置缓存。其他静态主机请设置等效规则。让入口、路由 HTML、`sw.js`、清单及固定文件名图标每次重新校验，带哈希的 `/assets/` 可长期缓存。缺失的静态文件返回 404。托管侧关闭会改写 HTML、注入脚本或重定向 HTML 文件名的处理，特别是 `/index.html` 和 `/tutorial.html` 必须由原路径直接返回。Service Worker 会逐项核对内容摘要。[路由规则](https://docs.netlify.com/manage/routing/redirects/rewrites-proxies/) · [响应头规则](https://docs.netlify.com/manage/routing/headers/)
4. 验收后分享**生产主域名**。本机旧档迁移时，在旧地址逐档生成 JSON，在手机正式网址打开设置、选择目标空档、选择文件并确认恢复。

## 交给玩家前验收

- 在常用手机浏览器直接打开主域名，再直接打开并刷新 `/records` 与 `/settings`。在设置页核对版本，并在「安装与离线」等待「离线已就绪」。
- 直接请求 `/sw.js` 应得到 JavaScript；`/assets/missing-file.js` 应得到 404。使用下方校验命令逐项对照线上文件，检测 HTML 重定向、回退误配和不完整发布。
- 用专用空档记一条等级。进入飞行模式，关闭并重开同一浏览器或主屏幕应用，查看记录，生成备份，再到另一空档预览并恢复。
- 上线新版时先保留上一版 ZIP，再在同一站点上传整包。已打开的旧页可继续使用；看到「新版已下载」后，完成输入、关闭全部旧页和独立窗口再重开，核对版本和存档。如果新包不完整，应重新发布完整包。回退使用已验证能读取当前数据格式的版本，回退前逐档生成备份。

## 手机玩家快速开始

在常用浏览器打开试用链接。若在 QQ 或微信里收到链接，可从菜单选「在浏览器打开」，以后用同一浏览器访问。在概览点「添加首条记录」，填入等级和游戏里的观测时间并保存。想先熟悉操作，可打开「打开教程」。离线资源就绪后可加入主屏幕。换浏览器、网址或设备前，先在设置里逐档导出 JSON。反馈入口在「设置 → 问题反馈与改进建议」。

## 从候选标签重建

在已有此标签的仓库执行以下命令。使用 Node.js 24.x（至少 24.15）、npm 11 及 Python 3。部署包可直接上传，玩家设备只需要浏览器。

```sh
git clone --no-local --branch trial-2026-12-10.13-rc1 . ../idle-growth-rc1
cd ../idle-growth-rc1
git status --porcelain
npm ci
npm run typecheck
npm run lint
npm test
npm run build
python3 scripts/package-trial.py
```

打包命令校验离线清单中的每个文件，生成 ZIP 和独立 SHA-256 文件。线上验收可在同一次构建目录执行以下命令，把示例域名替换成实际生产域名。

```sh
python3 scripts/package-trial.py --verify-url https://example.com
```

候选版教学使用截至 2026-12-08 10:02 的公开试用案例副本。后续更新测试夹具不会自动改变教学。归档只取生产资源和部署配置；仓库内的测试截图、工作簿及个人浏览器数据均在归档范围之外。
