import type { Battle } from '../../domain/model'
import { displayRealm, realmNames, stageNames } from '../skins/catalog'

export function RealmField({
  value,
  onChange,
}: {
  value: string
  onChange: (value: string) => void
}) {
  const shown = displayRealm(value)
  const special = shown.startsWith('遗忘次元 · ')
  const root = special ? '遗忘次元' : shown
  const stage = special ? shown.slice('遗忘次元 · '.length) : ''
  return (
    <>
      <label>
        秘境
        <select value={root} onChange={(event) => onChange(event.target.value)}>
          <option value="">未记录</option>
          {root && !realmNames.includes(root) && <option>{root}</option>}
          {realmNames.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      {root === '遗忘次元' && (
        <label>
          遗忘次元阶段
          <select
            value={stage}
            onChange={(event) =>
              onChange(event.target.value ? '遗忘次元 · ' + event.target.value : '遗忘次元')
            }
          >
            <option value="">未记录</option>
            {stage && !stageNames.includes(stage) && <option>{stage}</option>}
            {stageNames.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
      )}
    </>
  )
}

interface Props {
  battle: Battle
  onChange: (key: keyof Battle, value: string) => void
}
export function BattleFields({ battle, onChange }: Props) {
  return (
    <div className="grid">
      <label>
        玩家名
        <input
          autoComplete="off"
          value={battle.playerName ?? ''}
          maxLength={256}
          onChange={(event) => onChange('playerName', event.target.value)}
        />
      </label>
      <label>
        玩家 ID
        <input
          inputMode="numeric"
          autoComplete="off"
          value={battle.playerId ?? ''}
          maxLength={256}
          onChange={(event) => onChange('playerId', event.target.value)}
        />
      </label>
      <RealmField
        value={battle.observedRealm ?? ''}
        onChange={(value) => onChange('observedRealm', value)}
      />
      <label>
        关卡层数
        <input
          inputMode="numeric"
          value={battle.stageFloor ?? ''}
          maxLength={256}
          onChange={(event) => onChange('stageFloor', event.target.value)}
        />
      </label>
      <label>
        经验修正（%）
        <input
          value={battle.experienceCorrectionPercent ?? ''}
          maxLength={256}
          onChange={(event) => onChange('experienceCorrectionPercent', event.target.value)}
        />
      </label>
    </div>
  )
}
