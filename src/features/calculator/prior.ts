import { attributes } from '../../domain/model'
import { parseLocal } from '../../domain/time'
import { localClock } from '../../domain/validateFields'
import { validateWorkspace } from '../../domain/validateWorkspace'
import { reviewedAttributes } from '../../recognition/regions/attributes'
import { battleKeys, worksheetZone, type Inputs } from './form'

// Read the previous backup's OCR form without rewriting the original source.
// Native overrides, including explicit clears, always take precedence.
function unpack(id: string, value: string): unknown[] {
  try {
    validateWorkspace([{ id, value }])
    const content: unknown = JSON.parse(value)
    if (Array.isArray(content)) return content
  } catch {
    // A damaged optional draft must not be promoted to measurement evidence.
  }
  return []
}

function activeClock(stamp: string, proof: string, observedAt?: string) {
  // validateWorkspace has already checked the header for partially typed years.
  let time = stamp
  try {
    localClock(stamp)
  } catch {
    time = proof.split('\n', 2)[1]?.split(' · ')[1]
  }
  try {
    if (observedAt && parseLocal(observedAt, worksheetZone).timestamp !== localClock(time))
      return
  } catch {
    // Keep the proof visible while the player completes the date field.
  }
  return time
}

export function recoverDraft(f: Inputs): Inputs {
  const recovered: Inputs = {}
  if (f['ocr.observation'] && f.screenshotText === undefined) {
    const [stamp, proof, player] = unpack('ocr.observation', f['ocr.observation'])
    const time =
      typeof stamp === 'string' &&
      typeof proof === 'string' &&
      activeClock(stamp, proof, f.observedAt)
    if (time && typeof proof === 'string') {
      recovered.screenshotText = proof
      recovered.captureTime = time
      if (player && typeof player === 'object') {
        for (const [k, value] of Object.entries(player)) {
          if (battleKeys.some((key) => key === k) && typeof value === 'string')
            recovered[k] = value
        }
      }
    }
  }
  for (const key of attributes) {
    const id = 'ocr.' + key
    if (!f[id] || f['proof.' + key] !== undefined) continue
    const values = unpack(id, f[id])
    const readings: { label: string; value: string; file: string }[] = []
    for (const row of values) {
      if (!Array.isArray(row)) continue
      const [label, amount, file]: unknown[] = row
      if (typeof label === 'string' && typeof amount === 'string' && typeof file === 'string') {
        readings.push({ label, value: amount, file })
      }
    }
    const proof = reviewedAttributes(readings).evidence[key]
    if (proof && proof.value === f['current.' + key]) {
      recovered['proof.' + key] = proof.text
      recovered['proofValue.' + key] = proof.value
    }
  }
  return { ...recovered, ...f }
}
