import { PlanAssumptions, PlanGoalFields } from './PlanFields'
import { useMemo } from 'react'
import { Link } from 'react-router'
import { useHistorySnapshot } from '../../app/useHistorySnapshot'
import { useWorkspace } from '../../app/useWorkspace'
import {
  atGoals,
  cubePayout,
  payoutLevel,
  combatFields,
  max,
  points,
  type Spending,
} from '../../domain/attributeBudget'
import { panelFields, type AttributePanel } from '../../domain/history'
import { attributeNames } from '../../domain/workbookScenario'
import { compareAttributePlans } from '../../forecast/attributePlan'
import {
  planFunding,
  planTargets,
  planningScenario,
} from '../../forecast/planInputs'
import { planningFacts } from '../../forecast/planningFacts'
import { liveRoundRate } from '../../forecast/liveForecast'
import { projectForecast } from '../../forecast/predict'
import { formatGamePower } from '../../format/scenarioPower'
import { etaText, observationTime } from './fields'

const labels = Object.fromEntries(
  panelFields.map((k, i) => [k, attributeNames[i]]),
)
function money(value: bigint) {
  return (
    formatGamePower(value) +
    (value < 1000000n ? ' 原始神力' : '（' + value + ' 原始神力）')
  )
}
function showPanel(panel: AttributePanel) {
  return combatFields
    .map((k) => labels[k] + ' ' + (panel[k] ?? '未知'))
    .join('、')
}
function Purchase({
  value,
}: {
  value: { panel: AttributePanel; spent: bigint; balance: bigint }
}) {
  return (
    <p>
      推演购买后 · {showPanel(value.panel)}。花费 {money(value.spent)}，余{' '}
      {money(value.balance)}。经验 {value.panel.exp ?? '未知'}，其他{' '}
      {value.panel.other ?? '未知'}。
    </p>
  )
}
export function AttributePlanner() {
  const { values } = useWorkspace()
  const { snapshot, asOf, error, retry } = useHistorySnapshot()
  const recorded = useMemo(
    () => snapshot && planningFacts(snapshot, asOf),
    [snapshot, asOf],
  )
  const scenario = recorded && planningScenario(recorded, values)
  const facts = scenario?.facts
  const rate = useMemo(
    () => recorded && liveRoundRate(recorded.timeline),
    [recorded],
  )
  const daily = useMemo(
    () => rate && projectForecast(rate, { kind: 'hours', hours: 24 }),
    [rate],
  )
  const priority = values['plan.policy'] === 'priority'
  const payout = values['plan.payout'] === 'unknown' ? 'unknown' : 'cube'
  const zone = snapshot?.settings.timeZone ?? 'Asia/Shanghai'
  if (error)
    return (
      <p role="alert">
        本档记录读取失败。<button onClick={retry}>重新读取</button>
      </p>
    )
  if (!scenario || !facts || !rate || !daily || !snapshot)
    return <p role="status">正在读取本档的实测…</p>
  const { goals, error: goalError } = planTargets(values, facts.panel)
  let spending: Spending = {},
    inputError = goalError ?? ''
  try {
    if (priority && !(goals && atGoals(facts.panel, goals))) {
      const exp = values['plan.exp']?.trim(),
        other = values['plan.other']?.trim()
      if (!exp && !other)
        throw new Error('请填写想先加到的经验或其他额外项目标。')
      spending = {
        exp: exp ? points(exp, true) : undefined,
        other: other ? points(other) : undefined,
      }
    }
  } catch (e) {
    inputError = e instanceof Error ? e.message : '请核对目标。'
  }
  const plan =
    goals && !inputError
      ? compareAttributePlans(facts, rate, goals, spending, 'workbook', payout)
      : undefined
  const partial =
    plan?.kind === 'missing' && !inputError
      ? planFunding(values, facts.panel, facts.balance)
      : undefined
  const partialLevel =
    partial && partial.needed > 0n && payout === 'cube'
      ? payoutLevel(partial.needed, cubePayout)
      : undefined
  const partialEta =
    partialLevel && rate.anchorUsable
      ? projectForecast(rate, { kind: 'level', level: String(partialLevel) })
      : undefined
  const missing = panelFields.filter(
    (k) =>
      facts.panel[k] === undefined &&
      (combatFields.some((c) => c === k) ||
        (k === 'exp' && spending.exp !== undefined) ||
        (k === 'other' && spending.other !== undefined)),
  )
  const fallback =
    !plan ||
    plan.kind === 'missing' ||
    plan.kind === 'balance' ||
    (plan.kind === 'wait' && plan.horizon === undefined)
  return (
    <section
      className="mist-cool-panel history-panel attribute-plan mt-5 text-slate-300"
      aria-labelledby="attribute-title"
    >
      <h2 id="attribute-title" className="text-xl font-semibold text-slate-100">
        三维都到目标要多久？
      </h2>
      {inputError && <p role="alert">{inputError}</p>}
      <div className="attribute-answer">
        {partial && (
          <>
            <h3>
              {partial.budget === 0n
                ? '所选属性已达标 · 0 小时'
                : partial.needed === 0n
                  ? '所选属性可直接购买 · 0 小时'
                  : '所选属性达标预算 · ' + money(partial.budget)}
            </h3>
            {partialLevel !== undefined && (
              <p>
                建议以 {String(partialLevel)} 级为本轮转生目标。
                {partialEta?.estimatedAt !== undefined &&
                  '预计 ' +
                    observationTime(partialEta.estimatedAt, zone) +
                    ' 可转生并购买。'}
              </p>
            )}
          </>
        )}
        {plan?.kind === 'reached' && <h3>按起点面板已达标 · 0 小时</h3>}
        {plan?.kind === 'direct' && (
          <>
            <h3>可直接购买 · 0 小时</h3>
            <Purchase value={plan.direct} />
          </>
        )}
        {plan?.kind === 'wait' && (
          <>
            <h3>继续本轮，转生一次</h3>
            <p>
              <strong>
                {plan.horizon !== undefined
                  ? '从最后实测起' + etaText(plan.horizon / 3600000)
                  : '达标用时待定'}
              </strong>
              {plan.eta?.estimatedAt !== undefined &&
                ' · 预计 ' +
                  observationTime(plan.eta.estimatedAt, zone) +
                  ' 可转生并购买'}
            </p>
            <p>
              直接购买还差 {money(plan.funding)}。
              {plan.level === undefined
                ? '无法估算所需转生等级。'
                : '最低结算等级 ' + plan.level + ' 级。'}
            </p>
          </>
        )}
        {plan?.kind === 'wait' &&
          !plan.eta?.unreachable &&
          plan.level !== undefined && (
            <p>
              {plan.horizon === 0
                ? '建议核对当前等级，按本次估算已可转生购齐。'
                : '建议先以 ' +
                  plan.level +
                  ' 级为本轮转生目标，继续记录等级可更新用时。'}
            </p>
          )}
        {!partial && plan?.kind !== 'reached' && missing.length > 0 && (
          <p>
            在计算器填写{missing.map((k) => labels[k]).join('、')}
            原值，可估算购买预算。
          </p>
        )}
        {Object.values(facts.panelIssues).map((note) => (
          <p key={note}>{note}</p>
        ))}
        {fallback && (
          <>
            <p>
              {daily.estimatedLevel
                ? '再挂机 24 小时预计 ' +
                  daily.estimatedLevel +
                  ' 级，理论神力 ' +
                  money(BigInt(daily.levelPowerRaw!)) +
                  '。'
                : '补记同轮、同环境的不同时刻等级后可估算增长。'}{' '}
              <Link to="/forecast">查看本轮预测</Link>
            </p>
          </>
        )}
      </div>
      {scenario.excludesBalance && <p>本次按新增神力估算，未计入现有余额。</p>}
      <PlanGoalFields panel={facts.panel} />
      <p>
        最后等级实测 ·{' '}
        {rate.lastObservedAt === undefined
          ? '本档尚未记录'
          : observationTime(rate.lastObservedAt, zone) +
            ' · ' +
            rate.lastObservedLevel +
            ' 级'}
      </p>
      <p>
        <Link to="/calculator">打开计算器</Link> ·{' '}
        <Link to="/records?add=level">补记等级</Link>
      </p>
      <p>
        规划起点面板 · {showPanel(facts.panel)}。
        {scenario.calculatorFields.length > 0 &&
          '其中' +
            scenario.calculatorFields.map((k) => labels[k]).join('、') +
            '取自计算器原值。'}
        {!scenario.excludesBalance &&
          '本档已记余额 ' + money(facts.balance) + '。'}
      </p>
      {goals && (
        <p>
          距目标 ·{' '}
          {combatFields
            .map(
              (k) =>
                labels[k] +
                ' ' +
                (facts.panel[k] === undefined
                  ? '待补'
                  : max(0n, goals[k] - BigInt(facts.panel[k]!)) + ' 点'),
            )
            .join('、')}
        </p>
      )}
      {plan && 'budget' in plan && plan.budget && (
        <p>目标购买预算 · {money(plan.budget.cost)}</p>
      )}
      {plan?.kind === 'wait' && (
        <>
          {plan.singlePayout !== undefined && plan.single && (
            <>
              <p>
                在 {String(plan.settlingAt)} 级转生，预计结算{' '}
                {money(plan.singlePayout)}。
              </p>
              <Purchase value={plan.single} />
            </>
          )}
          {plan.eta?.unreachable && (
            <p>当前增速下到不了这个等级。补记增长后的等级可重新估算。</p>
          )}
          {plan.horizon === undefined &&
            plan.level !== undefined &&
            !plan.eta?.unreachable && (
              <p>请补记本轮当前环境的等级与时间，以核对增速和起点。</p>
            )}
          <details>
            <summary>现在能买到多少</summary>
            <Purchase value={plan.direct} />
          </details>
          {plan.early.length > 0 && <h3>提前转生，末轮怎样追平</h3>}
          {plan.early.map((c) => (
            <article className="round-projection" key={c.wait}>
              <h4>
                {c.wait === 0
                  ? '在实测时刻转生'
                  : '先等' + etaText(c.wait / 3600000) + '再转生'}
              </h4>
              <p>
                首转 {c.firstLevel?.toString() ?? '待定'} 级，预计结算{' '}
                {c.firstRaw === undefined ? '暂无法估算' : money(c.firstRaw)}。
              </p>
              {c.purchase && <Purchase value={c.purchase} />}
              {c.reached ? (
                <p>首次购买即达标。</p>
              ) : (
                <p>
                  <strong>
                    下一轮须
                    {c.age === undefined
                      ? '（用时待补实测）'
                      : '在' + etaText(c.age / 3600000) + '内'}
                    {c.finalRaw === undefined
                      ? '取得足够结算'
                      : '结算至少 ' + money(c.finalRaw)}
                  </strong>
                  。
                  {c.finalLevel !== undefined
                    ? '最低 ' + c.finalLevel + ' 级。'
                    : c.finalRaw !== undefined
                      ? '该面板缺少覆盖门槛的结算曲线。'
                      : '缺少覆盖该次购买的成本或首转结算。'}
                </p>
              )}
              {c.medianLevel !== undefined && (
                <p>同轮龄参考等级 {String(c.medianLevel)} 级。</p>
              )}
              {c.catchUpPurchase && c.catchUpPayout !== undefined && (
                <details>
                  <summary>末轮购买结果</summary>
                  <p>
                    若末轮恰在 {String(c.finalLevel)} 级转生，预计结算{' '}
                    {money(c.catchUpPayout)}。
                  </p>
                  <Purchase value={c.catchUpPurchase} />
                </details>
              )}
            </article>
          ))}
        </>
      )}
      <p>
        <Link to="/forecast?view=rounds">比较多轮转生达标时间</Link>
      </p>
      <PlanAssumptions />
    </section>
  )
}
