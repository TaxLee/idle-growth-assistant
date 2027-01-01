import { createHash } from 'node:crypto'

export const origin = 'https://example.invalid'

export function hash(data: Uint8Array | string) {
  return createHash('sha256').update(data).digest('hex')
}

function key(input: RequestInfo | URL, base: string) {
  return new URL(input instanceof Request ? input.url : input, base).href
}

/** Isolated fixture implementing only the Cache API operations used by the app. */
export class MemoryCache {
  items = new Map<string, Response>()
  constructor(
    private network: typeof fetch,
    private base = origin,
  ) {}

  async put(url: RequestInfo, response: Response) {
    this.items.set(key(url, this.base), response.clone())
  }
  async match(url: RequestInfo) {
    return this.items.get(key(url, this.base))?.clone()
  }
  async delete(url: RequestInfo) {
    return this.items.delete(key(url, this.base))
  }
  async keys() {
    return Array.from(this.items.keys(), (item) => new Request(item))
  }
  async addAll(requests: Request[]) {
    const arrivals = await Promise.all(
      requests.map(async (request) => {
        const response = await this.network(request)
        if (!response.ok) throw Error('下载失败')
        return { request, response }
      }),
    )
    for (const { request, response } of arrivals) await this.put(request, response)
  }
}

export class Site {
  constructor(private base = origin) {}
  caches = new Map<string, MemoryCache>()
  files = new Map<string, string>()
  downloads: string[] = []
  online = true
  network: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(key(input, this.base), init)
    const url = new URL(request.url)
    if (url.origin !== this.base) throw Error('测试拒绝访问其他站点')
    this.downloads.push(url.pathname)
    const body = this.files.get(url.pathname)
    if (body === undefined || !this.online) throw Error('网络不可用')
    const digest = createHash('sha256').update(body).digest('base64')
    if (request.integrity && request.integrity !== 'sha256-' + digest) {
      throw Error('资源摘要不符')
    }
    return new Response(body)
  }
  storage = {
    open: async (name: string) => {
      const cache = this.caches.get(name) ?? new MemoryCache(this.network, this.base)
      this.caches.set(name, cache)
      return cache
    },
    keys: async () => Array.from(this.caches.keys()),
    has: async (name: string) => this.caches.has(name),
    delete: async (name: string) => this.caches.delete(name),
  }
}
