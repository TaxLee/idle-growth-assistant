const durations = [6, 12, 24, 48, 120, 240]

export function horizonHours(value: string | undefined) {
  const hours = Number(value)
  return durations.includes(hours) ? hours : 24
}

export function horizonLabel(hours: number) {
  return hours <= 24 ? hours + ' 小时' : hours / 24 + ' 天'
}

interface Props {
  hours: number
  choose: (hours: number) => void
  label: string
}
export function Horizon({ hours, choose, label }: Props) {
  return (
    <div className="segmented ov-horizons" role="group" aria-label={label}>
      {durations.map((h) => (
        <button key={h} type="button" aria-pressed={h === hours} onClick={() => choose(h)}>
          {horizonLabel(h)}
        </button>
      ))}
    </div>
  )
}
