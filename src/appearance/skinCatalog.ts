function skin(name: string, id: string, accent: string, light: string) {
  return { name, id, accent, light }
}

export const realms = [
  skin('次元I', 'threshold', '#67571f', '#efe5bd'),
  skin('次元II', 'cascade', '#146855', '#c7e9d9'),
  skin('次元III', 'crescent', '#3e5197', '#d4def7'),
  skin('混沌次元', 'vortex', '#783d88', '#ecd3ed'),
  skin('次元IV', 'prism', '#934811', '#f8ddbb'),
  skin('停滞次元', 'glacier', '#16667c', '#c8eaf1'),
  skin('灾厄次元', 'calamity', '#963b30', '#f6d7c8'),
  skin('遗忘次元', 'forgotten', '#654c88', '#e5dbf1'),
  skin('湮灭次元', 'eclipse', '#4b4a48', '#dedbd6'),
]

export const stages = [
  skin('异能 I', 'ability-1', '#246679', '#d5eef0'),
  skin('异能 II', 'ability-2', '#176957', '#cee9d9'),
  skin('异能 III', 'ability-3', '#344e9a', '#d9e1fa'),
  skin('异能 IV', 'ability-4', '#514491', '#e1ddfa'),
  skin('异能 V', 'ability-5', '#763d88', '#ecd9f3'),
  skin('虚无 I', 'void-1', '#833763', '#f2d5e7'),
  skin('虚无 II', 'void-2', '#932f47', '#f5d6dc'),
  skin('虚无 III', 'void-3', '#8a451f', '#f7ddc7'),
  skin('虚无 IV', 'void-4', '#9b3327', '#f6d5c8'),
  skin('虚无 V', 'void-5', '#77263c', '#edd1d6'),
]

export const defaultSkinPreference = 'realm'

export const skinPreferences = [
  'default',
  'realm',
  ...[...realms, ...stages].map((skin) => skin.id),
]
