import type { ReactNode } from 'react'
import { growthProjection } from '../../domain/roundTrend'
import type { Timeline } from '../../domain/model'
import { rounds } from '../../domain/planning/rounds'
import { formatPower, grouped } from '../../domain/power'
import { archive, canCompareHit, footprints, recentGrowth } from '../../domain/reports'
import { formatLocal, HOUR, ZONE } from '../../domain/time'
import { simpleExample, quote, workbookBudget } from '../../domain/workbook'
import { authorTimeline } from './example'

function moment(at: number) {
  return formatLocal(at, ZONE, 'minute').slice(5).replace('T', ' ')
}
function power(value: bigint | undefined) {
  return value === undefined ? '暂无估算' : formatPower(value)
}
function Reading({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="tutorial-reading">
      <span className="muted">{label}</span>
      <span>{children}</span>
    </div>
  )
}
function Hours({ line }: { line: Timeline }) {
  const hits = footprints(line, 10_000_000n).filter(canCompareHit).slice(-3)
  const longest = Math.max(...hits.map((hit) => hit.elapsed))
  const summary = archive(line, ZONE)
  return (
    <>
      <p className="small">作者记录示例 · 拟合到 1,000 万级</p>
      {hits.map((hit) => (
        <div key={hit.round} className="tutorial-bar">
          <span>第 {hit.round} 轮</span>
          <span aria-hidden="true">
            <span style={{ width: (hit.elapsed / longest) * 100 + '%' }} />
          </span>
          <strong>{Math.round((hit.elapsed / HOUR) * 10) / 10} 小时</strong>
        </div>
      ))}
      <details>
        <summary>查看 {line.rounds.length} 轮实测</summary>
        <div className="scroll">
          <table>
            <caption>2026 年 · 北京时间 · 共 {line.points.length} 笔</caption>
            <thead>
              <tr>
                <th scope="col">轮次</th>
                <th scope="col">起点</th>
                <th scope="col">最高等级</th>
              </tr>
            </thead>
            <tbody>
              {summary?.rounds.map(({ number, peak }, index) => {
                const start = line.rounds[index].start
                return (
                  <tr key={number}>
                    <th scope="row">{number}</th>
                    <td>{start === undefined ? '未记录' : moment(start)}</td>
                    <td>{peak === undefined ? '未记录' : grouped(peak)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </details>
    </>
  )
}

export async function buildTour() {
  const line = await authorTimeline()
  const { latest, current } = line
  const sheet = workbookBudget(simpleExample)
  const attack = quote('attack', simpleExample.current[1], simpleExample.targets[0])
  const change = recentGrowth(line, sheet.level)
  if (
    !latest ||
    current?.start === undefined ||
    !change?.before ||
    change.gain === undefined ||
    change.remaining === undefined
  )
    throw new Error('未找到完整的示例记录。')
  const projection = growthProjection(line)
  const eta = projection.predict({ kind: 'level', level: sheet.level.toString() })
  const minutes = (latest.at - change.before.at) / 60_000
  const tomorrow = projection.predict({ kind: 'hours', hours: 24 })
  // An illustrative fixed schedule. Each cycle allows 15 minutes for rebirth.
  const week = rounds(line, {
    schedule: 'fixed',
    growth: 'current_rate',
    hours: 7 * 24,
    firstHours: 12,
    roundHours: 23.75,
    overheadHours: 0.25,
  })
  return [
    {
      chapter: '计算器',
      title: '用战斗截图记下这次收益',
      body: '在计算器手填等级，或选择战斗截图。时间自动填入，也可以修改。核对玩家和等级后再保存。',
      example: (
        <>
          <strong>识别战斗截图</strong>
          <Reading label="观测时间">{moment(change.before.at)}（北京）</Reading>
          <Reading label="观测等级">{grouped(change.before.level)} 级</Reading>
          <strong>保存本次记录</strong>
        </>
      ),
    },
    {
      chapter: '计算器',
      title: '再记一笔，看看还差多少级',
      body: '挂机回来点「记当前等级」，保留之前那笔。只有上次填错时才用「修正上次」。',
      example: (
        <>
          <p>
            {moment(latest.at)} · {grouped(latest.level)} 级
          </p>
          <strong>
            {Math.floor(minutes / 60)} 小时 {minutes % 60} 分钟升了 {grouped(change.gain)} 级
          </strong>
          <p>
            离示例目标 {grouped(sheet.level)} 级还差 {grouped(change.remaining)} 级
          </p>
        </>
      ),
    },
    {
      chapter: '计算器',
      title: '看看这次加点要花多少神力',
      body: '用「识别属性截图」填原值，再设定目标。经验目标默认跟随暴击伤害，也可以单独修改。',
      example: (
        <>
          <strong>收益表试算 · 攻击力</strong>
          <p>
            {grouped(simpleExample.current[1])} → {grouped(simpleExample.targets[0])}，涨幅{' '}
            {attack.percent}%
          </p>
          <p>单项预计消耗 {power(attack.cost)}</p>
          <p>五项预算对应 {grouped(sheet.level)} 级</p>
        </>
      ),
    },
    {
      chapter: '等级记录',
      title: '转生时记一条 1 级',
      body: '每次记下 1 级都会开启新一轮。同一分钟内先记转生前的等级，再记 1 级。补记实际到账时，选中对应的 1 级实测。',
      example: (
        <>
          <strong>第 {current.number} 轮起点</strong>
          <Reading label="转生时间">{moment(current.start)}（北京）</Reading>
          <Reading label="等级">{current.points[0].level} 级</Reading>
        </>
      ),
    },
    {
      chapter: '成长足迹',
      title: '坚持记录后，我变快了吗？',
      body: '在「概览 → 成长回顾」选一个里程碑，比较各轮从 1 级到达标的用时。没有刚好记到目标时，按前后两笔的神力变化拟合。',
      example: <Hours line={line} />,
    },
    {
      chapter: '成长预测',
      title: '离目标等级还有多久？',
      body: '在「预测 → 本轮预测」跟随计算器目标或手填等级。保存 24 小时预测后，在目标时刻再记一笔，核对差距。',
      example: (
        <>
          <Reading label="目标">{grouped(sheet.level)} 级</Reading>
          <Reading label="预计到达时间">
            {eta.at === undefined ? '暂无估算' : moment(eta.at) + '（北京）'}
          </Reading>
          <strong>
            实测后 24 小时 ·{' '}
            {tomorrow.level ? '预计 ' + grouped(tomorrow.level) + ' 级' : '暂无估算'}
          </strong>
        </>
      ),
    },
    {
      chapter: '成长预测',
      title: '五维目标还差多少？',
      body: '在「五维达标」核对五项原值、目标和余额，也可以只选三维。示例按等级立方估算新增神力，实际到账和费用请在游戏内确认。',
      example: (
        <>
          <Reading label="五项预算">{power(sheet.cost)}</Reading>
          <p>未计余额 · 理论神力还差 {power(sheet.cost - latest.power)}</p>
          <strong>最低结算等级 {grouped(sheet.level)} 级</strong>
        </>
      ),
    },
    {
      chapter: '成长预测',
      title: '怎样安排下一次转生？',
      body: '在「日程规划」填方便操作的时段和每次要花的时间，再比较方案。这里假设每天晚上转生一次。',
      example: (
        <>
          <Reading label="搜索期限">7 天</Reading>
          <Reading label="可操作时段">20:00–23:00</Reading>
          <Reading label="每次停顿">15 分钟</Reading>
          <Reading label="示例首转">
            <strong>{moment(week.rows[0].at)}（北京）</strong>
          </Reading>
        </>
      ),
    },
    {
      chapter: '成长预测',
      title: '继续挂机，还是分几轮转生？',
      body: '在「多轮推演」比较相同天数。示例沿用本轮增速，合计含最后未转生的理论神力。请按自己的时间调整。',
      example: (
        <>
          <p>
            7 天 · 每天 {moment(week.rows[0].at).slice(-5)} 转生，共 {week.resets} 次
          </p>
          <Reading label="按日程合计">
            <strong>{power(week.total)}</strong>
          </Reading>
          <Reading label="继续挂机">{power(week.retained)}</Reading>
        </>
      ),
    },
    {
      chapter: '本地存档',
      title: '离线记，换设备也能接着用',
      body: '在设置确认离线就绪。换设备前先导出当前档，选新设备上的空档载入，核对预览再恢复。保留原文件直到核对完成。',
      example: (
        <>
          <strong>导出 JSON 备份</strong>
          <p>保存本档的记录、草稿和设置</p>
          <strong>载入存档</strong>
          <p>选择备份文件，核对档位与条数</p>
        </>
      ),
    },
  ]
}
