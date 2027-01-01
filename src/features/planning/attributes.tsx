import { Link } from 'react-router'
import { attributes, type Timeline } from '../../domain/model'
import type { BudgetPlan, Candidate } from '../../domain/planner'
import { formatPower, grouped } from '../../domain/power'
import { fields } from '../../domain/workbook'
import { Card, Icon } from '../../ui/shared'
import { moment } from '../forecast/presentation'
import { scopes, type Goals } from './form'
import { duration } from './presentation'
import { Amount, Condition, Flags, Steps } from './statement'

export function BudgetCard({
  result,
  alternate,
  line,
  zone,
  goals,
  balance,
}: {
  result: BudgetPlan
  alternate?: BudgetPlan
  line: Timeline
  zone: string
  goals: Goals
  balance?: bigint
}) {
  const { reached, affordable, cost, level, gap, at, payoutRange } = result
  const original = line.latest
  const left = original && level !== undefined ? level - BigInt(original.level) : undefined
  const active = at !== undefined && original && at > original.at
  return (
    <Card
      title="转生前核对"
      icon="clipboard-check"

      actions={<span className="muted small">{scopes[goals.policy]}</span>}
    >
      <div aria-live="polite" className="plan-caption">
        <h3 className="metric">
          {reached
            ? '已达到所选目标'
            : affordable
              ? '余额可直接购齐'
              : level
                ? '最低结算等级 ' + grouped(level) + ' 级'
                : '尚需结算 ' + formatPower(gap)}
        </h3>
        {payoutRange && (
          <p className="small muted">
            历史结算比例适用于 {grouped(payoutRange.first)} 至 {grouped(payoutRange.last)} 级。
            {level === undefined &&
              payoutRange.threshold !== undefined &&
              '历史门槛 ' + grouped(payoutRange.threshold) + ' 级，仅供对照。'}
          </p>
        )}
        {left !== undefined && (
          <p>
            {left > 0n
              ? '距门槛还需 ' + grouped(left) + ' 级'
              : left === 0n
                ? '实测已到估算门槛'
                : '实测已过估算门槛'}
          </p>
        )}
        {active && <p className="plan-focus">预计 {moment(at, zone)} 达到门槛</p>}
        {active && at > line.asOf && (
          <p className="muted small">距现在还有 {duration(at - line.asOf)}</p>
        )}
      </div>
      <dl className="plan-amounts">
        <Amount label="购买预算" value={cost} />
        <Amount label="本档余额" value={balance} />
        <Amount label="尚需结算" value={gap} />
      </dl>
      {alternate &&
        (alternate.level !== level ||
          alternate.reached !== reached ||
          alternate.affordable !== affordable) && (
          <p className="small muted">
            若改为{goals.policy === 'stats' ? '五维' : '只升三维'}，
            {alternate.level
              ? '估算门槛为 ' + grouped(alternate.level) + ' 级'
              : alternate.reached
                ? '已达标'
                : alternate.affordable
                  ? '余额可购齐'
                  : '仍需核对结算条件'}
            。
          </p>
        )}
      <Flags messages={result.warnings} />
      <p className="hint">建议转生前核对实际到账、持有余额和游戏内升级费用。</p>
      <details className="plan-disclosure">
        <summary>核对精确数值</summary>
        <div className="plan-caption">
          {active && <p>从最后实测起 {duration(at - original.at)}</p>}
          <p>目标购买预算 {String(cost)} 原始神力</p>
          <p>本档余额 {balance === undefined ? '未记录' : String(balance) + ' 原始神力'}</p>
          <p>尚需结算 {String(gap)} 原始神力</p>
          {original && <p>最后实测理论神力 {String(original.power)}</p>}
          {attributes.map(
            (k) =>
              result.costs[k] !== undefined && (
                <p key={k}>
                  {fields[k]}费用 {String(result.costs[k])}
                </p>
              ),
          )}
          <Link to="/guides?article=before-reset">转生前要查什么？</Link>
        </div>
      </details>
      <div className="actions">
        <Link className="button primary" to="/forecast?view=schedule">
          比较转生日程 <Icon name="arrow-right" />
        </Link>
        <Link className="button" to="/forecast?view=rounds">
          推演多轮收益
        </Link>
      </div>
    </Card>
  )
}

function Earlier({ candidate, zone }: { candidate: Candidate; zone: string }) {
  const first = candidate.steps[0]
  const { minimum, required, ageMs, reference, catchUp } = candidate
  return (
    <article className="plan-caption">
      <h3>
        {first.activeMs ? '再等 ' + duration(first.activeMs) + ' 转生' : '按实测等级转生'}
      </h3>
      <p className="small muted">
        {moment(first.at, zone)} · {grouped(first.level!)} 级
      </p>
      {minimum && required ? (
        <p>
          下一轮须{ageMs ? '在 ' + duration(ageMs) + ' 内' : ''}达到{' '}
          <strong>{grouped(minimum)} 级</strong>，至少结算 {formatPower(required)}。
        </p>
      ) : (
        <p>{required === '0' ? '预计这次就可购齐。' : '还需核对下一轮结算条件。'}</p>
      )}
      {reference ? (
        <p>同轮龄参考等级 {grouped(reference)} 级。</p>
      ) : (
        minimum && <p className="muted small">缺少同条件的后续实测，暂时无法判断能否追平。</p>
      )}
      <Condition label="首轮购买结果">
        <Steps candidate={candidate} zone={zone} />
      </Condition>
      {catchUp && (
        <Condition label="末轮购买结果">
          <div className="plan-caption">
            <p>若末轮恰在 {moment(catchUp.at, zone)} 达到门槛</p>
            <Steps
              candidate={{ ...candidate, steps: [catchUp], offsets: [], required: undefined }}
              zone={zone}
            />
          </div>
        </Condition>
      )}
    </article>
  )
}
export function EarlyComparison({ result, zone }: { result: BudgetPlan; zone: string }) {
  if (!result.early.length) return null
  return (
    <Card title="提前转生的追平条件" icon="arrow-repeat">
      {result.early.map((candidate) => (
        <Earlier key={candidate.steps[0].at} candidate={candidate} zone={zone} />
      ))}
    </Card>
  )
}
