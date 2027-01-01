import type { Slot } from '../../domain/model'

const forecastPages = ['query', 'schedule', 'rounds', 'custom', 'attributes']
export function returnLink(query: URLSearchParams, id?: string, slot?: Slot) {
  const from = query.get('from')
  if (from === 'history') {
    const origin = query.get('origin')
    if (!origin || !['overview', 'forecast', 'calculator'].includes(origin))
      return '/records#history'
    const back = new URLSearchParams({ from: origin })
    const view = query.get('view')
    if (origin === 'forecast' && view && forecastPages.includes(view)) back.set('view', view)
    return '/records?' + back.toString() + '#history'
  }
  if (from === 'overview') {
    return id && slot
      ? '/overview?record=' + encodeURIComponent(id) + '&slot=' + slot
      : '/overview'
  }
  if (from === 'calculator') return '/calculator'
  if (from === 'forecast') {
    const view = query.get('view')
    return view && forecastPages.includes(view) ? '/forecast?view=' + view : '/forecast'
  }
}

export function recordLink(
  query: URLSearchParams,
  slot: Slot,
  params: Record<string, string> = {},
) {
  const value = new URLSearchParams(params)
  for (const key of ['from', 'view']) {
    const prior = query.get(key)
    if (!prior) continue
    if (key === 'from' && params.from === 'history' && prior !== 'history')
      value.set('origin', prior)
    else if (!value.has(key)) value.set(key, prior)
  }
  if (value.has('repair') || value.has('edit') || value.has('record') || value.has('decline'))
    value.set('slot', slot)
  return '/records' + (value.size ? '?' + value.toString() : '')
}
