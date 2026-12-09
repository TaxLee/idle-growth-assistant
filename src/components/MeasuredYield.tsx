import { useWorkspace } from '../app/useWorkspace'
import { measuredYield } from '../domain/measuredYield'
import { formatGamePower } from '../format/scenarioPower'

export function MeasuredYield() {
  const { values, write } = useWorkspace()
  const level = values['measured.level'] ?? ''
  const target = values['measured.target'] ?? ''
  const previous = values['measured.previous'] ?? ''
  const minutes = values['measured.minutes'] ?? ''
  let result: ReturnType<typeof measuredYield> | undefined
  let problem = ''
  if (level) {
    try {
      result = measuredYield(level, target, previous, minutes)
    } catch (error) {
      problem = error instanceof Error ? error.message : '请核对输入。'
    }
  }
  return (
    <section className="overview-panel mt-4" aria-label="按实测等级计算">
      <h2>按实测等级计算</h2>
      <p>
        填入等级即可查看理论神力。要估算达标时间，请再填入目标和同一轮、同一环境的上次观测。
      </p>
      <div className="my-4 grid gap-3 sm:grid-cols-2">
        {(
          [
            ['measured.level', '本次实测等级', level],
            ['measured.target', '目标等级（可选）', target],
            ['measured.previous', '上次实测等级（可选）', previous],
            ['measured.minutes', '两次实测间隔（分钟）', minutes],
          ] as const
        ).map(([key, label, value]) => (
          <label key={key}>
            {label}
            <input
              className="block min-h-11 w-full rounded-md border px-2"
              inputMode="numeric"
              value={value}
              onChange={(event) => write({ [key]: event.target.value })}
            />
          </label>
        ))}
      </div>
      {problem && <p role="status">{problem}</p>}
      {result && (
        <dl className="scenario-results wrap-anywhere">
          <dt>本次理论神力</dt>
          <dd>{formatGamePower(result.current)}</dd>
          {result.gap !== undefined && (
            <>
              <dt>距目标还差的理论神力</dt>
              <dd>{result.gap ? formatGamePower(result.gap) : '已达到'}</dd>
            </>
          )}
          {result.gain !== undefined && (
            <>
              <dt>两次实测的神力增量</dt>
              <dd>{formatGamePower(result.gain)}</dd>
            </>
          )}
          {result.gap !== undefined &&
            result.gap > 0n &&
            result.gain !== undefined && (
              <>
                <dt>按本段增速还需</dt>
                <dd>
                  {result.etaMinutes === undefined
                    ? '本段没有增长，无法估时'
                    : result.etaMinutes.toLocaleString('zh-CN') + ' 分钟'}
                </dd>
              </>
            )}
        </dl>
      )}
    </section>
  )
}
