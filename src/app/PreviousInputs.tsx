import { useEffect, useState } from 'react'
import { Modal } from '../ui/shared'
import { fields } from '../domain/workbook'
import { useApp } from './context'

const forms = new Map(
  Object.entries({
    calculator: '计算器',
    calculatorEdit: '修正实测',
    record: '记录',
    forecast: '预测',
    plan: '规划',
    import: '导入',
    guides: '攻略',
    filter: '历史筛选',
    ledger: '账本',
    settlement: '转生结算',
    overview: '概览',
    curves: '曲线',
  }),
)
const labels = new Map(
  Object.entries({
    level: '观测等级',
    at: '记录时间',
    observedAt: '观测时间',
    rebirthAt: '转生时间',
    levelOverride: '目标等级',
    goal: '目标等级',
    note: '备注',
    raw: '原文',
    stageFloor: '关卡层数',
    observedRealm: '秘境',
    experienceCorrectionPercent: '经验修正百分数',
    query: '搜索内容',
    playerName: '玩家名',
    playerId: '玩家 ID',
    experiencePerMinute: '每分钟经验',
    experienceUnit: '经验单位',
  }),
)

for (const [id, name] of Object.entries(fields)) {
  labels.set('current.' + id, name + '原值')
  labels.set('target.' + id, name + '目标')
}

export function PreviousInputs() {
  const { previousInputs: review, slot } = useApp()
  const [snapshot, setSnapshot] = useState(review?.current)
  const [open, show] = useState(false)
  const [notice, tell] = useState('')
  useEffect(() => {
    if (!review || !snapshot) return
    const expire = () => {
      show(false)
      tell('')
      setSnapshot(review.refresh())
    }
    const hide = () => {
      if (document.hidden) {
        show(false)
        tell('')
      } else if (Date.now() >= snapshot.expiresAt) expire()
    }
    const timer = setTimeout(expire, Math.max(0, snapshot.expiresAt - Date.now()))
    document.addEventListener('visibilitychange', hide)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [review, snapshot])

  if (!review || !snapshot) return null
  const allowed = async () => {
    try {
      if (await review.check()) {
        if (document.hidden) return false
        if (Date.now() < snapshot.expiresAt) return true
        setSnapshot(review.refresh())
      } else setSnapshot(undefined)
    } catch {
      tell('无法核对本档，请稍后重试。')
    }
    show(false)
    return false
  }
  async function copy(label: string, text: string) {
    if (!(await allowed())) return
    try {
      await navigator.clipboard.writeText(text)
      tell('已复制' + label + '。')
    } catch {
      tell('无法使用剪贴板，请选中上方文字手动复制。')
    }
  }
  return (
    <aside className="previous-inputs between wrap" aria-label="恢复前的输入">
      <span role="status">
        本页有恢复前未保存的输入，未写入新档。{!snapshot.saved && '刷新后将丢失。'}
      </span>
      <button
        type="button"
        onClick={async () => {
          tell('')
          if (await allowed()) show(true)
        }}
      >
        查看旧输入
      </button>
      {!open && notice && <p role="alert">{notice}</p>}
      {open && (
        <Modal
          title={'档位 ' + slot + ' · 恢复前的输入'}
          onClose={() => {
            show(false)
            tell('')
          }}
        >
          <p className="muted small">
            仅供核对和复制，输入后保留 30 分钟。请确认档位、玩家和记录时间。
          </p>
          {snapshot.items.map(({ key, value }, i) => (
            <section className="stack" key={i}>
              <h3>{forms.get(key.split(/[.:-]/)[0]) ?? '表单输入'}</h3>
              {Object.entries(value).map(([field, text]) => {
                const label = labels.get(field) ?? field
                return (
                  <div className="previous-field" key={field}>
                    <label>
                      {label}
                      <textarea
                        readOnly
                        rows={text.length > 32 || text.includes('\n') ? 4 : 1}
                        value={text}
                      />
                    </label>
                    <button
                      type="button"
                      aria-label={'复制' + label}
                      onClick={() => void copy(label, text)}
                    >
                      复制
                    </button>
                  </div>
                )
              })}
            </section>
          ))}
          {notice && <p role="status">{notice}</p>}
          <div className="actions">
            <button
              type="button"
              className="danger"
              onClick={() => {
                if (review.discard()) setSnapshot(undefined)
                else tell('未能清除本页临时输入，请检查浏览器存储权限后重试。')
              }}
            >
              丢弃旧输入
            </button>
          </div>
        </Modal>
      )}
    </aside>
  )
}
