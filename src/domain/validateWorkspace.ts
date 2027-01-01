import { attributes, type Archive } from './model'
import { powerUnits } from './power'
import {
  check,
  experienceUnits,
  json,
  list,
  localClock,
  object,
  text,
  unique,
  zone,
} from './validateFields'

// Published .2 keys are grouped for merge only. Native drafts use their own names.
const battle = [
  'playerId',
  'playerName',
  'stageFloor',
  'observedRealm',
  'experienceCorrectionPercent',
]
const custom = [
  'mode',
  'manualRate',
  'windowHours',
  'minSpanHours',
  'minPairMinutes',
  'staleHours',
  'highRiskHours',
  'highRiskLevelFactor',
]
const families: Record<string, readonly string[]> = {
  current: attributes,
  target: attributes,
  ocr: [...attributes, 'observation'],
  measured: ['level', 'target', 'previous', 'minutes'],
  plan: [
    ...attributes,
    'common',
    'individual',
    'policy',
    'cost',
    'payout',
    'objective',
    'horizonPreset',
    'customDays',
    'overhead',
    'limited',
    'windowStart',
    'windowEnd',
    'intervals',
    'fallback',
  ],
  rounds: ['schedule', 'growth', 'horizon', 'wait', 'duration', 'pause', 'rate'],
  prediction: ['kind', 'level', 'power', 'unit', 'hours', 'at', 'timeInput', ...custom],
  entry: [
    'kind',
    'route',
    'id',
    'existing',
    'reset',
    'revision',
    'zone',
    'zoneOverride',
    'autoTime',
    'position',
    'instant',
    'day',
    'dayOnly',
    'offset',
    'level',
    ...battle,
    'name',
    'finalLevel',
    'amount',
    'rebirthId',
    'panelSourceId',
    'panelSourceAt',
    'beforeSettlement',
    'afterSettlement',
    'afterPurchase',
    'observedBalance',
    'bonus',
    'note',
  ],
  'entry.before': attributes,
  'entry.after': attributes,
  overview: [
    'settlementEvent',
    'settlementAmount',
    'settlementUnit',
    'scope',
    'tutorial',
    'backupHint',
    'hourly',
    'aligned',
    'compareRounds',
    'compareBase',
    'compareHour',
  ],
  filter: ['kind', 'day', 'cycle'],
  import: ['raw', 'fileName', 'format', 'zone', 'realm'],
  guides: ['query', 'category'],
  settings: ['mode', 'skin'],
}
const forecast = [
  'level',
  'experiencePerMinute',
  'experienceUnit',
  'rebirthAt',
  'observedAt',
  'levelOverride',
]
const groups = new Map(forecast.map((name) => [name, 'forecast']))
for (const [family, fields] of Object.entries(families)) {
  const group = ['ocr', 'current', 'target'].includes(family)
    ? 'forecast'
    : family.split('.')[0]
  for (const field of fields) groups.set(family + '.' + field, group)
}
export function workspaceGroup(id: string): string {
  const group = groups.get(id)
  check(group, '旧备份含未识别的页面字段。')
  return group
}

const customKeys = new Set(custom.map((field) => 'prediction.' + field))
export function normalizeLegacyWorkspace(workspace: unknown): Archive['workspace'] {
  list(workspace)
  return workspace.map((item) => {
    object(item, ['id', 'value'])
    const { id, value } = item
    text(id, '页面字段')
    if (typeof value === 'string') return { id, value }
    check(customKeys.has(id), '页面草稿需要文本。')
    // Preserve a damaged scenario input visibly, without losing sibling goals.
    const old = typeof value === 'object' ? JSON.stringify(value) : String(value)
    return { id, value: '旧参数格式无效（' + old + '）' }
  })
}

const binary = ['0', '1']
const units = ['', ...powerUnits]
const choices: Record<string, readonly string[]> = {
  experienceUnit: experienceUnits,
  'entry.kind': ['level', 'rebirth', 'upgrade', 'realm', 'talent', 'version'],
  'entry.dayOnly': binary,
  'entry.autoTime': binary,
  'plan.cost': ['workbook', 'receipt'],
  'plan.policy': ['stats', 'priority', 'all'],
  'plan.payout': ['cube', 'paired', 'unknown'],
  'plan.horizonPreset': ['7', '30', '90', 'custom'],
  'plan.individual': binary,
  'plan.limited': binary,
  'plan.objective': ['target', 'deadline'],
  'rounds.growth': ['current_rate', 'historical', 'manual'],
  'rounds.schedule': ['historical', 'fixed'],
  'prediction.kind': ['level', 'time', 'power'],
  'prediction.unit': units,
  'prediction.timeInput': ['at', 'hours'],
  'overview.scope': ['all', 'current'],
  'overview.settlementUnit': units,
  'overview.hourly': binary,
  'overview.aligned': binary,
  'overview.tutorial': ['done'],
  'overview.backupHint': ['dismissed'],
  'import.format': ['csv', 'txt'],
  'import.realm': binary,
  'settings.mode': ['empty', 'merge'],
  'settings.skin': [
    'realm',
    'default',
    'threshold',
    'cascade',
    'crescent',
    'vortex',
    'prism',
    'glacier',
    'calamity',
    'forgotten',
    'eclipse',
    ...['ability', 'void'].flatMap((name) => [1, 2, 3, 4, 5].map((i) => name + '-' + i)),
  ],
}

function observationDraft(content: string) {
  check(content.length <= 32768, '战斗截图草稿过长。')
  const pair = json(content)
  list(pair)
  check(pair.length === 2 || pair.length === 3, '请核对战斗截图草稿。')
  const [stamp, proof, details] = pair
  text(stamp, '截图时间')
  text(proof, '截图原文')
  if (details !== undefined) {
    object(details, battle)
    for (const item of Object.values(details))
      check(typeof item === 'string' && item.length <= 256, '战斗截图字段无效。')
  }
  try {
    localClock(stamp)
    return
  } catch {
    // Old datetime-local drafts sometimes kept the partially edited year.
    // Only recover these when the original screenshot header proves the clock.
    const match = /^(\d{4,6})(-\d\d-(\d\d)T\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?)$/.exec(stamp)
    check(
      match &&
        Number(match[1]) > 0 &&
        new Date('+' + match[1].padStart(6, '0') + match[2] + 'Z').getUTCDate() ===
          Number(match[3]),
      '截图草稿的日期无效。',
    )
    const [, heading, label] = proof.split('\n')
    const clock = /^(?:图片拍摄或创建时间|图片修改时间|文件修改时间|上传时间) · (.+)$/.exec(
      heading ?? '',
    )
    check(label === '识别原文' && clock, '缺少可核对的原始截图时间。')
    localClock(clock[1])
  }
}

const simpleLabels: Record<string, string> = {
  'ocr.attack': '攻击力',
  'ocr.exp': '经验加成',
  'ocr.other': '生命值',
}
function attributeDraft(id: string, content: string) {
  const error = '请核对属性截图中的来源、属性和原值。'
  check(content.length <= 2048, error)
  const rows = json(content)
  list(rows)
  const count = id === 'ocr.bonus' ? 2 : id === 'ocr.crit' ? 3 : 1
  check(rows.length === count, error)
  const amounts = new Map<string, bigint>()
  for (const row of rows) {
    list(row)
    const [name, value, file] = row
    text(name, '属性名')
    text(value, '截图读数')
    text(file, '文件名')
    check(
      row.length === 3 &&
        file.length <= 255 &&
        !/\p{C}/u.test(file) &&
        value.length <= 64 &&
        /^(?:\d+|\d{1,3}(?:,\d{3})+)\.\d{2}$/.test(value.trim()),
      error,
    )
    amounts.set(name, BigInt(value.trim().replace(/[.,]/g, '')))
  }
  if (count === 1) {
    const amount = amounts.get(simpleLabels[id])
    check(amount !== undefined && amount % 100n === 0n, error)
    return
  }
  const magic = amounts.get('法术加成'),
    physical = amounts.get('物理加成')
  check(magic !== undefined && physical !== undefined, error)
  if (count === 2) check((magic > physical ? magic : physical) % 125n === 0n, error)
  else {
    const crit = amounts.get(magic > physical ? '法术暴击伤害' : '物理暴击伤害')
    check(physical !== magic && crit !== undefined && crit % 100n === 0n, error)
  }
}

export function validateWorkspace(workspace: Archive['workspace']) {
  const ids = new Set<string>()
  for (const { id, value } of workspace) {
    unique(ids, id)
    workspaceGroup(id)
    check(!choices[id] || choices[id].includes(value), '请核对旧备份的页面选项「' + id + '」。')
    if (id === 'entry.zone' || (id === 'entry.zoneOverride' && value)) zone(value)
    if (id === 'entry.revision' || id === 'overview.compareHour')
      check(
        /^\d+$/.test(value) && Number.isSafeInteger(Number(value)),
        '页面版本或对照小时无效。',
      )
    if (id === 'overview.compareRounds') {
      const rounds = json(value)
      list(rounds)
      check(
        rounds.every((name) => typeof name === 'string'),
        '对比轮次需要编号列表。',
      )
    }
    if (id === 'ocr.observation') observationDraft(value)
    else if (id.startsWith('ocr.')) attributeDraft(id, value)
  }
}
