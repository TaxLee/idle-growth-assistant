# 对象卡维护

## Inputs

- Working：`_index.md` 中与本次改动有关的卡片，以及该卡引用的声明与使用者。
- Reference：`../_templates/object.md`、`../_meta/schema.md`。

## Process

1. 找到类型、表或计算结果的拥有者，核实谁能创建或修改它。
2. 沿一个实际消费者查明改动影响，记录测试位置。新增卡以模板起稿。

## Outputs

本目录每个对象一张卡。[对象索引](_index.md)从卡片生成。

## Check

从[变更影响索引](../effects/CONTEXT.md)选中此对象，沿卡片链接定位声明、一个消费者及回归测试。按[核验步骤](../CONTEXT.md)复核。
