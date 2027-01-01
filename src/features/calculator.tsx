import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { useApp, useFields } from '../app/context'
import { attributes, type Observation as Row } from '../domain/model'
import { ZONE } from '../domain/time'
import { example, simpleExample } from '../domain/workbook'
import { Card, Icon, PageTitle } from '../ui/shared'
import { Capture, type CaptureResult } from './capture'
import { AuthorMilestones } from './overview/Milestones'
import { Attributes } from './calculator/Attributes'
import { Observation } from './calculator/Observation'
import { Results, type Mode } from './calculator/Results'
import {
  battle,
  capturePatch,
  fromObservation,
  fromScenario,
  panelValues,
  reading,
  type Editor,
  type Inputs,
} from './calculator/form'
import { recoverDraft } from './calculator/prior'
import { compute } from './calculator/worksheet'
import { invalidEdit, recheckFields, version } from './calculator/recheck'
import './calculator.css'

type CaptureKind = 'battle' | 'attributes'
type Example = { mode: Exclude<Mode, 'personal'>; fields: Inputs }

function focusTarget(id: string) {
  const input = document.getElementById(id)
  const panel = input?.closest('details')
  if (panel) panel.open = true
  input?.focus({ preventScroll: true })
  input?.scrollIntoView?.({ block: 'center' })
}

// A correction edits one measurement, never the goals the player happens
// to be trying now. These remain live in the individual calculator draft.
function withGoals(edit: Editor, personal: Editor): Editor {
  const goals = [
    'levelOverride',
    'experienceOverride',
    'manual.exp',
    ...attributes.map((k) => 'target.' + k),
  ]
  const fields = { ...edit.fields }
  for (const key of goals) {
    if (personal.fields[key] === undefined) delete fields[key]
    else fields[key] = personal.fields[key]
  }
  return {
    fields,
    patch: (values) => {
      if (Object.keys(values).some((key) => goals.includes(key))) personal.patch(values)
      else edit.patch(values)
    },
  }
}

export default function Calculator() {
  const { line, data, flash, busy, snapshot } = useApp()
  const intro = useFields('overview')
  const showIntro = intro.fields.tutorial !== 'done'
  const personal = useFields('calculator')
  const changes = useFields('calculatorEdit')
  const [trial, setTrial] = useState<Example>()
  const [kind, setKind] = useState<CaptureKind>()
  const [cache] = useState({})
  const [params] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const requested = params.has('review')
  const review = requested ? recheckFields(params, snapshot, line) : undefined
  const occupied = !!changes.fields.editId || changes.conflict || !!kind || !!trial
  const opened = useRef<string | undefined>(undefined)
  const editing = !!changes.fields.editId && !trial
  const old = editing
    ? data.observations.find((o) => o.id === changes.fields.editId)
    : undefined
  const stale = editing && invalidEdit(snapshot, old, changes.fields)
  const current = editing ? changes : personal
  const measurement: Editor = trial
    ? {
        fields: trial.fields,
        patch: (patch) =>
          setTrial(
            (previous) => previous && { ...previous, fields: { ...previous.fields, ...patch } },
          ),
      }
    : { fields: recoverDraft(current.fields), patch: current.patch }
  const editor = editing ? withGoals(measurement, personal) : measurement
  const { fields: f, patch } = editor
  const result = compute(f)
  const source = params.get('from')
  const view = params.get('view') ?? ''
  const returnTo =
    source === 'forecast'
      ? '/forecast' +
        (['attributes', 'schedule', 'rounds', 'custom', 'query'].includes(view)
          ? '?view=' + view
          : '')
      : undefined
  const active = !trial && !editing ? kind : undefined

  useEffect(() => {
    if (location.hash === '#goal') focusTarget('goal')
    if (location.hash === '#attributes') focusTarget('calculator-attribute')
    if (location.hash === '#observation') focusTarget('calculator-level')
  }, [location.key, location.hash])

  useEffect(() => {
    if (!review || occupied || opened.current === location.key) return
    opened.current = location.key
    changes.replace(review)
    void navigate('/calculator#observation', { replace: true })
  }, [review, occupied, location.key, changes, navigate])

  if (requested) {
    if (review && !occupied) return <p role="status">正在打开原实测…</p>
    return (
      <div className="stack">
        <p role="alert" className="error">
          {occupied
            ? '已保留计算器中尚未完成的编辑。请先处理这份输入，再从记录页重新核对。'
            : '原实测已更新或不属于当前档位。请返回记录页重新核对。'}
        </p>
        <div className="actions">
          <Link to="/calculator">返回计算器</Link>
          <Link to="/records#history">返回记录</Link>
        </div>
      </div>
    )
  }

  function show(mode: Mode) {
    setKind(undefined)
    if (mode === 'personal') setTrial(undefined)
    else setTrial({ mode, fields: fromScenario(mode === 'author' ? example : simpleExample) })
  }
  function correct(row: Row) {
    setKind(undefined)
    changes.replace({ ...fromObservation(row), editId: row.id, editVersion: version(row) })
    requestAnimationFrame(() => focusTarget('calculator-level'))
  }
  function received(kind: CaptureKind, result: CaptureResult) {
    patch(capturePatch(kind, result))
    setKind(undefined)
    if (kind === 'attributes')
      flash('已填入 ' + Object.keys(result.panel ?? {}).length + ' 项属性，请核对原值。')
    else flash('已填入观测，请核对后保存。')
    requestAnimationFrame(() => {
      if (kind === 'battle') {
        const fields = document.querySelector<HTMLDetailsElement>('#observation .calc-extra')
        if (fields) fields.open = true
      }
      focusTarget(kind === 'battle' ? 'calculator-level' : 'calculator-attribute')
    })
  }
  const picker = active && (
    <Capture
      kind={active}
      cache={cache}
      current={{
        level: f.level ?? '',
        observedAt: f.observedAt ?? '',
        battle: battle(f),
        panel: panelValues(f),
        reading: reading(f),
      }}
      zone={ZONE}
      adjacent={data.observations}
      onAccept={(result) => received(active, result)}
      onCancel={() => setKind(undefined)}
    />
  )

  const compact = !!line.latest && !trial
  const jump = (
    <Link
      className="calc-jump"
      to={{ pathname: '/calculator', search: location.search, hash: '#attributes' }}
    >
      <Icon name="link-45deg" />
      去填属性
    </Link>
  )

  return (
    <div className="calculator stack">
      {compact ? (
        <h1 className="sr-only" tabIndex={-1}>
          神力属性计算器
        </h1>
      ) : (
        <PageTitle title="神力属性计算器">{jump}</PageTitle>
      )}
      <div className="calc-primary">
        <Observation
          returnTo={returnTo}
          editor={measurement}
          sample={!!trial}
          edit={old}
          stale={stale}
          conflict={current.conflict}
          onEdit={correct}
          onCancel={() => changes.replace({})}
          captureActive={!!active}
          capture={active === 'battle' ? picker : undefined}
          captureButton={
            <button
              className="small"
              disabled={!!active || busy}
              onClick={() => setKind('battle')}
            >
              <Icon name="camera" />
              识别战斗截图
            </button>
          }
          key={trial?.mode ?? changes.fields.editId ?? 'personal'}
        />
        <Results
          jump={compact && jump}
          showIntro={showIntro}
          editor={editor}
          mode={trial?.mode ?? 'personal'}
          change={show}
          result={result}
          editing={editing}
        />
      </div>
      <Attributes
        key={trial?.mode ?? changes.fields.editId ?? 'personal'}
        expanded={!!trial || editing}
        editor={editor}
        result={result}
        action={
          !editing &&
          !trial && (
            <button
              className="small"
              disabled={!!active || busy}
              onClick={() => setKind('attributes')}
            >
              <Icon name="bounding-box" />
              识别属性截图
            </button>
          )
        }
        capture={active === 'attributes' ? picker : undefined}
      />
      {returnTo && (
        <Link className="button" to={returnTo}>
          <Icon name="arrow-left" />
          返回预测
        </Link>
      )}
      {!trial && !line.latest && showIntro && (
        <Card className="calc-author">
          <details>
            <summary>从两笔记录开始</summary>
            <section aria-label="作者成长示例" className="stack">
              <div className="between">
                <h2>作者成长示例</h2>
                <button
                  type="button"
                  className="quiet small"
                  aria-describedby="example-dismiss"
                  onClick={() => {
                    intro.set('tutorial', 'done')
                    focusTarget('calculator-level')
                  }}
                >
                  收起示例
                </button>
              </div>
              <p>同一轮再记一笔，概览就能告诉你挂机期间升了多少级。</p>
              <AuthorMilestones />
              <p id="example-dismiss" className="muted small">
                收起后本档将隐藏入门提示和示例，仍可在设置中打开教程。
              </p>
            </section>
          </details>
        </Card>
      )}
    </div>
  )
}
