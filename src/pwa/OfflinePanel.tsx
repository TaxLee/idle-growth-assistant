import { useSyncExternalStore } from 'react'
import {
  checkOfflineUpdate,
  getOfflineState,
  installApp,
  subscribeOffline,
} from './client'

const messages = {
  ready: '离线已就绪。',
  preparing: '正在准备离线资源，请保持联网。',
  failed: '离线资源下载失败。请检查网络和浏览器可用空间，再次下载。',
  unsupported:
    '当前无法离线使用。请用支持离线应用的浏览器，通过 HTTPS 网址或本机启动器打开。',
  dev: '这个预览需要联网。要离线使用，请打开正式版。',
}

export function OfflinePanel({ example = false }: { example?: boolean }) {
  const liveState = useSyncExternalStore(subscribeOffline, getOfflineState)
  const state = example
    ? { ...liveState, readiness: 'ready' as const, installable: true }
    : liveState
  return (
    <section className="history-panel" aria-labelledby="offline-title">
      <h2 id="offline-title">安装与离线</h2>
      <p>当前版本 {import.meta.env.VITE_RELEASE_VERSION}</p>
      <p aria-live="polite">{messages[state.readiness]}</p>
      {state.readiness === 'ready' &&
        (state.standalone || state.installNotice || !state.installable) && (
          <p className="mt-2 text-sm">
            {state.standalone
              ? '已安装为独立应用。'
              : state.installNotice ||
                '可在浏览器菜单安装，或在 Safari 分享菜单中添加到主屏幕。'}
          </p>
        )}
      {state.update && (
        <p className="mt-2 text-sm" role="status">
          {state.update}
        </p>
      )}
      {(state.readiness === 'ready' || state.readiness === 'failed') && (
        <div className="mt-3 flex flex-wrap gap-2">
          {state.installable && (
            <button onClick={() => void installApp()}>安装成长助手</button>
          )}
          <button
            className="secondary"
            disabled={state.busy}
            onClick={() => void checkOfflineUpdate()}
          >
            {state.readiness === 'failed' ? '重新下载离线资源' : '检查更新'}
          </button>
        </div>
      )}
    </section>
  )
}
