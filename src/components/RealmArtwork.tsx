import {
  forgottenRealm,
  forgottenStages,
  realmNames,
  realmParts,
} from '../domain/realms'
import { Icon } from './Icon'

const images = import.meta.glob<string>('../assets/realms/*.webp', {
  eager: true,
  import: 'default',
})

export function RealmArtwork({ name }: { name?: string }) {
  const parts = realmParts(name ?? '')
  const index = realmNames.indexOf(
    name === '遗忘 IV' ? forgottenRealm : parts.parent,
  )
  const stage = forgottenStages.indexOf(parts.stage)
  const file = !name
    ? 'unselected'
    : stage >= 0
      ? `forgotten-${stage + 1}`
      : String(index + 1)
  const image = images[`../assets/realms/${file}.webp`]
  return image ? (
    <img className="realm-art" src={image} alt="" />
  ) : (
    <span className="realm-fallback">
      <Icon name="overview" />
    </span>
  )
}
