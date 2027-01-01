import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { useLocation } from 'react-router'
import { useApp } from '../app/context'
import type { Snapshot } from '../domain/model'
import { Card } from '../ui/shared'
import { catalog, displayRealm, realms, skinForRealm, stages, type Skin } from './skins/catalog'
import './skins.css'

const modes = { realm: '跟随秘境', default: '默认皮肤', manual: '手动选择' } as const
const key = 'settings.skin'
type Mode = keyof typeof modes
type Preview = { base: Snapshot; choice?: Skin }
type Appearance = {
  mode: Mode
  saved?: Skin
  preview?: Preview
  setPreview: (value?: Preview) => void
}
const AppearanceContext = createContext<Appearance | null>(null)

export function SkinProvider({ children }: { children: ReactNode }) {
  const { data, line, snapshot } = useApp()
  const [draft, setPreview] = useState<Preview>()
  const preview =
    draft?.base.slot === snapshot.slot && draft.base.generation === snapshot.generation
      ? draft
      : undefined
  const value = data.workspace.find((row) => row.id === key)?.value
  const fixed = catalog.find((skin) => skin.id === value)
  const mode = fixed ? 'manual' : value === 'default' ? 'default' : 'realm'
  const saved = mode === 'realm' ? skinForRealm(line.currentRealm) : fixed
  const active = preview?.choice ?? saved

  useLayoutEffect(() => {
    if (!active) return
    const root = document.documentElement
    root.dataset.realmSkin = active.id
    root.style.setProperty('--realm-accent', active.accent)
    root.style.setProperty('--realm-sky', active.sky)
    return () => {
      delete root.dataset.realmSkin
      root.style.removeProperty('--realm-accent')
      root.style.removeProperty('--realm-sky')
    }
  }, [active])

  return (
    <AppearanceContext.Provider value={{ mode, saved, preview, setPreview }}>
      {children}
    </AppearanceContext.Provider>
  )
}

function Swatch({ skin }: { skin: Skin }) {
  return (
    <span
      aria-hidden="true"
      className="skin-swatch"
      style={{ color: skin.accent, backgroundColor: skin.sky }}
    />
  )
}

const galleries = [
  { label: '九种秘境', options: realms },
  { label: '遗忘次元十阶', options: stages },
]

function Gallery({ preview, choose }: { preview?: Preview; choose: (skin: Skin) => void }) {
  const group = useRef<HTMLDivElement>(null)

  // Use the actual row width. Narrow screens and large font sizes reflow independently.
  function move(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.metaKey || event.altKey || event.ctrlKey) return
    const tiles = Array.from(group.current?.querySelectorAll('button') ?? [])
    const current = tiles.indexOf(event.currentTarget)
    if (current < 0) return
    function adjacentRow(delta: number) {
      const lines = new Map<number, HTMLButtonElement[]>()
      for (const tile of tiles) {
        const y = tile.offsetTop
        const line = lines.get(y)
        if (line) line.push(tile)
        else lines.set(y, [tile])
      }
      const rows = Array.from(lines.values())
      const row = rows.findIndex((items) => items.includes(event.currentTarget))
      const target = rows[row + delta]
      if (!target) return current
      const column = rows[row].indexOf(event.currentTarget)
      return tiles.indexOf(target[Math.min(column, target.length - 1)])
    }
    let next: number
    switch (event.key) {
      case 'ArrowRight':
        next = current + 1
        break
      case 'ArrowLeft':
        next = current - 1
        break
      case 'ArrowDown':
        next = adjacentRow(1)
        break
      case 'ArrowUp':
        next = adjacentRow(-1)
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = tiles.length - 1
        break
      default:
        return
    }
    event.preventDefault()
    const tile = tiles[Math.min(tiles.length - 1, Math.max(0, next))]
    tile.focus()
    tile.click()
  }

  return (
    <div className="skin-groups" ref={group}>
      {galleries.map(({ label, options }) =>
        preview ? (
          <div key={label} role="group" aria-label={label} className="skin-gallery">
            {options.map((skin) => (
              <button
                key={skin.id}
                type="button"
                className="skin-tile"
                aria-label={'预览' + skin.name}
                aria-pressed={preview.choice === skin}
                tabIndex={(preview.choice ?? catalog[0]) === skin ? 0 : -1}
                onKeyDown={move}
                onClick={() => choose(skin)}
              >
                <Swatch skin={skin} />
                {skin.name}
              </button>
            ))}
          </div>
        ) : (
          <details key={label}>
            <summary>预览{label}皮肤</summary>
            <div className="skin-gallery">
              {options.map((skin) => (
                <span key={skin.id} className="skin-tile">
                  <Swatch skin={skin} />
                  {skin.name}
                </span>
              ))}
            </div>
          </details>
        ),
      )}
    </div>
  )
}

export function SkinPicker() {
  const { snapshot, line, busy, run } = useApp()
  const appearance = useContext(AppearanceContext)
  if (!appearance) throw new Error('请在应用中打开皮肤设置。')
  const { mode, saved, preview, setPreview } = appearance
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const form = useRef<HTMLFieldSetElement>(null)
  const returnFocus = useRef(false)
  const location = useLocation()
  const name = useId()
  const selected = preview ? 'manual' : mode
  const stale = preview && preview.base.revision !== snapshot.revision

  useLayoutEffect(() => {
    if (location.hash !== '#skin-heading') return
    const heading = document.querySelector<HTMLHeadingElement>('#skin-heading h2')
    if (heading) {
      heading.tabIndex = -1
      heading.focus()
    }
  }, [location])
  // A candidate lives only while the settings page is mounted.
  useLayoutEffect(
    () => () => setPreview(undefined),
    [setPreview, snapshot.slot, snapshot.generation],
  )
  useLayoutEffect(() => {
    if (returnFocus.current && !saving && !busy) {
      form.current?.querySelector<HTMLInputElement>('input:checked')?.focus()
      returnFocus.current = false
    }
  }, [selected, preview, busy, saving])

  function close() {
    returnFocus.current = true
    setPreview(undefined)
    setError('')
  }
  function begin() {
    setPreview({ base: snapshot })
    setError('')
  }
  async function commit(value: string, base: Snapshot) {
    if (saving || busy) return
    if (value === (mode === 'manual' ? saved?.id : mode)) {
      close()
      return
    }
    setSaving(true)
    setError('')
    try {
      await run(base, (draft) => {
        const preference = draft.workspace.find((row) => row.id === key)
        if (preference) preference.value = value
        else draft.workspace.push({ id: key, value })
      })
      close()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '皮肤保存失败，请重试。')
    } finally {
      setSaving(false)
    }
  }
  return (
    <Card id="skin-heading" title="界面皮肤" icon="palette" className="skin-picker">
      <fieldset
        disabled={saving || busy}
        ref={form}
        className="skin-options"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && preview && !saving) {
            event.preventDefault()
            close()
          }
        }}
      >
        <legend className="sr-only">本档皮肤模式</legend>
        <div className="skin-modes">
          {Object.entries(modes).map(([value, label]) => (
            <label key={value}>
              <input
                type="radio"
                name={name}
                value={value}
                checked={selected === value}
                onChange={() => (value === 'manual' ? begin() : void commit(value, snapshot))}
              />
              {label}
            </label>
          ))}
        </div>
        <div className="skin-info small" role="status">
          <span>当前秘境 {line.currentRealm ? displayRealm(line.currentRealm) : '未确定'}</span>
          <span>
            {preview?.choice ? '正在预览' : mode === 'manual' ? '已固定' : '当前皮肤'}{' '}
            {(preview?.choice ?? saved)?.realm ?? '默认皮肤'}
            {saving && ' · 正在保存…'}
          </span>
        </div>
        {mode === 'manual' && !preview && (
          <button type="button" onClick={begin}>
            更换固定皮肤
          </button>
        )}
        {preview && (
          <p className="small muted">
            点击皮肤或用方向键预览，按 Esc 取消。固定后不再随秘境切换。
          </p>
        )}
        <Gallery
          preview={preview}
          choose={(choice) => preview && setPreview({ ...preview, choice })}
        />
        {preview && (
          <div className="actions skin-actions">
            <button
              type="button"
              className="primary"
              disabled={!preview.choice || stale}
              onClick={() => preview.choice && void commit(preview.choice.id, preview.base)}
            >
              确认并固定
            </button>
            <button type="button" onClick={close}>
              取消预览
            </button>
          </div>
        )}
      </fieldset>
      {(error || (stale && !saving)) && (
        <p className="error" role="alert">
          {stale ? '存档已更新，请取消预览后重新选择。' : error}
        </p>
      )}
    </Card>
  )
}
