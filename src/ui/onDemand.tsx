import { useEffect, useState, type ComponentType, type ReactNode } from 'react'

type Module<P extends object> = { default: ComponentType<P> }

// React can hold a just-resolved Suspense fallback on screen during
// navigation. Local pages should paint as soon as the cached chunk resolves.
export function onDemand<P extends object>(
  load: () => Promise<Module<P>>,
  pending: ReactNode = <p role="status">正在载入…</p>,
) {
  let cached: Module<P> | undefined
  let loading: Promise<Module<P>> | undefined
  function fetchOnce() {
    return (loading ??= load()
      .then((module) => {
        cached = module
        return module
      })
      .finally(() => {
        loading = undefined
      }))
  }
  return function OnDemand(props: P) {
    const [screen, show] = useState<{ module?: Module<P> } | { error: unknown }>(() => ({
      module: cached,
    }))
    useEffect(() => {
      if ('error' in screen || screen.module) return
      let active = true
      void (cached ? Promise.resolve(cached) : fetchOnce()).then(
        (module) => {
          if (active) show({ module })
        },
        (error) => {
          if (active) show({ error })
        },
      )
      return () => {
        active = false
      }
    }, [screen])
    if ('error' in screen) throw screen.error
    if (!screen.module) return pending
    const View = screen.module.default
    return <View {...props} />
  }
}
