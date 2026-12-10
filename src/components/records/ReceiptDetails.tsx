import { panelFields, type HistoryEvent } from '../../domain/history'
import { attributeNames } from '../../domain/workbookScenario'
import { balancePhases, phaseNames } from '../../domain/rebirthLedger'
import { displayTime, type Snapshot } from './recordForm'

type Receipt = Extract<HistoryEvent, { type: 'rebirth' | 'upgrade' }>
function PanelValues({ event }: { event: Receipt }) {
  if (event.type === 'rebirth') return null
  return (
    <>
      {(['before', 'after'] as const).map(
        (side) =>
          event[side] && (
            <p key={side}>
              {side === 'before' ? '购买前面板' : '购买后面板'} ·{' '}
              {panelFields
                .flatMap((key, i) => {
                  const value = event[side]?.[key]
                  return value === undefined
                    ? []
                    : [attributeNames[i] + ' ' + value]
                })
                .join('、')}
            </p>
          ),
      )}
    </>
  )
}

export function ReceiptDetails({
  event,
  history,
  issues,
}: {
  event: Receipt
  history: Snapshot
  issues?: readonly string[]
}) {
  const zone = history.settings.timeZone
  const phases = balancePhases(event)
  const readings = history.balances
    .filter((b) => b.eventId === event.id)
    .sort((a, b) => phases.indexOf(a.phase) - phases.indexOf(b.phase))
  const parent =
    event.type === 'upgrade' &&
    history.events.find((e) => e.id === event.rebirthId)
  const purchases =
    event.type === 'rebirth'
      ? history.events
          .filter(
            (e): e is Extract<HistoryEvent, { type: 'upgrade' }> =>
              e.type === 'upgrade' && e.rebirthId === event.id,
          )
          .sort((a, b) =>
            a.time.precision === 'date' || b.time.precision === 'date'
              ? 0
              : a.time.timestamp - b.time.timestamp || a.sequence - b.sequence,
          )
      : []
  return (
    <div className="text-sm wrap-anywhere">
      <PanelValues event={event} />
      {readings.map((b) => {
        const raw = b.versions.at(-1)?.powerRaw
        return raw == null ? null : (
          <p key={b.id}>
            {phaseNames[b.phase]} {raw} 原始神力
          </p>
        )
      })}
      {issues?.map((note) => (
        <p className="text-amber-200" key={note}>
          待核对 · {note}
        </p>
      ))}
      {parent && <p>关联转生 · {displayTime(parent, zone)}</p>}
      {event.type === 'upgrade' && !parent && <p>独立购买</p>}
      {purchases.map((p) => (
        <p key={p.id}>
          {p.upgradeName} · {displayTime(p, zone)}
        </p>
      ))}
    </div>
  )
}
