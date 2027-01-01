import { useState } from 'react'
import { useApp } from '../../app/context'
import { download, problem } from '../../app/files'
import {
  attributes,
  type Fact,
  type Observation,
  type Origin,
  type Source,
} from '../../domain/model'
import { cube, grouped } from '../../domain/power'
import { displayTime, formatLocal } from '../../domain/time'
import { fields } from '../../domain/workbook'
import { TransactionEvidence } from '../ledger'
import { displayRealm } from '../skins/catalog'
import { caption, sources } from './list'

function Readings({ row }: { row: Observation }) {
  const reading = row.calculator ?? row.calculatorReading
  const player = [row.playerName, row.playerId && 'ID ' + row.playerId]
    .filter(Boolean)
    .join(' · ')
  const battle = [
    row.observedRealm && displayRealm(row.observedRealm),
    row.stageFloor && '第 ' + row.stageFloor + ' 层',
    row.experienceCorrectionPercent && '经验修正 ' + row.experienceCorrectionPercent + '%',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <>
      <p>理论神力原值 {cube(row.level).toString()}</p>
      {row.confirmedFinalLevel !== undefined && (
        <p>
          转生前等级{' '}
          {row.confirmedFinalLevel
            ? grouped(row.confirmedFinalLevel) + ' 级（已记录）'
            : '已跳过'}
        </p>
      )}
      {player && <p>玩家 {player}</p>}
      {battle && <p>{battle}</p>}
      {reading?.experiencePerMinute && (
        <p>
          每分钟经验 {reading.experiencePerMinute} {reading.experienceUnit}
        </p>
      )}
      {reading?.rebirthAt && (
        <p>计算器转生时间 {reading.rebirthAt.replace('T', ' ')}（北京时间）</p>
      )}
      {row.calculator && (
        <p>
          计算器快照 {row.calculator.observedAt.replace('T', ' ')}（北京时间） ·{' '}
          {row.calculator.level} 级
        </p>
      )}
      {(row.observedPanel || row.calculator) && (
        <p>
          面板原值 ·{' '}
          {attributes
            .map((key, i) => {
              const raw = row.observedPanel?.[key] ?? row.calculator?.current[i]
              return raw === undefined ? '' : fields[key] + ' ' + raw
            })
            .filter(Boolean)
            .join('、')}
        </p>
      )}
      {row.observedBalanceRaw !== undefined && <p>持有神力原值 {row.observedBalanceRaw}</p>}
      {(row.screenshotText || row.battleScreenshotText || row.attributeOcr) && (
        <details>
          <summary>查看识别原文</summary>
          {row.screenshotText && <pre>{row.screenshotText}</pre>}
          {row.battleScreenshotText && <pre>{row.battleScreenshotText}</pre>}
          {attributes.map(
            (key) =>
              row.attributeOcr?.[key] && (
                <p key={key}>
                  {fields[key]} · {row.attributeOcr[key]?.text}
                </p>
              ),
          )}
        </details>
      )}
    </>
  )
}

function Version({ row, past = false }: { row: Fact; past?: boolean }) {
  const { data } = useApp()
  return (
    <div className="records-evidence small wrap">
      <p>
        {displayTime(row.time)} · {row.time.timeZone} · 顺序值 {row.sequence}
      </p>
      {row.note && <p className="records-note">备注 {row.note}</p>}
      {'level' in row ? (
        <Readings row={row} />
      ) : (
        <>
          {row.type === 'talent_change' && row.expBonusDisplay && (
            <p>经验加成显示值 {row.expBonusDisplay}</p>
          )}
          <TransactionEvidence event={row} balances={past ? [] : data.balances} />
        </>
      )}
    </div>
  )
}

function SourceLine({ source, line, label }: { source: Source; line: number; label: string }) {
  const [failure, setFailure] = useState('')
  const description = (source.fileName || '粘贴文本') + ' · 第 ' + line + ' 行'
  function exportRaw() {
    try {
      download(
        '导入原文-' + source.format.toUpperCase() + '.txt',
        source.rawText,
        'text/plain;charset=utf-8',
      )
      setFailure('')
    } catch (error) {
      setFailure(problem(error))
    }
  }
  return (
    <div className="actions">
      <p>
        {label} · {description}
      </p>
      <button
        type="button"
        className="small"
        onClick={exportRaw}
        aria-label={'下载原文 · ' + description}
      >
        下载原文
      </button>
      {failure && (
        <p className="error" role="alert">
          {failure}
        </p>
      )}
    </div>
  )
}

function Provenance({
  row,
}: {
  row: Pick<Origin, 'id' | 'source' | 'sourceFileId' | 'sourceLine'>
}) {
  const { data } = useApp()
  const primary = row.sourceFileId
    ? data.sources.find((s) => s.id === row.sourceFileId)
    : undefined
  const label = '来源 · ' + sources[row.source]
  return (
    <>
      {primary && row.sourceLine ? (
        <SourceLine source={primary} line={row.sourceLine} label={label} />
      ) : (
        <p>{label}</p>
      )}
      {data.sources.map((source) =>
        source.matches
          ?.filter(
            ({ recordId, line }) =>
              recordId === row.id && !(source === primary && line === row.sourceLine),
          )
          .map(({ line }) => (
            <SourceLine
              key={source.id + ':' + line}
              source={source}
              line={line}
              label="对应原文"
            />
          )),
      )}
    </>
  )
}

export function Evidence({ row }: { row: Fact }) {
  const { data } = useApp()
  const zone = data.settings.timeZone
  return (
    <div className="records-evidence small wrap">
      <Provenance row={row} />
      {row.firstKnownAt !== undefined && (
        <p>
          首次录入 {formatLocal(row.firstKnownAt, zone).replace('T', ' ')} · {zone}
        </p>
      )}
      <Version row={row} />
      {row.revisions && (
        <div className="records-evidence">
          <strong>修订历史 · {row.revisions.length} 次</strong>
          {row.revisions
            .map(({ row: prior, until }, i) => (
              <div className="subtle" key={i}>
                <strong>
                  第 {i + 1} 版 · {caption(prior)}
                </strong>
                <p>修订于 {formatLocal(until, zone).replace('T', ' ')}</p>
                <Version row={prior} past />
              </div>
            ))
            .reverse()}
        </div>
      )}
    </div>
  )
}

export function Deleted() {
  const { data } = useApp()
  const [count, setCount] = useState(10)
  const [open, setOpen] = useState(false)
  if (!data.deletions.length) return null
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>已删除的记录 · {data.deletions.length} 条</summary>
      {open && (
        <div className="records-extra stack">
          {data.deletions
            .slice(-count)
            .reverse()
            .map((entry) => (
              <details key={entry.id}>
                <summary>
                  {entry.row ? caption(entry.row) : sources[entry.source]} ·{' '}
                  {entry.deletedAt === undefined
                    ? '仅有删除标记'
                    : formatLocal(entry.deletedAt, data.settings.timeZone).replace('T', ' ') +
                      ' 删除'}
                </summary>
                {entry.row ? (
                  <Evidence row={entry.row} />
                ) : (
                  <>
                    <p>原编号 {entry.id}</p>
                    <Provenance row={entry} />
                  </>
                )}
              </details>
            ))}
          {data.deletions.length > count && (
            <button type="button" onClick={() => setCount(count + 10)}>
              查看更多删除记录
            </button>
          )}
        </div>
      )}
    </details>
  )
}
