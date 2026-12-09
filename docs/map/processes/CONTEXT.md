# 流程卡维护

## Inputs

- Working：`../objects/_index.md`、调用入口及其事务或返回点，具体路径见所选对象卡。
- Reference：`../_templates/process.md`、`../_meta/schema.md`。

## Process

1. 从玩家操作沿实际调用顺序读取函数；标出预览、写入及派生的边界。
2. 填写输入输出对象路径，记录能重现关键边界的测试。

## Outputs

本目录每个操作一张卡。[流程索引](_index.md)从卡片生成。

## Check

沿入口至输出重走该操作，并找到一个可能使结果改变的测试。按[核验步骤](../CONTEXT.md)复核。
