import { panelFields, type AttributePanel } from '../../domain/history'
import { wallTime } from '../../domain/historyTime'
import { attributeNames } from '../../domain/workbookScenario'
import { floorStat, type Simulation } from '../../forecast/schedule'
import { dayMs } from '../../forecast/rates'

export function stamp(at: number, zone: string) {
  return (
    wallTime(at, zone).replace('T', ' ') +
    (at % 1000 ? '.' + new Date(at).toISOString().slice(20, 23) : '')
  )
}
export function panelText(p: AttributePanel) {
  return panelFields
    .map((k, i) => attributeNames[i] + ' ' + (p[k] ?? '未记'))
    .join(' · ')
}
export function duration(ms: number) {
  if (ms === 0) return '0 小时'
  return ms % dayMs === 0
    ? ms / dayMs + ' 天'
    : (ms / 3600000).toLocaleString('zh-CN', { maximumFractionDigits: 4 }) +
        ' 小时'
}
export function planScore(p: Simulation, anchor: number, target: boolean) {
  if (p.status === 'illegal') return '时段不可执行'
  if (target && p.reachedAt !== undefined)
    return duration(p.reachedAt - anchor) + '达标'
  if (p.status === 'unsupported') return '有待补实测的轮次'
  if (target) return '期限内未达标'
  return '最低项 ' + floorStat(p.panel) + ' 点'
}
