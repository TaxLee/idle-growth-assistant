import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useApp, useFields } from '../../app/context'
import { sameRevision, useRecordSave } from './useRecordSave'
import type { Fact, Interval, Snapshot } from '../../domain/model'
import { grouped, parseLevel } from '../../domain/power'
import { units } from '../../domain/workbook'
import { Card, Icon } from '../../ui/shared'
import { Capture, type CaptureResult } from '../capture'
import { BattleFields, RealmField } from './BattleFields'
import { ClockFields } from './ClockFields'
import { PanelFields } from './PanelFields'
import { hasPanel } from './measurements'
import { Review } from './Review'
import {
  clockFields,
  editFields,
  repairFields,
  restoredFields,
  type FormFields,
  type FormKind,
} from './form'
import { recordLink } from './links'
import { caption, shownTime } from './list'

const names = {
  observation: '记录等级',
  realm_change: '秘境变化',
  talent_change: '异能变化',
  version_change: '版本变化',
}
function levelHint(raw?: string) {
  if (!raw) return
  try {
    return parseLevel(raw)
  } catch {
    return
  }
}
interface Props {
  kind: FormKind
  edit?: Fact
  gap?: Interval
  initial: Snapshot
  onReset: () => void
  onExit: () => void
  onSaved: (id: string, observation: boolean) => void
}

function draftKey(kind: FormKind, query: URLSearchParams, edit?: Fact, gap?: Interval) {
  if (edit) return 'record-edit:' + edit.id
  if (gap) return 'record-repair:' + gap.to.id
  if (kind !== 'observation') return 'record-' + kind
  if (query.get('add') === 'rebirth' || query.get('level') === '1') return 'record-rebirth'
  if (query.get('add') === 'history') return 'record-history'
  const from = query.get('from')
  if (
    from === 'forecast' &&
    ['schedule', 'attributes', 'rounds'].includes(query.get('view') ?? '')
  )
    return 'record-panel'
  if (from && ['forecast', 'overview', 'calculator'].includes(from))
    return 'record-quick:' + from
  return 'record'
}

export function Editor({
  initial,
  kind,
  edit,
  gap: requestedGap,
  onExit,
  onSaved,
  onReset,
}: Props) {
  const { slot, snapshot, line, asOf, busy } = useApp()
  const [query] = useSearchParams()
  const observation = kind === 'observation'
  const persistentKey = draftKey(kind, query, edit, requestedGap)
  const rebirth = persistentKey === 'record-rebirth'
  const planning = persistentKey === 'record-panel'
  const historical = persistentKey === 'record-history'
  const draft = useFields(persistentKey)
  const [resumedQuick] = useState(
    () => persistentKey.startsWith('record-quick:') && Object.keys(draft.fields).length > 0,
  )
  const resetId = persistentKey === 'record' ? draft.fields.reset : undefined
  const [initialGaps] = useState(() => line.mistakes)
  const gap =
    requestedGap ?? (resetId ? initialGaps.find((item) => item.to.id === resetId) : undefined)
  const expiredReset = !!resetId && !gap
  const position = draft.fields.position
  const legacyPosition =
    persistentKey === 'record' &&
    draft.fields.kind === 'level' &&
    ((position && !['last', 'keep'].includes(position)) ||
      draft.fields.order?.startsWith('before:'))
  const bound = !!(edit || gap || legacyPosition)
  const expected = bound ? initial : snapshot
  const { data } = expected
  const zone = data.settings.timeZone
  const fields: FormFields = {
    ...(edit
      ? editFields(edit, zone)
      : gap
        ? repairFields(gap, zone)
        : rebirth
          ? { level: '1' }
          : historical
            ? { at: '' }
            : {}),
    ...restoredFields(draft.fields, zone, gap),
  }
  // A restored legacy edit is evidence for the player to inspect, never a new row.
  const oldEdit = !!fields.existing && !['0', 'false'].includes(fields.existing)
  const needsReview =
    fields.recordRevision?.startsWith('review:') ||
    (bound &&
      fields.recordRevision === undefined &&
      fields.revision !== undefined &&
      fields.revision !== String(initial.data.historyRevision))
  const outOfDate =
    bound &&
    (!sameRevision(initial, snapshot) ||
      needsReview ||
      (fields.recordRevision !== undefined &&
        fields.recordRevision !== String(initial.revision)))
  const zoneChanged = !!fields.zone && fields.zone !== zone && !!fields.at
  const canReview =
    outOfDate &&
    sameRevision(initial, snapshot) &&
    needsReview &&
    !oldEdit &&
    !expiredReset &&
    !zoneChanged
  const [capture, setCapture] = useState(
    () => query.get('capture') === '1' && observation && !gap && !edit,
  )
  const [cache] = useState({})
  const [battleOpen, setBattleOpen] = useState(
    () => query.get('battle') === '1' || !!fields.capture,
  )
  const input = useRef<HTMLInputElement>(null)
  const error = useRef<HTMLParagraphElement>(null)
  const level = levelHint(fields.level)
  const disabled = busy || draft.conflict || oldEdit || expiredReset || outOfDate || zoneChanged
  const { submit, review, clear, pending, failure } = useRecordSave({
    fields,
    kind,
    edit,
    gap,
    expected,
    key: persistentKey,
    draft: draft.fields,
    disabled: disabled || capture,
    onSaved(id, isObservation) {
      setCapture(false)
      setBattleOpen(false)
      onSaved(id, isObservation)
    },
  })
  const locked = disabled || pending
  const staleReview = review && !sameRevision(review.expected, snapshot)
  const submitLabel = edit ? '保存修改' : observation ? '保存等级' : '保存事件'
  const focusEntry = !!(edit || gap || query.get('from') || query.get('add'))
  useEffect(() => {
    if (focusEntry && !capture) input.current?.focus({ preventScroll: true })
  }, [focusEntry, capture])
  useEffect(() => {
    if (failure) error.current?.focus()
  }, [failure])

  function change(values: FormFields) {
    clear()
    const next = { ...values, zone }
    if (bound) Object.assign(next, { recordRevision: String(initial.revision) })
    draft.replace(next)
  }
  function reset() {
    draft.replace({})
    clear()
    setCapture(false)
    onReset()
  }
  function field(name: string, value: string) {
    change({ ...fields, [name]: value })
  }

  function accept(result: CaptureResult) {
    change({
      ...fields,
      ...result.battle,
      ...(result.time ? { ...clockFields(result.time, zone), order: '' } : {}),
      ...(result.level !== undefined ? { level: result.level } : {}),
      ...(result.reading
        ? {
            exp: result.reading.experiencePerMinute ?? '',
            unit: result.reading.experienceUnit ?? '',
          }
        : {}),
      capture: result.text,
    })
    setCapture(false)
    setBattleOpen(true)
  }

  const cancel = () => {
    if (edit || gap) draft.replace({})
    onExit()
  }
  const button = (
    <button type="submit" className="primary" disabled={locked || capture}>
      <Icon name="check2" />
      {pending ? '正在保存…' : submitLabel}
    </button>
  )
  const canCapture = observation && !gap && !edit
  const isLevelOne = level === 1n
  const proof = edit && 'level' in edit && edit.calculator
  const header = edit
    ? '编辑' + (observation ? '等级' : names[kind])
    : gap
      ? '补记转生'
      : historical
        ? '补录历史等级'
        : names[kind]
  return (
    <Card
      id="entry"
      title={header}
      className="records-editor"
      icon={edit ? 'pencil' : 'pencil-square'}
      actions={
        canCapture && !capture ? (
          <button
            type="button"
            className="small"
            disabled={locked}
            onClick={() => {
              setCapture(true)
              clear()
            }}
          >
            <Icon name="camera" />
            截图录入
          </button>
        ) : null
      }
    >
      {edit && (
        <p className="muted small">
          原记录 · {shownTime(edit, zone)} · {caption(edit)}
        </p>
      )}
      {resumedQuick && !zoneChanged && !draft.conflict && (
        <div className="hint small">
          <p>已载入上次快记的草稿，请核对时间和玩家信息。</p>
          <button type="button" className="small" disabled={locked || capture} onClick={reset}>
            清空这份草稿
          </button>
        </div>
      )}
      {gap && (
        <p className="hint">
          请核对转生时刻。上一笔 {grouped(gap.from.level)} 级，下一笔 {grouped(gap.to.level)}{' '}
          级。
        </p>
      )}
      {draft.conflict && (
        <div className="error stack" role="alert">
          <p>草稿已在其他页面更改。请核对本页保留的输入。</p>
          <button
            type="button"
            onClick={() => {
              clear()
              draft.reload()
            }}
          >
            载入最新草稿
          </button>
        </div>
      )}
      {!draft.conflict && (outOfDate || oldEdit || expiredReset || zoneChanged) && (
        <div role="alert" className="error stack">
          <p>
            {oldEdit
              ? '旧档的编辑草稿仅供核对，请从历史列表重新选择原记录。'
              : expiredReset
                ? '旧档的转生补记位置已失效，请重新核对下降记录。'
                : zoneChanged
                  ? '档位时区已更改，请核对原时区和输入。'
                  : canReview
                    ? '这份草稿来自备份。请核对当前记录和草稿，确认后再继续编辑。'
                    : '本档记录已更新，原输入已保留。'}
          </p>
          {canReview && (
            <button type="button" disabled={busy || pending} onClick={() => change(fields)}>
              已核对，沿用本页输入
            </button>
          )}
          <button type="button" onClick={reset}>
            放弃本页输入，重新载入
          </button>
        </div>
      )}
      {capture &&
        !draft.conflict &&
        !outOfDate &&
        !oldEdit &&
        !expiredReset &&
        !zoneChanged && (
          <Capture
            kind="battle"
            cache={cache}
            zone={zone}
            adjacent={data.observations}
            current={{
              level: fields.level,
              battle: fields,
              reading: {
                experiencePerMinute: fields.exp,
                experienceUnit: units.find((unit) => unit === fields.unit),
              },
              observedAt: fields.at ?? '',
              offset: fields.offset,
            }}
            onAccept={accept}
            onCancel={() => setCapture(false)}
          />
        )}
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <fieldset className="records-fields stack" disabled={locked}>
          {observation && (
            <div className="records-primary">
              <label>
                <span className="sr-only">等级</span>
                <input
                  inputMode="numeric"
                  autoComplete="off"
                  enterKeyHint="done"
                  placeholder="输入当前等级"
                  ref={input}
                  value={fields.level ?? ''}
                  readOnly={!!gap}
                  onChange={(e) => field('level', e.target.value)}
                />
              </label>
              {button}
              {level !== undefined && (
                <span className="records-readback small">{grouped(level)} 级</span>
              )}
            </div>
          )}
          {kind === 'realm_change' && (
            <div className="grid">
              <RealmField value={fields.realm ?? ''} onChange={(v) => field('realm', v)} />
            </div>
          )}
          {kind === 'talent_change' && (
            <div className="grid">
              <label>
                异能阶级
                <input
                  value={fields.talent ?? ''}
                  ref={input}
                  onChange={(e) => field('talent', e.target.value)}
                />
              </label>
              <label>
                经验加成显示值（选填）
                <input
                  value={fields.bonus ?? ''}
                  onChange={(e) => field('bonus', e.target.value)}
                />
              </label>
            </div>
          )}
          {kind === 'version_change' && (
            <label>
              游戏版本
              <input
                ref={input}
                value={fields.version ?? ''}
                onChange={(e) => field('version', e.target.value)}
              />
            </label>
          )}
          <ClockFields
            data={data}
            fields={fields}
            edit={edit}
            now={asOf}
            zone={zone}
            event={!observation}
            repair={!!gap}
            historical={historical}
            change={change}
          />
          {isLevelOne && edit && (
            <label>
              转生前等级（选填）
              <input
                inputMode="numeric"
                value={fields.final ?? ''}
                onChange={(e) => field('final', e.target.value)}
              />
            </label>
          )}
          {observation && !gap && (
            <details
              open={battleOpen}
              onToggle={(e) => setBattleOpen(e.currentTarget.open)}
              className="records-extra"
            >
              <summary>战斗信息与秘境（选填）</summary>
              <div className="stack">
                <BattleFields battle={fields} onChange={field} />
                {!proof && (fields.exp !== undefined || fields.capture) && (
                  <div className="grid">
                    <label>
                      每分钟经验
                      <input
                        inputMode="decimal"
                        value={fields.exp ?? ''}
                        onChange={(e) => field('exp', e.target.value)}
                      />
                    </label>
                    <label>
                      经验单位
                      <select
                        value={fields.unit ?? ''}
                        onChange={(e) => field('unit', e.target.value)}
                      >
                        <option value="">请选择</option>
                        {units.map((unit) => (
                          <option key={unit}>{unit}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
              </div>
            </details>
          )}
          {observation && !gap && (planning || hasPanel(fields)) && (
            <PanelFields
              values={fields}
              set={field}
              expanded={planning}
              edit={edit && 'level' in edit ? edit : undefined}
            />
          )}
          <label>
            <span className="sr-only">备注（选填）</span>
            <textarea
              placeholder="备注（选填）"
              rows={1}
              value={fields.note ?? ''}
              onChange={(e) => field('note', e.target.value)}
            />
          </label>
          {!observation && button}
        </fieldset>
      </form>
      {failure && (
        <p ref={error} tabIndex={-1} role="alert" className="error">
          {failure}
        </p>
      )}
      {staleReview && !outOfDate && (
        <p role="alert" className="error">
          本档记录已更新，请重新核对后保存。
        </p>
      )}
      {review && !staleReview && !draft.conflict && (
        <Review
          step={review}
          close={() => {
            if (!pending) clear()
          }}
          pending={pending}
          proceed={submit}
        />
      )}
      <div className="records-shortcuts">
        {edit || gap || !observation || query.has('from') || rebirth || historical ? (
          <button
            type="button"
            className="quiet"
            onClick={cancel}
            disabled={busy || pending || draft.conflict}
          >
            {edit ? '取消编辑' : gap ? '取消补记' : '返回'}
          </button>
        ) : (
          <>
            <Link className="small" to={recordLink(query, slot, { add: 'rebirth' })}>
              记录 1 级
            </Link>
            {Object.keys(draft.fields).length > 0 &&
              !resumedQuick &&
              !oldEdit &&
              !expiredReset &&
              !zoneChanged && (
                <button
                  type="button"
                  className="quiet small"
                  disabled={locked || capture}
                  onClick={reset}
                >
                  清空草稿
                </button>
              )}
          </>
        )}
        {!edit && !gap && (
          <details>
            <summary>记录环境变化</summary>
            <div className="actions records-extra">
              {(['realm_change', 'talent_change', 'version_change'] as const)
                .filter((add) => add !== kind)
                .map((add) => (
                  <Link
                    className="button small"
                    key={add}
                    to={recordLink(query, slot, { add })}
                  >
                    {names[add]}
                  </Link>
                ))}
            </div>
          </details>
        )}
      </div>
    </Card>
  )
}
