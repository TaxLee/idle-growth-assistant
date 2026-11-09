# 无限升级·成长助手

面向放置游戏《无限升级》的个人成长记录工具。项目将按阶段加入等级记录、历史导入、可解释的预测和离线使用。

当前处于 **M0 工程初始化**。应用提供五个中文页面外壳，以及独立测试的 `bigint` 神力立方计算。

## 安装与启动

使用 Node.js 24.x（至少 24.15）和 npm 11 或更新版本。使用 nvm 时，可在项目根目录运行 `nvm install` 和 `nvm use`。

```sh
npm ci
npm run dev
```

按终端显示的地址打开应用。`/` 跳转到 `/overview`，底部导航包含概览、记录、预测和攻略，顶栏进入设置。

| 路径        | 页面 |
| ----------- | ---- |
| `/overview` | 概览 |
| `/records`  | 记录 |
| `/forecast` | 预测 |
| `/guides`   | 攻略 |
| `/settings` | 设置 |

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

## 项目结构

```text
src/
  app/          应用布局与路由
  pages/        五个页面与未知路由回退
  components/   共享页面外壳
  domain/       精确神力计算及回归测试
  storage/      Dexie 空结构，M1 加入首个 schema
  import/       预留历史导入边界
  analysis/     预留统计与速率计算边界
  forecast/     预留预测与回测边界
  format/       预留数字、时间与单位展示边界
  guides/       预留经核实的攻略内容
  test/         React 组件冒烟测试
e2e/            生产预览端到端冒烟测试
docs/           产品规范、工程架构与阶段验收
fixtures/       原始历史与独立数值回归样本
design/         概念图参考
```

开始下一阶段前请阅读 [AGENTS.md](AGENTS.md) 和 [实施计划](docs/IMPLEMENTATION_PLAN.md)。工程边界及选型记录见 [工程架构](docs/ARCHITECTURE.md)、[技术决策](docs/DECISIONS.md) 和 [已知限制](docs/KNOWN_LIMITATIONS.md)。

## 数据保管

请保留 `fixtures/level_history_2026.txt` 的原始副本。该历史文件供回归验证，应用当前没有导入或记录写入入口。后续浏览器清理站点数据会影响 IndexedDB 中的记录，备份与恢复流程将在 M1 至 M2 落地。
