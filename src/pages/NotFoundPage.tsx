import { Link } from 'react-router'
import { PagePlaceholder } from '../components/PagePlaceholder'

export function NotFoundPage() {
  return (
    <PagePlaceholder title="找不到这个页面">
      <Link
        to="/calculator"
        className="mt-3 inline-flex min-h-11 items-center rounded-md text-sky-300 underline underline-offset-4"
      >
        返回首页
      </Link>
    </PagePlaceholder>
  )
}
