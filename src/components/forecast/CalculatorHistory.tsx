import { Link, useSearchParams } from 'react-router'
import { useMemo, useState } from 'react'
import { useHistorySnapshot } from '../../app/useHistorySnapshot'
import {
  currentKeys,
  type WorkspaceData,
  type WorkspaceKey,
} from '../../storage/workspace'
import {
  attributeNames,
  type WorkbookScenario,
} from '../../domain/workbookScenario'
import { segmentCycles } from '../../domain/cycles'
import {
  measurementMismatch,
  workbookZone,
} from '../../domain/calculatorMeasurement'
import { parseInstant } from '../../domain/historyTime'
import { nextCycleForecast } from '../../forecast/nextCycle'
import { formatGamePower } from '../../format/scenarioPower'
import { saveCalculatorObservation } from '../../storage/calculator'

export function CalculatorHistory({
  input,
  values,
}: {
  input: WorkbookScenario
  values: WorkspaceData
}) {
  const { snapshot, asOf, error, retry } = useHistorySnapshot()
  const [query, setQuery] = useSearchParams()
  const requestedId = query.get('review')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [problem, setProblem] = useState('')
  const [confirmed, setConfirmed] = useState('')
  const fields: [WorkspaceKey, string, string][] = [
    ['level', '观测等级', input.level],
    ['rebirthAt', '转生时间（北京时间）', input.rebirthAt],
    ['observedAt', '观测时间（北京时间）', input.observedAt],
    ['experiencePerMinute', '每分钟经验收益', input.experiencePerMinute],
    ['experienceUnit', '经验单位', input.experienceUnit],
    ...currentKeys.map((key, i): [WorkspaceKey, string, string] => [
      key,
      attributeNames[i] + '原值',
      input.current[i],
    ]),
  ]
  const missing = fields.filter(([key]) => values[key] === undefined)
  const identity = JSON.stringify([
    fields,
    missing.map(([key]) => key),
    snapshot?.revision,
  ])
  const [checkedExamples, setCheckedExamples] = useState('')
  const needsReview = missing.length > 0 && checkedExamples !== identity
  const attributes = input.current
  const forecast = useMemo(
    () => snapshot && nextCycleForecast(snapshot, attributes, asOf),
    [asOf, attributes, snapshot],
  )
  const correction = useMemo(() => {
    if (!snapshot) return
    let at: number
    try {
      at = parseInstant(input.observedAt, workbookZone).timestamp
    } catch {
      return
    }
    const row = snapshot.observations.find(
      (o) => o.time.timestamp === at && o.level === input.level && o.calculator,
    )
    if (!row?.calculator) return
    const round = segmentCycles(
      snapshot.observations,
      snapshot.events,
    ).cycles.find((c) => c.observations.some((o) => o.id === row.id))
    const reason = measurementMismatch(row, round?.startTime)
    if (reason) return { row, reason }
  }, [snapshot, input.level, input.observedAt])
  const changedTarget =
    !!requestedId &&
    !!snapshot &&
    (correction?.row.id !== requestedId ||
      query.get('revision') !== String(snapshot.revision))
  async function save() {
    if (!snapshot || changedTarget) return
    setBusy(true)
    setNotice('')
    setProblem('')
    try {
      const added = await saveCalculatorObservation(
        input,
        Date.now(),
        undefined,
        { revision: snapshot.revision, recordId: correction?.row.id },
      )
      setNotice(
        added
          ? '实测等级与转生时间已保存，可在记录页查看。'
          : '这次实测已经保存。',
      )
      setConfirmed('')
      if (requestedId) setQuery({}, { replace: true })
    } catch (err) {
      setProblem(err instanceof Error ? err.message : '保存失败，请重试。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="history-panel mt-4" aria-labelledby="cycle-estimate">
      <h2 id="cycle-estimate">下一轮成长预测</h2>
      {changedTarget && (
        <p role="alert">
          原实测或核对输入已改变，请从记录页重新选择。{' '}
          <Link to="/records#history-list">查看历史列表</Link>
        </p>
      )}
      {correction && !changedTarget && (
        <p>
          将修订原实测 · {correction.reason}。原快照：
          {correction.row.calculator!.level} 级，
          {correction.row.calculator!.observedAt}，转生{' '}
          {correction.row.calculator!.rebirthAt}。原值{' '}
          {correction.row.calculator!.current.join(' / ')}，经验{' '}
          {correction.row.calculator!.experiencePerMinute}{' '}
          {correction.row.calculator!.experienceUnit}/分钟。
        </p>
      )}
      <h3>即将写入历史的实测</h3>
      <dl className="scenario-results">
        {fields.map(([key, label, value]) => (
          <div className="contents" key={key}>
            <dt>{label}</dt>
            <dd>
              {value || '未填写'}
              {values[key] === undefined && '（示例值）'}
            </dd>
          </div>
        ))}
      </dl>
      {missing.length > 0 && (
        <label className="check">
          <input
            type="checkbox"
            checked={checkedExamples === identity}
            disabled={busy}
            onChange={(e) => {
              setCheckedExamples(e.target.checked ? identity : '')
              setConfirmed('')
            }}
          />
          我已逐项核对，以上 {missing.length} 个示例值与我的实际记录相同
        </label>
      )}
      <label className="check">
        <input
          type="checkbox"
          disabled={changedTarget || needsReview || busy || !snapshot || error}
          checked={confirmed === identity}
          onChange={(e) => {
            setConfirmed(e.target.checked ? identity : '')
            setNotice('')
            setProblem('')
          }}
        />
        将本次实测保存用于等级和神力预测
      </label>
      <p className="text-sm">保存后，转生时间会成为该轮的起点。</p>
      <button
        type="button"
        disabled={
          changedTarget ||
          busy ||
          needsReview ||
          !snapshot ||
          error ||
          confirmed !== identity
        }
        onClick={() => void save()}
      >
        保存本次实测
      </button>
      {notice && <p role="status">{notice}</p>}
      {problem && <p role="alert">{problem}</p>}
      <p className="mt-4 text-sm">
        按上方五项属性原值和已记录的环境比较。每个时段需要至少两轮覆盖，每轮至少两条转生后的计算器实测。按转生后相同时长，在相邻记录间估算神力，取各轮中位数换算等级。
      </p>
      {error ? (
        <p role="alert">
          历史读取失败。<button onClick={retry}>重新读取</button>
        </p>
      ) : !forecast ? (
        <p>正在读取历史…</p>
      ) : (
        <table className="mt-3 w-full text-left text-sm">
          <thead>
            <tr>
              <th>转生后</th>
              <th>预计等级</th>
              <th>理论神力</th>
              <th>参考轮数</th>
            </tr>
          </thead>
          <tbody>
            {forecast.map((row) => (
              <tr key={row.label}>
                <th>{row.label}</th>
                <td>{row.level?.toLocaleString('zh-CN') ?? '样本不足'}</td>
                <td>
                  {row.power === undefined ? '—' : formatGamePower(row.power)}
                </td>
                <td>{row.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
