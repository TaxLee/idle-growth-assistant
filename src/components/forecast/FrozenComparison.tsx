import { useState } from 'react'
import type { PlanTrial } from '../../forecast/planTrial'
import { duration, panelText, stamp } from './scheduleFormat'

export function FrozenComparison({ trial: t }: { trial: PlanTrial }) {
  const [index, setIndex] = useState(t.selected)
  const candidate = t.candidates[index] ?? t.candidates[t.selected]
  return (
    <details>
      <summary>冻结目标与候选日程</summary>
      <p>
        起点 {stamp(t.anchor, t.zone)}，{t.level} 级，余额 {t.balance}{' '}
        原始神力。{panelText(t.panel)}。
      </p>
      <p>
        {t.goals
          ? '目标为攻击力 ' +
            t.goals.attack +
            '、暴击伤害 ' +
            t.goals.crit +
            '、物理／法术加成 ' +
            t.goals.bonus
          : '期限内提高三维最低项'}
        。{t.cost === 'workbook' ? '工作簿费用' : '实录报价'}与
        {t.payout === 'cube'
          ? '立方结算情景'
          : t.payout === 'paired'
            ? '配对实结比例'
            : '待定结算'}
        。每次操作 {duration(t.overhead)}。
        {t.daily ? '每日 ' + t.daily.join(' 至 ') + ' 可操作。' : ''}{' '}
        {t.priority.exp !== undefined
          ? '优先经验目标 ' +
            BigInt(t.priority.exp) / 100n +
            '.' +
            String(BigInt(t.priority.exp) % 100n).padStart(2, '0') +
            '。'
          : ''}
        {t.priority.other !== undefined
          ? '优先其他项目标 ' + t.priority.other + '。'
          : ''}
        {t.fallback !== undefined
          ? '缺段时假设每日增加 ' + t.fallback + ' 原始神力。'
          : ''}
      </p>
      <label>
        查看同期候选（共 {t.candidates.length} 个）
        <input
          type="number"
          min="1"
          max={t.candidates.length}
          value={index + 1}
          onChange={(e) =>
            setIndex(
              Math.max(
                0,
                Math.min(
                  t.candidates.length - 1,
                  Math.trunc(Number(e.target.value) || 1) - 1,
                ),
              ),
            )
          }
        />
      </label>
      <p>
        {index === t.selected ? '选定执行的日程' : '备选日程'} ·{' '}
        {candidate.offsets.length
          ? '转生偏移 ' + candidate.offsets.map(duration).join('、')
          : '全程保留本轮'}
        。
        {!candidate.complete
          ? '部分轮次暂时无法估算。'
          : t.goals
            ? candidate.hit === undefined
              ? '期限内未达标。'
              : '预计 ' + duration(candidate.hit) + ' 购齐。'
            : '预计期末最低项 ' + candidate.floor + ' 点。'}
      </p>
    </details>
  )
}
