import { realms, stages } from '../appearance/skinCatalog'
import { forgottenRealm, realmParts } from '../domain/realms'

const wallpapers = import.meta.glob<string>('../assets/realm-skins/*.webp', {
  eager: true,
  import: 'default',
})

function withWallpaper(skin: (typeof realms)[number]) {
  return {
    ...skin,
    wallpaper: wallpapers[`../assets/realm-skins/${skin.id}.webp`],
  }
}

export const realmSkins = realms.map(withWallpaper)
export const forgottenSkins = stages.map(withWallpaper)
export const allSkins = [...realmSkins, ...forgottenSkins]
export type RealmSkin = (typeof realmSkins)[number]

export function findRealmSkin(name?: string) {
  const { parent, stage } = realmParts(name ?? '')
  if (stage) return forgottenSkins.find((item) => item.name === stage)
  const realm = name === '遗忘 IV' ? forgottenRealm : parent
  return realmSkins.find((item) => item.name === realm)
}
