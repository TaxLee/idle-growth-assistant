import { useId, useMemo } from 'react'
import type { Fact, History } from '../../domain/model'
import { offsetChoices, ZONE } from '../../domain/time'
import { atTime, clockText, nowFields, readClock, type FormFields } from './form'
import { caption } from './list'

interface Props {
  data: History
  fields: FormFields
  now: number
  zone: string
  edit?: Fact
  event: boolean
  repair: boolean
  historical?: boolean
  change: (next: FormFields) => void
}

export function ClockFields({
  data,
  fields,
  now,
  zone,
  edit,
  event,
  repair,
  historical,
  change,
}: Props) {
  const clock = useId()
  const dayOnly = fields.dateOnly === '1'
  const automatic = fields.at === undefined
  const value = clockText(fields, now, zone)
  const at = fields.at
  const offset = fields.offset
  const displayedZone =
    dayOnly && edit?.time.precision === 'date' && edit.time.date === at
      ? edit.time.timeZone
      : zone
  const { peers, choices, same } = useMemo(() => {
    let choices: string[] = []
    if (!dayOnly && at !== undefined) {
      try {
        choices = offsetChoices(at, zone)
        const time = readClock({ at, offset: offset ?? '' }, now, zone)
        return {
          peers: atTime(data, time, edit?.id),
          choices,
          same: edit?.time.precision !== 'date' && edit?.time.timestamp === time.timestamp,
        }
      } catch {
        /* Invalid intermediate edits are explained on submission. */
      }
    }
    return { peers: [], choices, same: false }
  }, [at, offset, now, zone, edit, dayOnly, data])
  function manual(at: string, offset = '') {
    change({
      ...fields,
      at,
      offset,
      order: '',
      pendingDate: at ? '' : (fields.pendingDate ?? ''),
    })
  }
  function auto() {
    const fresh = { ...fields }
    delete fresh.at
    delete fresh.offset
    delete fresh.order
    delete fresh.pendingDate
    change(fresh)
  }
  function setDay(checked: boolean) {
    // A calendar day alone never gives us the event's clock time.
    const date = value.slice(0, 10) || fields.pendingDate || ''
    change({
      ...fields,
      dateOnly: checked ? '1' : '',
      at: checked ? date : '',
      pendingDate: checked ? '' : date,
      offset: '',
      order: '',
    })
  }
  return (
    <>
      <div className="records-time">
        <div className="between">
          <label htmlFor={clock}>{dayOnly ? '记录日期' : '记录时间'}</label>
          <span id={clock + '-zone'} className="small muted">
            {displayedZone === ZONE ? '北京时间' : displayedZone}
            {automatic ? ' · 保存时取当前时间' : ''}
            {fields.pendingDate && !dayOnly && !at && ' · 待补时间的日期 ' + fields.pendingDate}
          </span>
        </div>
        <input
          id={clock}
          aria-describedby={clock + '-zone'}
          type={dayOnly ? 'date' : 'datetime-local'}
          step={dayOnly ? undefined : 1}
          value={value}
          onChange={(e) => manual(e.target.value)}
        />
        {!dayOnly && !repair && !historical && !automatic && (
          <button
            type="button"
            className="small"
            onClick={
              edit
                ? () => {
                    const current = nowFields(Date.now(), zone)
                    manual(current.at, current.offset)
                  }
                : auto
            }
          >
            {edit ? '当前时间' : '恢复自动时间'}
          </button>
        )}
        {event && (
          <label className="row records-day">
            <input
              type="checkbox"
              checked={dayOnly}
              onChange={(e) => setDay(e.target.checked)}
            />
            只确定日期
          </label>
        )}
      </div>
      {choices.length > 1 && (
        <label>
          UTC 偏移
          <select value={fields.offset ?? ''} onChange={(e) => manual(value, e.target.value)}>
            <option value="">当地时间重复，请选择</option>
            {choices.map((o) => (
              <option key={o} value={o}>
                UTC{o}
              </option>
            ))}
          </select>
        </label>
      )}
      {peers.length > 0 && (
        <label>
          同一时刻的记录顺序
          <select
            value={fields.order || (same ? 'keep' : 'last')}
            onChange={(e) => change({ ...fields, order: e.target.value })}
          >
            {fields.order?.startsWith('before:') &&
              !peers.some((row) => 'before:' + row.id === fields.order) && (
                <option value={fields.order} disabled>
                  原位置已失效，请重新选择
                </option>
              )}
            {same && <option value="keep">保持原顺序</option>}
            {peers.map((row, i) => (
              <option key={row.id} value={'before:' + row.id}>
                在第 {i + 1} 条「{caption(row)}」之前
              </option>
            ))}
            <option value="last">排在最后</option>
          </select>
        </label>
      )}
    </>
  )
}
