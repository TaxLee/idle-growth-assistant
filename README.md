# 无限升级·成长助手

面向放置游戏《无限升级》的个人成长记录工具。等级、事件和导入的历史保存在当前浏览器。

在「概览」可查看最后实测等级、本轮理论神力曲线、观测段均值与历次实结总额，并直接记录等级或标记转生。「记录」支持手动录入、修订、按类型/日期/周期筛选，以及 TXT/CSV 导入。编辑导入的观测后仍可查看原始行。「设置」可导出和恢复 JSON 备份，支持旧版备份。

预测输入、录入和导入草稿、概览曲线范围、历史类型和日期筛选、攻略检索及恢复方式会自动保存在本机。同一浏览器打开相同站点即可继续。JSON 备份也包含这些数据。

「攻略」提供可检索的游戏规则、配点建议和记录说明。「收益计算器」按工作簿参数估算理论神力和目标时间。计算器中主动保存的实测可参与本轮预测；同属性的多个周期覆盖同一时段后，还可查看下一轮的等级估算。「预测」从最后实测出发，可按目标等级或理论神力查询 ETA，也可指定时间推算等级。[工作簿算例](docs/WORKBOOK_CALCULATOR.md)

## 导入自己的等级历史

1. 打开「记录」，选择 `fixtures/level_history_2026.txt` 或粘贴自己的文本。确认来源时区，默认是 `Asia/Shanghai`。
2. 点击「文件格式模板」查看 TXT 和 CSV 的写法，可复制或下载示例文件。
3. 点击「预览导入」核对有效观测、边界、错误和警告，再确认写入。原始文件和行号随观测保留，同分钟的不同等级按来源顺序排列。重复导入同一份文件可安全重试。
4. 在「设置」导出 JSON 并妥善保存。换设备后先选择「恢复到空库」，查看预览后确认。向已有历史补充数据时，可显式选择「合并到现有历史」并检查冲突。[数据契约](docs/data-model.md)

## 安装与启动

在 macOS 的 Finder 中，双击项目根目录的 [`Start.command`](Start.command)。脚本会构建当前代码，复用相同版本或替换由本目录启动的旧预览，然后在默认浏览器打开最新的概览。站点地址仍为 `http://127.0.0.1:5173/`，同一浏览器可继续使用本地记录。端口被旧开发版或其他服务占用时，终端会提示先停止该服务。

双击后打开的页面立即使用最新构建。已打开的页面可继续当前操作。若设置中显示「新版已下载」，完成操作后关闭该应用的所有窗口，再重新打开，离线版也会切换到新版。

启动需要 Node.js 24.x（至少 24.15）。缺少依赖或 `package-lock.json` 晚于上次安装时，启动器会使用 npm 11 或更新版本执行 `npm ci`。使用 nvm 时，可在项目根目录运行 `nvm install` 和 `nvm use`。开发调试使用独立的 5174 端口。

```sh
npm ci
npm run dev
```

按终端显示的地址打开应用。`/` 跳转到 `/overview`，手机底部或桌面顶栏可进入概览、记录、预测、收益计算器和攻略。设置入口位于顶栏右侧。

| 路径          | 页面       |
| ------------- | ---------- |
| `/overview`   | 概览       |
| `/records`    | 记录       |
| `/forecast`   | 预测       |
| `/calculator` | 收益计算器 |
| `/guides`     | 攻略       |
| `/settings`   | 设置       |

## 安装生产版并离线使用

双击启动的玩家使用上文的 5173 地址。也可以手动构建并在 `http://127.0.0.1:4173/settings` 验证发布目录。不同地址各自保存数据，换地址时先在原地址导出 JSON，再到新地址的设置页恢复。

```sh
npm run build
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

1. 首次打开时保持联网（本机预览请保持服务运行），在「设置 → 安装与离线」等到「离线已就绪」。
2. 点击「安装成长助手」，或使用浏览器菜单的「安装应用」「添加到主屏幕」。在 iPhone 上可从 Safari 分享菜单添加。直接使用同一浏览器也可离线打开。
3. 断网或停止本机预览后，从应用图标或原地址重新打开。记录、预测、内置攻略，以及 JSON 备份与恢复都在本机运行。

部署到手机可访问的站点时，将整个 `dist/` 发布到固定 HTTPS 站点的根路径。配置页面导航回退到 `/index.html`，缺失的静态资源返回 404。`/sw.js`、入口 HTML、清单及固定文件名图标应允许重新校验，带内容哈希的 `/assets/` 可长期缓存。更新时完整发布同一批构建产物，再切换线上版本。

联网打开同一站点，在设置中点「检查更新」。出现「新版已下载」后，完成手上的操作，关闭该应用的所有标签页和独立窗口，再重新打开。资源未下载完整时可继续使用已就绪的旧版，重新联网后重试。切换版本会保留同一站点的 IndexedDB 数据。换浏览器、设备或站点地址时请使用 JSON 备份迁移。

## 历史预测复核

运行 `npm run backtest -- --output /tmp/idle-growth-backtest` 可生成逐切点 CSV 和汇总 JSON。记录间的估值及跳过原因在报告中分别计数。[预测方法与实测误差](docs/prediction-method.md) · [桌面 Excel 多参数对照](docs/WORKBOOK_CALCULATOR.md)

## 工程检查

```sh
npm run typecheck
npm run lint
npm run format:check
npm run test
npm run build
npx playwright install chromium --only-shell
npm run test:e2e
```

Vitest 默认在 Node 中测试数学模块，React Testing Library 冒烟用例使用 jsdom。Playwright 启动本机生产预览，使用无头 Chromium 验证 360px 和 1280px 的页面导航与键盘操作。`npm run format` 格式化工程文件，`npm run preview` 预览已有的 `dist/` 构建。

在 macOS 上可加跑桌面 WebKit，验证离线录入、备份恢复、截图识别及键盘操作。剪贴板权限和安装诊断的两个专项用例由 Chromium 执行。

```sh
npx playwright install webkit
PLAYWRIGHT_WEBKIT=1 npm run test:e2e -- --project=desktop-webkit --workers=1
```

## 项目结构

```text
src/
  app/          应用入口、布局、路由与全局样式
  pages/        六个页面与未知路由回退
  components/   记录表单、历史列表、曲线与共享界面
  domain/       精确神力、观测、事件与周期规则
  storage/      Dexie 存储、事务导入和 JSON 备份恢复
  import/       TXT/CSV 解析、来源与行级预览
  analysis/     截点统计、观测段均值与曲线数据
  forecast/     近期回归、同段均值、目标预测与滚动回测
  format/       神力数值与单位展示
  guides/       标注来源及适用范围的内置攻略
  test/         React 组件冒烟测试
e2e/            生产预览中的历史导入、记录、图表、恢复和页面导航测试
docs/           产品规范、工程架构、初始化说明与阶段验收
fixtures/       原始历史、数值回归样本与计算器工作簿
design/         概念图参考
```

开始下一阶段前请阅读 [AGENTS.md](AGENTS.md) 和 [实施计划](docs/IMPLEMENTATION_PLAN.md)。工程边界及选型记录见 [工程架构](docs/ARCHITECTURE.md)、[技术决策](docs/DECISIONS.md) 和 [已知限制](docs/KNOWN_LIMITATIONS.md)。

## 数据保管

请保留 `fixtures/level_history_2026.txt` 的原始副本。历史回归直接读取这份文件，固定算例通过日期和时间定位。后期账号的真实历史配合独立的低量级边界用例，覆盖原始神力、`K`、`M`、`B`、`T` 与更高单位。单位表见 [PRD 第 6.1 节](docs/PRD.md#61-精确神力计算)。

浏览器清理站点数据会移除 IndexedDB 中的记录。请将 JSON 备份保存到浏览器之外。
