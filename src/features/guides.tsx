import { useRef } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useFields } from '../app/context'
import { Card, Icon } from '../ui/shared'
import { articles, categories, matching, type Article } from './guides/catalog'
import './guides.css'

function ArticleText({ article }: { article: Article }) {
  return (
    <div className="guide-text">
      <p>{article.body}</p>
      <Link className="button" to={article.to}>
        {article.action} <Icon name="arrow-right" />
      </Link>
    </div>
  )
}

function Catalogue() {
  const { fields, set, patch, conflict, reload } = useFields('guides')
  const search = useRef<HTMLInputElement>(null)
  const query = fields.query ?? ''
  const category = categories.includes(fields.category) ? fields.category : ''
  const items = matching(query, category)
  function filterBy(word: string) {
    patch({ query: word, category: '' })
    search.current?.focus()
  }
  return (
    <div className="guide-layout">
      <h1 className="sr-only" tabIndex={-1}>
        攻略
      </h1>
      <section aria-label="检索攻略" className="stack guide-search">
        <div className="guide-fields">
          <label>
            <span className="sr-only">搜索攻略</span>
            <input
              type="search"
              placeholder="搜索攻略"
              value={query}
              ref={search}
              onChange={(event) => set('query', event.target.value)}
            />
          </label>
          <label>
            <span className="sr-only">分类</span>
            <select value={category} onChange={(event) => set('category', event.target.value)}>
              <option value="">全部分类</option>
              {categories.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {query || category ? (
          <div className="between guide-count">
            <p role="status" className="muted small">
              {items.length ? '找到 ' + items.length + ' 篇攻略' : '未找到匹配攻略'}
            </p>
            <button className="quiet small" onClick={() => filterBy('')}>
              清除条件
            </button>
          </div>
        ) : (
          <div className="row guide-suggestions" role="group" aria-label="常用关键词">
            {['挂机', 'OCR', '转生', '备份'].map((word) => (
              <button className="small" key={word} onClick={() => filterBy(word)}>
                {word}
              </button>
            ))}
          </div>
        )}
        {conflict && (
          <div role="alert" className="error">
            筛选条件未保存。本页仍可查阅攻略。
            <button onClick={reload}>重新读取本档条件</button>
          </div>
        )}
      </section>
      <section aria-label="常见问题" className="card guide-list">
        {!items.length && <p>换个关键词，或选择「全部分类」再试。</p>}
        {items.map((item) => (
          <details key={item.id} className="guide-item">
            <summary>
              <span>{item.title}</span>
              <Icon name="chevron-down" />
            </summary>
            <ArticleText article={item} />
          </details>
        ))}
      </section>
    </div>
  )
}

export default function Guides() {
  const [params] = useSearchParams()
  const id = params.get('article')
  if (id === null) return <Catalogue />
  const selected = articles.find((article) => article.id === id)
  return (
    <div className="stack guide-detail">
      <Link className="button quiet" to="/guides">
        <Icon name="arrow-left" />
        返回攻略列表
      </Link>
      <Card>
        <h1 tabIndex={-1}>{selected?.title ?? '攻略'}</h1>
        {selected ? (
          <ArticleText article={selected} />
        ) : (
          <p className="hint" role="status">
            未找到这篇攻略，请返回列表搜索。
          </p>
        )}
      </Card>
    </div>
  )
}
