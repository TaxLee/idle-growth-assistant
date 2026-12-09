# 系统地图的范围与维护

地图跟随当前工作树。卡片回答“谁读写它、改动会影响哪里”；产品验收以 [PRD](../PRD.md) 为准，阶段进度见[实施计划](../IMPLEMENTATION_PLAN.md)。

## Inputs

- Working：从[变更索引](effects/CONTEXT.md)选一张卡，只读卡片列出的声明、调用点和回归用例。
- Reference：`_meta/schema.md` 定义核实状态，`../../AGENTS.md` 规定开发边界。

## Process

1. 从[对象模板](_templates/object.md)或[流程模板](_templates/process.md)复制新卡。沿一次实际调用读到返回值、事务提交或页面展示。
2. 核对源文件、行号、直接使用者和测试，再填写核实日期及工作树版本。未接入的规格留在实施计划中。
3. 在[变更影响索引](effects/CONTEXT.md)增加相应入口，执行下面的检查。若已知仓库外有脚本、任务或配置读取该路径，在目标卡写明消费者及路径。本次未提供外部消费者清单。

## Outputs

[对象](objects/_index.md)和[流程](processes/_index.md)各有一份生成索引。两个目录都是平铺架，每类卡共用一份维护契约。应用、样本和权威文档保留项目已有路径，以便测试及既有引用继续定位它们。

## Check

从仓库根目录运行：

```sh
python3 -I docs/map/_tools/index.py
python3 -I docs/map/_tools/index.py --check
python3 -I docs/map/_tools/links.py
```

再从根入口选一个实际改动，沿索引打开源码和一项直接回归，核对行为。将结论写入[核验记录](check.md)，首行使用 `pass` 或 `fail: 原因`。失败时先修卡片或入口。
