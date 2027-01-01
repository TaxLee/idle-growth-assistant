import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { useApp } from '../app/context'
import Ledger from './ledger'
import { GrowthReport } from './overview/GrowthReport'
import { Editor } from './records/Editor'
import { History } from './records/History'
import { returnLink } from './records/links'
import TextTransfer from './transfer'
import './records.css'

function Entry({ reset, saved }: { reset: () => void; saved: (id?: string) => void }) {
  const { snapshot, line, slot } = useApp()
  const [query] = useSearchParams()
  const navigate = useNavigate()
  const { hash } = useLocation()
  const [initial] = useState(() => snapshot)
  const [gap] = useState(() => line.mistakes.find((item) => item.to.id === query.get('repair')))
  const editId = query.get('edit')
  const edit = editId
    ? (initial.data.observations.find((row) => row.id === editId) ??
      initial.data.events.find((row) => row.id === editId))
    : undefined
  if (
    (query.has('slot') && query.get('slot') !== slot) ||
    (editId !== null && !edit) ||
    (query.has('repair') && !gap)
  )
    return (
      <div className="stack">
        <p role="alert" className="error">
          当前档位找不到这条记录，请核对最新历史。
        </p>
        <Link to="/records">返回记录</Link>
      </div>
    )
  if (edit && 'type' in edit && (edit.type === 'rebirth' || edit.type === 'upgrade'))
    return <Ledger editId={edit.id} />
  if (hash === '#ledger') return <Ledger />
  const add = query.get('add')
  const kind =
    edit && 'type' in edit
      ? edit.type
      : add === 'realm_change' || add === 'talent_change' || add === 'version_change'
        ? add
        : 'observation'
  function onSaved(id: string, observation: boolean) {
    const destination = returnLink(query, observation ? id : undefined, slot)
    if (destination) {
      navigate(destination, { replace: true })
      return
    }
    saved(observation ? id : undefined)
    if (query.size || hash) navigate('/records', { replace: true })
  }
  return (
    <Editor
      initial={initial}
      edit={edit}
      gap={gap}
      kind={kind}
      onReset={reset}
      onSaved={onSaved}
      onExit={() => navigate(returnLink(query) ?? '/records', { replace: true })}
    />
  )
}

export default function Records() {
  const { data, line } = useApp()
  const { hash, search } = useLocation()
  const [query] = useSearchParams()
  const [list, setList] = useState({ search: '', page: 1 })
  const [receipt, saved] = useState<string>()
  const [session, reset] = useState(0)
  const id = query.get('edit')
  const focused = query.has('record')
  const ledger =
    hash === '#ledger' ||
    data.events.some((e) => e.id === id && (e.type === 'rebirth' || e.type === 'upgrade'))
  const transfer = hash === '#import'
  const full =
    !ledger &&
    !transfer &&
    (focused || hash === '#history' || hash === '#decline' || query.has('decline'))
  const destination = returnLink(query)
  const back = full && !destination?.endsWith('#history') && destination
  const historyTarget = destination?.endsWith('#history') ? destination : '/records#history'
  const sections = [
    { name: '记录等级', to: '/records', active: !ledger && !transfer && !full && !search },
    {
      name: focused ? '返回历史列表' : '全部历史',
      to: historyTarget,
      active: full && !focused,
    },
    { name: '转生与购买', to: '/records#ledger', active: ledger },
    { name: '导入与导出', to: '/records#import', active: transfer },
  ]
  useEffect(() => {
    if (hash === '#decline' || query.has('decline')) return
    const target = hash.slice(1) || (query.has('record') ? 'history' : search ? 'entry' : '')
    if (!target) return
    const section = document.getElementById(target)
    if (!section) return
    if (!section.contains(document.activeElement)) {
      section.tabIndex = -1
      section.focus({ preventScroll: true })
    }
    const top =
      full || transfer || hash === '#ledger' ? section.closest('.records-page') : section
    top?.scrollIntoView?.({ block: 'start' })
  }, [search, hash, query, full, transfer])
  return (
    <div className="stack records-page">
      <h1 className="sr-only" tabIndex={-1}>
        记录
      </h1>
      <nav className="records-tabs" aria-label="记录与历史">
        {sections.map(({ name, to, active }) =>
          active ? (
            <span key={to} aria-current="location">
              {name}
            </span>
          ) : (
            <Link key={to} to={to}>
              {name}
            </Link>
          ),
        )}
      </nav>
      {back && (
        <Link className="small" to={back}>
          {back.startsWith('/forecast')
            ? '返回预测'
            : back === '/overview'
              ? '返回概览'
              : '返回计算器'}
        </Link>
      )}
      {transfer && (
        <div id="import">
          <TextTransfer />
        </div>
      )}
      <div className={full || ledger || transfer ? 'stack' : 'records-layout'}>
        {!full && !transfer && (
          <div className="stack">
            <Entry
              key={search + '|' + hash + '|' + session}
              reset={() => reset((n) => n + 1)}
              saved={saved}
            />
            {receipt &&
              !ledger &&
              !search &&
              data.observations.some((row) => row.id === receipt) && (
                <GrowthReport key={receipt} recordId={receipt} />
              )}
          </div>
        )}
        {ledger || transfer ? (
          (line.mixedPlayers || line.mistakes.length > 0) && (
            <div className="row small">
              {line.mixedPlayers && <span className="error">玩家 ID 不一致</span>}
              {line.mistakes.length > 0 && (
                <Link to="/records#decline">{line.mistakes.length} 次下降待核对</Link>
              )}
            </div>
          )
        ) : (
          <History recent={!full} listState={list} set={setList} />
        )}
      </div>
    </div>
  )
}
