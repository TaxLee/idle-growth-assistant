import { useContext, useLayoutEffect, useRef } from 'react'
import { SkinContext } from './skinContext'

/** Each incoming opaque landscape fades over the current composition, even mid-fade. */
export function RealmBackdrop() {
  const theme = useContext(SkinContext)
  const host = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const container = host.current!
    if (!theme && !container.firstChild) return
    const layer = document.createElement('span')
    layer.className = 'skin-plane'
    if (theme) {
      layer.classList.add('skin-plane-landscape')
      layer.style.setProperty('--scene-image', `url("${theme.wallpaper}")`)
      layer.style.setProperty('--scene-light', theme.light)
    }
    container.appendChild(layer)
    const settle = () => {
      if (layer === container.lastChild)
        container.replaceChildren(...(theme ? [layer] : []))
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      settle()
    } else {
      const animation = layer.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 420,
        easing: 'ease-in-out',
      })
      animation.onfinish = settle
    }
  }, [theme])
  return <span ref={host} className="skin-backdrop" aria-hidden="true" />
}
