import { createContext } from 'react'
import type { RealmSkin } from './realmSkins'

export const SkinContext = createContext<RealmSkin | undefined>(undefined)

export const SkinPreviewContext = createContext<{
  candidate?: RealmSkin
  preview: (skin?: RealmSkin) => void
  failed?: RealmSkin
}>({ preview: () => {} })
