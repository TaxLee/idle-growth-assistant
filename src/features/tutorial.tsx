import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { problem } from '../app/files'
import { formatPower, grouped } from '../domain/power'
import { Modal } from '../ui/shared'
import { exercise, first, goal, levelText } from './guides/practice'
import type { buildTour } from './guides/tour'
import './guides.css'

type Close = { onClose: () => void }
type Lessons = Awaited<ReturnType<typeof buildTour>>
type Result = ReturnType<typeof exercise>

function Growth({ result }: { result: Result }) {
  if (result.kind === 'decline')
    return (
      <p className="hint">
        等级下降了。先核对两笔等级和时间。如果中途转生过，记得在转生时刻补上 1 级。
      </p>
    )
  if (result.gain === undefined)
    return <p className="hint">1 级开启新一轮。再记一笔，就能看到这一轮的变化。</p>
  return (
    <>
      <div className="tutorial-example">
        <strong>2 小时升了 {levelText(result.gain)}</strong>
        {result.hourly !== undefined && <p>平均每小时升约 {levelText(result.hourly)}</p>}
        {result.powerGain !== undefined && <p>理论神力增加 {formatPower(result.powerGain)}</p>}
      </div>
      <p>
        {result.remaining
          ? '离 ' + levelText(goal) + ' 还差 ' + levelText(result.remaining)
          : '已达到 ' + levelText(goal) + ' 的目标。'}
      </p>
    </>
  )
}

function Practice({ onClose }: Close) {
  const [step, show] = useState(0)
  const [value, change] = useState('980000')
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result>()
  const field = useRef<HTMLInputElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const location = useLocation()
  const navigate = useNavigate()
  function start() {
    onClose()
    if (location.pathname !== '/calculator') {
      void navigate('/calculator#observation')
      return
    }
    // Let the dialog restore its opener before moving to the player's own draft.
    requestAnimationFrame(() => {
      const input = document.getElementById('calculator-level')
      if (input) input.focus()
      else void navigate('/calculator#observation')
    })
  }
  function forward() {
    if (step === 0) return show(1)
    if (step === 2) return start()
    try {
      setResult(exercise(value))
      setError('')
      show(2)
    } catch (cause) {
      setError(problem(cause))
      field.current?.focus()
    }
  }
  useEffect(() => {
    if (step === 1) {
      field.current?.focus()
      field.current?.select()
    } else if (step === 2) title.current?.focus({ preventScroll: true })
  }, [step])
  return (
    <form
      className="tutorial-frame"
      onSubmit={(e) => {
        e.preventDefault()
        forward()
      }}
    >
      <div className="tutorial-head">
        <span className="muted small">第 {step + 1} / 3 步</span>
        <button type="button" className="quiet small" onClick={onClose}>
          退出练习
        </button>
      </div>
      <div className="tutorial-body" key={step}>
        <h3 ref={title} tabIndex={-1}>
          {['记下现在的等级', '挂机两小时，再记一笔', '看看这一轮的变化'][step]}
        </h3>
        {step === 0 && (
          <>
            <p>假设早上 8 点打开游戏。先记下等级和时间，下次回来就有了参照。</p>
            <div className="tutorial-example">
              <strong>08:00 · {grouped(first)} 级</strong>
              <p>目标 {grouped(goal)} 级</p>
            </div>
          </>
        )}
        {step === 1 && (
          <>
            <p>
              08:00 记了 {levelText(first)}。现在是 10:00，试着填一个新等级，也可以直接用示例。
            </p>
            <label>
              练习等级
              <input
                value={value}
                inputMode="numeric"
                autoComplete="off"
                ref={field}
                onChange={(e) => {
                  change(e.target.value)
                  setError('')
                }}
                aria-invalid={!!error}
                aria-describedby={error ? 'practice-error' : undefined}
              />
            </label>
            {error && (
              <p id="practice-error" className="error" role="alert">
                {error}
              </p>
            )}
          </>
        )}
        {step === 2 && result && <Growth result={result} />}
        <p className="muted small">练习数据不会保存到个人档位。</p>
      </div>
      <div className="tutorial-foot">
        {step !== 0 && (
          <button
            type="button"
            onClick={() => {
              setError('')
              show(step - 1)
            }}
          >
            上一步
          </button>
        )}
        <button className="primary" type="submit">
          {['下一步', '看看变化', '开始记录我的成长'][step]}
        </button>
      </div>
    </form>
  )
}

function Reader({ lessons, onClose }: Close & { lessons: Lessons }) {
  const [index, go] = useState(0)
  const step = lessons[index]
  const chapters = [...new Set(lessons.map((lesson) => lesson.chapter))]
  const last = index === lessons.length - 1
  return (
    <div className="tutorial-frame">
      <div className="tutorial-head">
        <select
          aria-label="选择教程章节"
          value={step.chapter}
          onChange={(e) => go(lessons.findIndex((item) => item.chapter === e.target.value))}
        >
          {chapters.map((chapter) => (
            <option key={chapter}>{chapter}</option>
          ))}
        </select>
        <button type="button" className="quiet small" onClick={onClose}>
          退出教程
        </button>
      </div>
      <div
        className="tutorial-body"
        key={index}
        role="region"
        aria-label="当前步骤说明"
        tabIndex={0}
      >
        <div className="between muted small">
          <span>
            第 {index + 1} / {lessons.length} 步
          </span>
          <span>只读示例</span>
        </div>
        <h3>{step.title}</h3>
        <p>{step.body}</p>
        <div className="tutorial-example">{step.example}</div>
      </div>
      <span className="sr-only" aria-live="polite">
        第 {index + 1} 步，{step.title}
      </span>
      <div className="tutorial-foot">
        <button onClick={() => go(index - 1)} disabled={index === 0}>
          上一步
        </button>
        <button className="primary" onClick={last ? onClose : () => go(index + 1)}>
          {last ? '完成教程' : '下一步'}
        </button>
      </div>
    </div>
  )
}

function Tour({ onClose }: Close) {
  const [lessons, setLessons] = useState<Lessons>()
  const [failure, setFailure] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true
    void import('./guides/tour')
      .then((module) => module.buildTour())
      .then(
        (result) => {
          if (active) setLessons(result)
        },
        (reason) => {
          if (active) setFailure(problem(reason))
        },
      )
    return () => {
      active = false
    }
  }, [attempt])
  if (failure)
    return (
      <>
        <p role="alert" className="error">
          教程暂时打不开。{failure}
        </p>
        <button
          onClick={() => {
            setFailure('')
            retry((n) => n + 1)
          }}
        >
          重试
        </button>
      </>
    )
  if (!lessons) return <p role="status">正在打开等级笔记…</p>
  return <Reader lessons={lessons} onClose={onClose} />
}

export default function Tutorial({ kind, onClose }: Close & { kind: 'practice' | 'tour' }) {
  const practice = kind === 'practice'
  return (
    <Modal title={practice ? '快速上手' : '使用教程'} onClose={onClose}>
      {practice ? <Practice onClose={onClose} /> : <Tour onClose={onClose} />}
    </Modal>
  )
}
