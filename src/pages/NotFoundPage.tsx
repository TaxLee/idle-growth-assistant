import { Link } from 'react-router'
import { PagePlaceholder } from '../components/PagePlaceholder'

export function NotFoundPage() {
  return (
    <PagePlaceholder title="找不到这个页面">
      <p>请检查网址，或返回概览继续浏览。</p>
      <Link
        to="/overview"
        className="mt-3 inline-flex min-h-11 items-center rounded-md text-sky-300 underline underline-offset-4"
      >
        返回首页
      </Link>
    </PagePlaceholder>
  )
}
