import type { Battle, Panel, Reading, Evidence } from '../../domain/model'
import { attributeFields } from './attributes'
import { battleFields } from './battle'
import type { Kind, Result } from './plan'
export { plan, type Region, type Result } from './plan'
export { reviewedAttributes } from './attributes'
export { prepare } from './raster'

interface Parsed {
  text: string
  warnings: string[]
  level?: string
  battle?: Battle
  reading?: Reading
  panel?: Panel
  evidence?: Evidence
}

export function parse(kind: Kind, results: readonly Result[]): Parsed {
  const text = results
    .map((result) => {
      const source = kind === 'attributes' ? result.name + ' · ' : ''
      return source + result.region.label + '\n' + result.text
    })
    .join('\n')
  const fields = kind === 'battle' ? battleFields(results) : attributeFields(results)
  return { text, ...fields }
}
