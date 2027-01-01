import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  attributes,
  type Battle,
  type Evidence,
  type Instant,
  type Observation,
  type Panel,
  type Reading,
} from '../domain/model'
import { grouped, parseLevel } from '../domain/power'
import { formatHistoryTime, formatLocal, offsetChoices, parseLocal, ZONE } from '../domain/time'
import { experienceRate, fields, units } from '../domain/workbook'
import { protect } from '../offline/client'
import {
  acceptImages,
  checkSelection,
  recognize,
  type Recognition,
  type RecognitionCache,
} from '../recognition'
import { sourceLabels } from '../recognition/photo'
import { Icon } from '../ui/shared'
import './capture.css'

type Current = {
  level?: string
  observedAt?: string
  offset?: string
  battle?: Battle
  panel?: Panel
  reading?: Reading
}

// Omitted properties leave newer manual edits alone. Empty strings and an
// empty reading explicitly clear details that belong to a previous image.
export type CaptureResult = Omit<Current, 'observedAt' | 'offset'> & {
  text: string
  time?: Instant
  evidence?: Evidence
}
type Props = {
  kind: 'battle' | 'attributes'
  onAccept: (result: CaptureResult) => void
  onCancel: () => void
  adjacent?: readonly Observation[]
  zone?: string
  current?: Current
  /** In-memory OCR data owned by the current slot's editor. */
  cache?: RecognitionCache
}
type EditedField = 'time' | 'level' | 'experience' | keyof Battle | keyof Panel

type Review = {
  original: Recognition
  edited: ReadonlySet<EditedField>
  current: Current
  accept: Props['onAccept']
  cancel: Props['onCancel']
}
type Session = {
  files: File[]
  initial: Current
  edited: ReadonlySet<EditedField>
  zone: string
  progress: number
  status: string
  original?: Recognition
}

function explain(error: unknown) {
  return error instanceof Error ? error.message : '无法读取截图，请重试或手动填写。'
}

export function Capture(props: Props) {
  return <CaptureSession key={props.kind} {...props} />
}

function CaptureSession({
  kind,
  zone = ZONE,
  current = {},
  adjacent = [],
  cache,
  onCancel,
  onAccept,
}: Props) {
  const [session, setSession] = useState<Session>()
  const [error, setError] = useState('')
  const task = useRef<AbortController | null>(null)
  const localCache = useRef<RecognitionCache>({})
  const picker = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLDivElement>(null)
  const label = kind === 'battle' ? '战斗截图' : '转生截图'

  useEffect(() => () => task.current?.abort(), [])

  // Once edited during this selection, a field stays manual even if the
  // player types its initial value again before the scan completes.
  useLayoutEffect(() => {
    if (!session) return
    const { initial, edited } = session
    const changes = new Set(edited)
    if (current.level !== initial.level) changes.add('level')
    if (
      current.observedAt !== initial.observedAt ||
      (current.offset ?? '') !== (initial.offset ?? '')
    )
      changes.add('time')
    if (
      current.reading?.experiencePerMinute !== initial.reading?.experiencePerMinute ||
      current.reading?.experienceUnit !== initial.reading?.experienceUnit
    )
      changes.add('experience')
    for (const [key] of details) {
      if (current.battle?.[key] !== initial.battle?.[key]) changes.add(key)
    }
    for (const key of attributes) {
      if (current.panel?.[key] !== initial.panel?.[key]) changes.add(key)
    }
    if (changes.size !== edited.size)
      setSession((previous) => previous && { ...previous, edited: changes })
  }, [session, current])

  useEffect(() => {
    // Never take focus away from a player typing in the enclosing editor.
    if (document.activeElement !== document.body) return
    if (session?.original) heading.current?.focus({ preventScroll: true })
    else if (error) picker.current?.focus({ preventScroll: true })
  }, [session?.original, error])

  function reset() {
    task.current?.abort()
    task.current = null
    setSession(undefined)
    setError('')
  }

  function cancel() {
    reset()
    onCancel()
  }

  function accept(result: CaptureResult) {
    // Hand off to the host's draft before releasing the update guard.
    onAccept(result)
    reset()
  }

  async function choose(files: File[]) {
    if (!files.length || task.current) return
    setError('')
    const controller = new AbortController()
    const signal = controller.signal
    try {
      checkSelection(kind, files)
      task.current = controller
      const release = protect('截图核对')
      signal.addEventListener('abort', () => release(), { once: true })
      const job = {
        files,
        initial: structuredClone(current),
        edited: new Set<EditedField>(),
        zone,
        progress: 0,
        status: '准备本机识别',
      }
      setSession(job)
      const original = await recognize(kind, files, {
        zone,
        signal,
        selectedAt: Date.now(),
        cache: cache ?? localCache.current,
        onProgress(progress, status) {
          if (!signal.aborted)
            setSession((previous) => previous && { ...previous, progress, status })
        },
      })
      if (!signal.aborted) setSession((previous) => previous && { ...previous, original })
    } catch (cause) {
      if (signal.aborted) return
      controller.abort()
      task.current = null
      setSession(undefined)
      setError(explain(cause))
    }
  }

  const review = { edited: session?.edited ?? new Set<EditedField>(), current, accept, cancel }

  return (
    <section
      className="capture stack"
      aria-label={label + '识别'}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault()
        if (!session) void choose(Array.from(event.dataTransfer.files))
      }}
      onPaste={(event) => {
        if (!session && event.clipboardData.files.length) {
          event.preventDefault()
          void choose(Array.from(event.clipboardData.files))
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          cancel()
          return
        }
        // Embedded in the host editor. Never submit its form from a review field.
        if (
          event.key === 'Enter' &&
          event.target instanceof HTMLInputElement &&
          event.target.type !== 'file'
        ) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
    >
      {!session ? (
        <>
          <label className="capture-picker">
            <input
              ref={picker}
              autoFocus={!error}
              type="file"
              aria-label={'选择' + label}
              accept={acceptImages}
              multiple={kind === 'attributes'}
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? [])
                event.currentTarget.value = ''
                void choose(files)
              }}
            />
            <span>
              <Icon name="images" /> 选择{label}
            </span>
            <span className="muted small">
              也可拖入或粘贴{kind === 'attributes' ? '多张' : ''}竖屏图片
            </span>
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="between">
            <span className="small muted">仅在本机识别，不保存图片</span>
            <button type="button" onClick={cancel}>
              取消
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="capture-photos">
            {session.files.map((file, i) => (
              <Preview key={i} file={file} />
            ))}
          </div>
          {!session.original ? (
            <>
              <div className="between">
                <span role="status">{session.status}</span>
                <button type="button" onClick={cancel}>
                  取消识别
                </button>
              </div>
              <progress aria-label="识别进度" value={session.progress} max={100} />
            </>
          ) : (
            <>
              <div role="status" ref={heading} tabIndex={-1} className="capture-message">
                <div className="between">
                  <strong>核对{label}</strong>
                  <button className="quiet" type="button" onClick={reset}>
                    重新选图
                  </button>
                </div>
                {session.original.warnings.map((warning, i) => (
                  <p key={i}>{warning}</p>
                ))}
              </div>
              {kind === 'battle' ? (
                <BattleReview
                  {...review}
                  original={session.original}
                  adjacent={adjacent}
                  zone={session.zone}
                />
              ) : (
                <PanelReview {...review} original={session.original} />
              )}
            </>
          )}
        </>
      )}
    </section>
  )
}

function Preview({ file }: { file: File }) {
  const [expanded, setExpanded] = useState(false)
  const attach = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image) return
      const src = URL.createObjectURL(file)
      image.src = src
      return () => URL.revokeObjectURL(src)
    },
    [file],
  )
  return (
    <button
      type="button"
      className="capture-photo"
      aria-expanded={expanded}
      aria-label={(expanded ? '收起原图 ' : '查看原图 ') + file.name}
      onClick={() => setExpanded(!expanded)}
    >
      <img alt={file.name} loading="lazy" ref={attach} />
      <span className="wrap">
        {expanded ? '收起' : '查看'}原图 · {file.name}
      </span>
    </button>
  )
}

function Actions({
  accept,
  cancel,
  issue,
}: Pick<Review, 'cancel'> & { accept: () => void; issue?: string }) {
  return (
    <>
      {issue && (
        <p role="alert" className="error">
          {issue}
        </p>
      )}
      <div className="actions">
        <button type="button" className="primary" disabled={!!issue} onClick={accept}>
          确认填入
        </button>
        <button type="button" onClick={cancel}>
          取消
        </button>
      </div>
    </>
  )
}

function PanelReview({ original, edited, current, accept, cancel }: Review) {
  const [values, setValues] = useState<Panel>(original.panel ?? {})
  const panel: Panel = {}
  const evidence: Evidence = {}
  let issue = ''
  const rows = []
  for (const key of attributes) {
    const kept = current.panel?.[key]
    const changed = edited.has(key)
    const disabled = changed || original.panel?.[key] === undefined
    const value = values[key]?.trim()
    if (!disabled && value) {
      if (!/^\d+$/.test(value)) issue = fields[key] + '原值请填写非负整数。'
      else {
        panel[key] = BigInt(value).toString()
        const proof = original.evidence?.[key]
        if (proof && proof.value === panel[key]) evidence[key] = proof
      }
    }
    rows.push(
      <label key={key}>
        <span>{fields[key]}原值</span>
        <input
          inputMode="numeric"
          value={disabled ? (kept ?? '') : (values[key] ?? '')}
          disabled={disabled}
          placeholder={kept || '未填写'}
          onChange={(event) => setValues({ ...values, [key]: event.target.value })}
        />
        <span className="small muted wrap">
          {changed
            ? '保留刚才的手填值'
            : disabled
              ? '未读出，保留原值'
              : kept
                ? '已有 ' + kept
                : ''}
        </span>
      </label>,
    )
  }
  if (!issue && !Object.keys(panel).length) issue = '没有可填入的原值。请重新选图或手动填写。'
  return (
    <>
      <div className="capture-fields">{rows}</div>
      <span className="muted small">留空可保留已有原值。目标保持不变。</span>
      <Actions
        cancel={cancel}
        issue={issue}
        accept={() => accept({ text: original.text, panel, evidence })}
      />
    </>
  )
}

function interval(ms: number) {
  const seconds = Math.floor(ms / 1000)
  const minutes = Math.floor(seconds / 60)
  if (!minutes) return seconds + ' 秒'
  if (minutes < 60)
    return seconds % 60 ? minutes + ' 分 ' + (seconds % 60) + ' 秒' : minutes + ' 分钟'
  const hours = Math.floor(minutes / 60)
  return (
    (hours >= 24 ? Math.floor(hours / 24) + ' 天 ' : '') +
    (hours % 24) +
    ' 小时' +
    (minutes % 60 ? ' ' + (minutes % 60) + ' 分钟' : '')
  )
}

// Find both neighbours without reordering the archive. A same-time reading
// is useful context, but never makes a zero-length interval into a speed.
function nearby(rows: readonly Observation[], at: number | undefined, zone: string) {
  let before: Observation | undefined,
    same: Observation | undefined,
    after: Observation | undefined
  const notes: string[] = []
  if (at === undefined) return notes
  for (const row of rows) {
    const t = row.time.timestamp
    if (t === at) {
      if (!same || row.sequence > same.sequence) same = row
    } else if (t < at) {
      if (
        !before ||
        t > before.time.timestamp ||
        (t === before.time.timestamp && row.sequence > before.sequence)
      )
        before = row
    } else if (
      !after ||
      t < after.time.timestamp ||
      (t === after.time.timestamp && row.sequence < after.sequence)
    )
      after = row
  }
  for (const row of [before, same, after]) {
    if (!row) continue
    const ms = Math.abs(row.time.timestamp - at)
    const title = row === same ? '已有记录' : row === before ? '上一条' : '下一条'
    const local = formatHistoryTime(row.time, zone).replace('T', ' ')
    const gap = ms ? '相隔 ' + interval(ms) : '同刻不测速'
    notes.push(title + ' ' + local + ' · ' + grouped(row.level) + ' 级，' + gap)
  }
  return notes
}

function resolveTime(value: string, offset: string, zone: string) {
  let choices: string[] = []
  try {
    choices = offsetChoices(value, zone)
    return { choices, time: parseLocal(value + offset, zone) }
  } catch (cause) {
    return { choices, issue: explain(cause) }
  }
}

const details = [
  ['playerName', '玩家名', 'text'],
  ['playerId', '玩家 ID', 'numeric'],
  ['observedRealm', '秘境情况', 'text'],
  ['stageFloor', '关卡（层）', 'numeric'],
  ['experienceCorrectionPercent', '经验修正（%）', 'decimal'],
] as const

function BattleReview({
  original,
  edited,
  current,
  accept,
  cancel,
  adjacent,
  zone,
}: Review & {
  adjacent: readonly Observation[]
  zone: string
}) {
  const [level, setLevel] = useState(original.level ?? '')
  const [battle, setBattle] = useState<Battle>(original.battle ?? {})
  const [amount, setAmount] = useState(original.reading?.experiencePerMinute ?? '')
  const [unit, setUnit] = useState(original.reading?.experienceUnit ?? '原始经验')
  const stamp = original.time
  const imageTime = stamp ? formatLocal(stamp.timestamp, zone, stamp.precision) : ''
  const originalOffset = stamp ? formatHistoryTime(stamp, zone).slice(imageTime.length) : ''
  const [clock, setClock] = useState(imageTime)
  const [offset, setOffset] = useState(originalOffset)

  const keepTime = edited.has('time')
  const keepLevel = edited.has('level')
  const keepExp = edited.has('experience')
  const keepBattle = (field: keyof Battle) => edited.has(field)
  const kept = keepTime || keepLevel || keepExp || details.some(([key]) => keepBattle(key))
  const local = keepTime ? (current.observedAt ?? '') : clock
  const localOffset = keepTime ? (current.offset ?? '') : offset
  const { parsed, notes } = useMemo(() => {
    const parsed = resolveTime(local, localOffset, zone)
    return { parsed, notes: nearby(adjacent, parsed.time?.timestamp, zone) }
  }, [local, localOffset, zone, adjacent])
  const at = parsed.time?.timestamp
  const result: CaptureResult = { text: original.text }
  let issue = keepTime ? '' : parsed.issue
  if (!keepTime && parsed.time) result.time = { ...parsed.time }
  try {
    if (!keepLevel) result.level = parseLevel(level).toString()
    if (!keepExp) {
      result.reading = {}
      if (amount.trim()) {
        experienceRate(amount, unit)
        result.reading = {
          experiencePerMinute: amount
            .trim()
            .replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
            .replace(/[,，]/g, ''),
          experienceUnit: unit,
        }
      }
    }
  } catch (cause) {
    issue ||= explain(cause)
  }

  const info: Battle = {}
  for (const [key] of details) {
    if (!keepBattle(key)) info[key] = battle[key]?.trim() ?? ''
  }
  result.battle = info
  if (info.playerId && !/^\d+$/.test(info.playerId)) issue = '玩家 ID 只能包含数字。'
  if (info.stageFloor && !/^\d+$/.test(info.stageFloor)) issue = '请核对关卡层数。'
  if (
    info.experienceCorrectionPercent &&
    !/^[+-]?\d+(\.\d+)?$/.test(info.experienceCorrectionPercent)
  )
    issue = '请核对经验修正百分数。'
  const id = keepBattle('playerId') ? current.battle?.playerId : info.playerId
  const conflict = id && adjacent.find((row) => row.playerId && row.playerId !== id)
  if (conflict) {
    const previous = formatHistoryTime(conflict.time, zone).replace('T', ' ')
    issue =
      '本档 ' +
      previous +
      ' 记录的玩家 ID 为 ' +
      conflict.playerId +
      '，这次为 ' +
      id +
      '。请核对编号或切换档位。'
  }

  return (
    <>
      {kept && <p className="hint small">保留选图后在表单中手填的内容，灰色字段不会被替换。</p>}
      <div className="capture-fields capture-main">
        <label>
          角色等级
          <input
            inputMode="numeric"
            disabled={keepLevel}
            value={keepLevel ? (current.level ?? '') : level}
            onChange={(event) => setLevel(event.target.value)}
          />
        </label>
        <label className="capture-clock">
          截图时间（{zone}）
          <input
            type="datetime-local"
            step="1"
            disabled={keepTime}
            value={local}
            onChange={(event) => {
              setClock(event.target.value)
              setOffset('')
            }}
          />
        </label>
        {parsed.choices.length > 1 && (
          <label>
            UTC 偏移
            <select
              disabled={keepTime}
              value={localOffset}
              onChange={(event) => setOffset(event.target.value)}
            >
              <option value="">请选择</option>
              {parsed.choices.map((choice) => (
                <option key={choice}>{choice}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="capture-message small">
        {original.timeSource && (
          <p>
            原始时间取自{sourceLabels[original.timeSource]} {imageTime.replace('T', ' ')}
            {originalOffset}
            {at !== undefined && at !== stamp?.timestamp && '，本次使用手填时间'}
          </p>
        )}
        {notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
      </div>
      <div className="capture-fields">
        <label>
          每分钟经验
          <input
            inputMode="decimal"
            disabled={keepExp}
            value={keepExp ? (current.reading?.experiencePerMinute ?? '') : amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <label>
          经验单位
          <select
            disabled={keepExp}
            value={keepExp ? (current.reading?.experienceUnit ?? '') : unit}
            onChange={(event) => setUnit(units[event.target.selectedIndex])}
          >
            {keepExp && !current.reading?.experienceUnit && <option value="">待选择</option>}
            {units.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        {details.map(([key, name, mode]) => (
          <label key={key}>
            {name}
            <input
              inputMode={mode}
              maxLength={256}
              disabled={keepBattle(key)}
              value={(keepBattle(key) ? current.battle?.[key] : battle[key]) ?? ''}
              onChange={(event) => setBattle({ ...battle, [key]: event.target.value })}
            />
          </label>
        ))}
      </div>
      <span className="muted small">
        留空会清除表单中对应的战斗信息和经验。确认后仍需保存记录。
      </span>
      <Actions issue={issue} cancel={cancel} accept={() => accept(result)} />
    </>
  )
}
