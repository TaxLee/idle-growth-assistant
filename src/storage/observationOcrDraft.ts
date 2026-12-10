import { workbookInstant } from '../domain/calculatorMeasurement'

export function parseObservationOcrDraft(serialized: string | undefined) {
  if (!serialized || serialized.length > 32768) return
  try {
    const draft: unknown = JSON.parse(serialized)
    if (!Array.isArray(draft) || draft.length !== 2) return
    const [at, text]: unknown[] = draft
    if (typeof at !== 'string' || typeof text !== 'string' || !text.trim())
      return
    workbookInstant(at)
    return { at, text }
  } catch {
    return
  }
}
