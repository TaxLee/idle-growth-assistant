import { useWorkspace } from '../app/useWorkspace'
import { guides } from '../guides/articles'

export function GuidesPage() {
  const { values, write } = useWorkspace()
  const query = values['guides.query'] ?? ''
  const category = values['guides.category'] ?? ''
  const items = guides.filter(
    (g) =>
      (!category || g.category === category) &&
      (g.title + g.body + g.category).includes(query.trim()),
  )
  return (
    <div className="history-page">
      <h1>攻略</h1>
      <section className="mist-cool-panel history-panel" aria-label="检索攻略">
        <div className="grid gap-x-3 sm:grid-cols-2">
          <label>
            搜索攻略
            <input
              type="search"
              value={query}
              onChange={(e) => write({ 'guides.query': e.target.value })}
            />
          </label>
          <label>
            分类
            <select
              value={category}
              onChange={(e) => write({ 'guides.category': e.target.value })}
            >
              <option value="">全部分类</option>
              {guides.map((g) => (
                <option key={g.id}>{g.category}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="guide-list divide-y divide-slate-800">
          {items.map((g) => (
            <details key={g.id}>
              <summary>{g.title}</summary>
              <p className="leading-relaxed">{g.body}</p>
            </details>
          ))}
        </div>
        {!items.length && (
          <p role="status">未找到匹配攻略，请更换关键词或分类。</p>
        )}
      </section>
    </div>
  )
}
