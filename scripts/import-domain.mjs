import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'

const domain = new URL('../src/domain/', import.meta.url)
const models = new URL('../src/model-data/', import.meta.url)

// The same TypeScript is run by the browser build and by the offline reports.
// Resolve only imports originating in this project's domain modules.
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(domain.href) && specifier.startsWith('.')) {
      const file = new URL(specifier, context.parentURL)
      if (file.href.startsWith(domain.href) && !file.pathname.endsWith('.ts'))
        return next(file.href + '.ts', context)
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url.startsWith(models.href) && url.endsWith('.json')) {
      const data = JSON.parse(readFileSync(new URL(url), 'utf8'))
      return {
        shortCircuit: true,
        format: 'module',
        source: 'export default ' + JSON.stringify(data),
      }
    }
    return next(url, context)
  },
})

export async function importDomain(name) {
  if (!/^[a-zA-Z][a-zA-Z0-9]*(?:\/[a-zA-Z][a-zA-Z0-9]*)*$/.test(name))
    throw Error('无效的领域模块名称。')
  return import(new URL(name + '.ts', domain))
}
