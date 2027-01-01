export type Skin = Readonly<{
  id: string
  name: string
  realm: string
  accent: string
  sky: string
}>

function palette(id: string, name: string, accent: string, sky: string): Skin {
  return { id, name, realm: name, accent, sky }
}

// IDs are the published settings.skin values used in exchanged archives.
export const realms = [
  palette('threshold', '次元I', '#586527', '#efcc85'),
  palette('cascade', '次元II', '#006963', '#81decf'),
  palette('crescent', '次元III', '#384a94', '#acbaf8'),
  palette('vortex', '混沌次元', '#7c388c', '#e5a9e7'),
  palette('prism', '次元IV', '#97481b', '#f8bd77'),
  palette('glacier', '停滞次元', '#22617e', '#b1ebfb'),
  palette('calamity', '灾厄次元', '#a53620', '#ffac86'),
  palette('forgotten', '遗忘次元', '#644996', '#d8bde8'),
  palette('eclipse', '湮灭次元', '#3e5064', '#bdc9d2'),
] as const

const ranks = ['I', 'II', 'III', 'IV', 'V']
function stagesFor(group: '异能' | '虚无', colors: [string, string][]): Skin[] {
  const prefix = group === '异能' ? 'ability' : 'void'
  return colors.map(([accent, sky], i) => {
    const name = group + ' ' + ranks[i]
    return {
      ...palette(prefix + '-' + (i + 1), name, accent, sky),
      realm: '遗忘次元 · ' + name,
    }
  })
}

export const stages = [
  ...stagesFor('异能', [
    ['#006879', '#8be6f4'],
    ['#095f99', '#9ecaf8'],
    ['#3154b5', '#b7ccff'],
    ['#5048ab', '#c4beff'],
    ['#723b9d', '#e5befb'],
  ]),
  ...stagesFor('虚无', [
    ['#893578', '#e4a7d3'],
    ['#922e61', '#f2a4c8'],
    ['#a12751', '#fb96b1'],
    ['#a5263b', '#ff9d91'],
    ['#951c28', '#ff8c65'],
  ]),
]
export const catalog: readonly Skin[] = [...realms, ...stages]
export const realmNames: readonly string[] = realms.map((s) => s.name)
export const stageNames: readonly string[] = stages.map((s) => s.name)
export const realmOptions: readonly string[] = catalog.map((s) => s.realm)

function key(raw: string) {
  return raw.normalize('NFKC').replace(/\s/g, '')
}

const byName = new Map<string, Skin>()
for (const skin of catalog) {
  byName.set(key(skin.realm), skin)
  byName.set(key(skin.name), skin)
}

export function skinForRealm(raw?: string): Skin | undefined {
  if (!raw) return
  const name = key(raw)
  if (name === '未知次元') return byName.get('湮灭次元')
  if (name === '遗忘IV') return byName.get('遗忘次元')
  return byName.get(name)
}

// A historical name can select a palette without rewriting the saved event.
export function displayRealm(raw: string): string {
  if (key(raw) === '遗忘IV') return raw
  return skinForRealm(raw)?.realm ?? raw
}
