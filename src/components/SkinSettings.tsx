import { useLocation } from 'react-router'
import { useContext, useEffect, useRef, useState } from 'react'
import { defaultSkinPreference } from '../appearance/skinCatalog'
import { RealmBackdrop } from '../app/RealmBackdrop'
import { allSkins, forgottenSkins, realmSkins } from '../app/realmSkins'
import { SkinContext, SkinPreviewContext } from '../app/skinContext'
import { useWorkspace } from '../app/useWorkspace'

const galleries = [
  ['预览九种秘境皮肤', realmSkins],
  ['预览遗忘次元十阶皮肤', forgottenSkins],
] as const

export function SkinSettings() {
  const { hash } = useLocation()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (hash === '#skin-heading') heading.current?.focus()
  }, [hash])

  const { values, write } = useWorkspace()
  const preference = values['settings.skin'] ?? defaultSkinPreference
  const fixed = allSkins.find((skin) => skin.id === preference)
  const applied = useContext(SkinContext)
  const { candidate, preview, failed } = useContext(SkinPreviewContext)
  const [picking, setPicking] = useState(false)
  const mode = picking || fixed ? 'manual' : preference

  useEffect(() => () => preview(undefined), [preview])

  function closePicker() {
    preview(undefined)
    setPicking(false)
  }

  return (
    <section
      className="history-panel skin-settings"
      aria-labelledby="skin-heading"
    >
      <h2 id="skin-heading" ref={heading} tabIndex={-1}>
        界面皮肤
      </h2>
      <div
        className="skin-options"
        role="radiogroup"
        aria-labelledby="skin-heading"
      >
        {(
          [
            ['default', '默认皮肤', '雾灰背景与电蓝强调色'],
            ['realm', '跟随秘境', '随当前记录的秘境切换配色和背景'],
            [
              'manual',
              '手动选择',
              fixed
                ? '已固定 · ' + fixed.name
                : '自行挑选一套皮肤，确认后固定使用',
            ],
          ] as const
        ).map(([id, title, description]) => (
          <label className="skin-choice" key={id}>
            <input
              type="radio"
              name="skin"
              value={id}
              checked={mode === id}
              onChange={() => {
                if (id === 'manual') setPicking(true)
                else {
                  closePicker()
                  write({ 'settings.skin': id })
                }
              }}
            />
            <span>
              <strong>{title}</strong>
              <small>{description}</small>
            </span>
          </label>
        ))}
      </div>
      {fixed && !picking && (
        <button className="secondary" onClick={() => setPicking(true)}>
          更换固定皮肤
        </button>
      )}
      {galleries.map(([title, skins]) => (
        <details key={title} open={picking || undefined}>
          <summary>{title}</summary>
          <div
            className={
              skins === forgottenSkins
                ? 'skin-gallery stage-gallery'
                : 'skin-gallery'
            }
          >
            {skins.map((skin) => (
              <button
                type="button"
                className="skin-tile"
                key={skin.id}
                aria-label={'预览' + skin.name}
                aria-pressed={(candidate ?? fixed)?.id === skin.id}
                onClick={() => {
                  setPicking(true)
                  preview(skin)
                }}
              >
                <img src={skin.wallpaper} loading="lazy" alt="" />
                <span className="skin-caption">
                  <i style={{ background: skin.accent }} />
                  {skin.name}
                </span>
              </button>
            ))}
          </div>
        </details>
      ))}
      {picking && (
        <div className="skin-preview-actions">
          <RealmBackdrop />
          <p role="status">
            {candidate
              ? failed === candidate
                ? '皮肤未能载入，请重新选择。'
                : '预览 · ' + candidate.name
              : '点选上方皮肤即可预览。'}
          </p>
          <div>
            <button type="button" className="secondary" onClick={closePicker}>
              取消预览
            </button>
            <button
              type="button"
              disabled={!candidate || applied !== candidate}
              onClick={() => {
                if (candidate) write({ 'settings.skin': candidate.id })
                closePicker()
              }}
            >
              确认并固定
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
