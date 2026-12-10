import type { RoundComparison } from '../analysis/roundComparison'

function elapsed(ms: number) {
  const seconds = Math.floor(ms / 1000)
  const parts = [
    [Math.floor(seconds / 86400), '天'],
    [Math.floor(seconds / 3600) % 24, '小时'],
    [Math.floor(seconds / 60) % 60, '分'],
    [seconds % 60, '秒'],
  ] as const
  return (
    parts
      .filter(([value]) => value > 0)
      .map(([value, unit]) => value + ' ' + unit)
      .join(' ') || '0 分'
  )
}

export function RoundComparisonCard({ result }: { result: RoundComparison }) {
  const { current, currentSource, previous, age, difference, conditions } =
    result
  const estimated = previous?.source === '插值'
  const delta =
    difference === undefined
      ? undefined
      : difference === 0n
        ? estimated
          ? '估算持平'
          : '两轮持平'
        : (difference > 0n ? '比上轮高' : '比上轮低') +
          (estimated ? '约 ' : ' ') +
          (difference < 0n ? -difference : difference).toLocaleString('zh-CN') +
          ' 级'
  return (
    <section
      className="mist-panel mb-3"
      aria-labelledby="round-comparison-heading"
    >
      <h2 id="round-comparison-heading">与上轮同一时刻比</h2>
      {age !== undefined && (
        <p className="mt-1 text-sm">转生后 {elapsed(age)}</p>
      )}
      <p
        className={delta ? 'mt-2 text-2xl font-semibold tabular-nums' : 'mt-2'}
      >
        {delta ?? result.reason}
      </p>
      <dl className="mt-2 grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt>本轮{currentSource === '转生起点' && '（转生起点）'}</dt>
          <dd className="font-semibold tabular-nums">
            {BigInt(current.level).toLocaleString('zh-CN')} 级
          </dd>
        </div>
        <div>
          <dt>
            上轮
            {estimated
              ? '（估算）'
              : previous?.source === '转生起点' && '（转生起点）'}
          </dt>
          <dd className="font-semibold tabular-nums">
            {previous
              ? previous.level.toLocaleString('zh-CN') + ' 级'
              : '缺少同龄读数'}
          </dd>
        </div>
      </dl>
      {conditions.length > 0 && (
        <p className="mt-2 text-sm">{conditions.join(' · ')}</p>
      )}
    </section>
  )
}
