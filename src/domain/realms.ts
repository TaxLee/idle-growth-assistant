export const realmNames: readonly string[] = [
  '次元I',
  '次元II',
  '次元III',
  '混沌次元',
  '次元IV',
  '停滞次元',
  '灾厄次元',
  '遗忘次元',
  '湮灭次元',
]

export const forgottenRealm = '遗忘次元'
export const forgottenStages = ['异能', '虚无'].flatMap((group) =>
  ['I', 'II', 'III', 'IV', 'V'].map((rank) => group + ' ' + rank),
)

export function realmParts(name: string) {
  const canonical = name === '未知次元' ? '湮灭次元' : name
  const stage = forgottenStages.find(
    (s) =>
      canonical === forgottenRealm + ' · ' + s ||
      s.replaceAll(' ', '') === canonical.replaceAll(' ', ''),
  )
  return stage
    ? { parent: forgottenRealm, stage }
    : { parent: canonical, stage: '' }
}

export function canonicalRealmName(name: string) {
  const { parent, stage } = realmParts(name)
  return stage ? parent + ' · ' + stage : parent
}
