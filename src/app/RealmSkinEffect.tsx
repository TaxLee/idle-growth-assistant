import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { defaultSkinPreference } from '../appearance/skinCatalog'
import { timelineAt } from '../domain/timeline'
import { allSkins, findRealmSkin, type RealmSkin } from './realmSkins'
import { RealmBackdrop } from './RealmBackdrop'
import { SkinContext, SkinPreviewContext } from './skinContext'
import { useHistorySnapshot } from './useHistorySnapshot'
import { useWorkspace } from './useWorkspace'

function FollowRealm({ onReady }: { onReady: (skin?: RealmSkin) => void }) {
  const { snapshot, asOf, error } = useHistorySnapshot()
  const theme = useMemo(() => {
    if (!snapshot || error) return
    const { context } = timelineAt(snapshot, asOf)
    if (!context.uncertainTypes.includes('realm_change'))
      return findRealmSkin(context.state.realmName)
  }, [snapshot, asOf, error])

  useEffect(() => {
    onReady(theme)
    return () => onReady(undefined)
  }, [onReady, theme])
  return null
}

type LoadedSkin = { skin?: RealmSkin; failed?: RealmSkin }

function LoadSkin({
  theme,
  onResult,
}: {
  theme?: RealmSkin
  onResult: (result: LoadedSkin) => void
}) {
  useEffect(() => {
    if (!theme) {
      onResult({})
      return
    }
    let current = true
    const image = new Image()
    image.src = theme.wallpaper
    image.decode().then(
      () => {
        if (current) onResult({ skin: theme })
      },
      () => {
        if (current) onResult({ failed: theme })
      },
    )
    return () => {
      current = false
    }
  }, [theme, onResult])
  return null
}

export function RealmSkinEffect({ children }: { children: ReactNode }) {
  const { values } = useWorkspace()
  const preference = values['settings.skin'] ?? defaultSkinPreference
  const follow = preference === 'realm'
  const [observedSkin, setObservedSkin] = useState<RealmSkin>()
  const [candidate, preview] = useState<RealmSkin>()
  const [loaded, setLoaded] = useState<LoadedSkin>({})
  const target =
    candidate ??
    (follow ? observedSkin : allSkins.find((skin) => skin.id === preference))
  const failed = target === loaded.failed ? loaded.failed : undefined
  const theme = target ? loaded.skin : undefined
  useLayoutEffect(() => {
    if (!theme) return
    const root = document.documentElement
    root.dataset.realmSkin = theme.id
    root.style.setProperty('--realm-accent', theme.accent)
    root.style.setProperty('--realm-light', theme.light)
    return () => {
      delete root.dataset.realmSkin
      root.style.removeProperty('--realm-accent')
      root.style.removeProperty('--realm-light')
    }
  }, [theme])
  return (
    <SkinContext.Provider value={theme}>
      {follow && <FollowRealm onReady={setObservedSkin} />}
      <LoadSkin theme={target} onResult={setLoaded} />
      <RealmBackdrop />
      <SkinPreviewContext.Provider value={{ candidate, preview, failed }}>
        {children}
      </SkinPreviewContext.Provider>
    </SkinContext.Provider>
  )
}
