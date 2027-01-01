import { useSyncExternalStore } from 'react'
import { Card } from '../ui/shared'
import './panel.css'
import {
  cancelRefresh,
  checkResources,
  checkUpdates,
  installApp,
  localPreview,
  offlineStatus,
  prepareOcr,
  requestRefresh,
  subscribeOffline,
} from './client'

function useOffline() {
  return useSyncExternalStore(subscribeOffline, offlineStatus, offlineStatus)
}

export function OfflinePanel() {
  const state = useOffline()
  const base = state.ready
    ? '离线已就绪，可断网重开。'
    : (state.baseError ?? '正在准备离线资源…')
  const model = state.ocrReady
    ? '截图识别可离线使用。'
    : state.preparing
      ? '正在下载截图识别资源，可继续手填。'
      : (state.ocrError ?? '截图识别资源尚未就绪。')
  const update = state.update
    ? '新版已就绪，可在页面顶部刷新。'
    : state.checking
      ? '正在检查更新…'
      : state.checked && state.ready
        ? '当前已是最新版本。'
        : ''
  return (
    <Card id="offline" icon="cloud-check" title="安装与离线">
      {state.unavailable ? (
        <p>{state.unavailable}</p>
      ) : (
        <>
          <div className="between">
            <div role="status">
              <p className={state.ready ? 'good' : state.baseError ? 'danger' : ''}>{base}</p>
              {(state.updateError || !state.online || update) && (
                <p className="small muted">
                  {state.online ? (state.updateError ?? update) : '当前离线。'}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={state.checking || (!state.online && !localPreview())}
              onClick={() => void checkUpdates()}
            >
              检查更新
            </button>
          </div>
          <div className="between">
            <p role="status" className={state.ocrReady ? 'good' : ''}>
              {model}
            </p>
            <div className="actions">
              <button
                type="button"
                onClick={() => void checkResources()}
                disabled={!state.ready && !state.ocrReady}
              >
                检查识别资源
              </button>
              {state.ready &&
                !state.ocrReady &&
                !state.preparing &&
                (state.online || localPreview()) && (
                  <button
                    type="button"
                    onClick={() => void prepareOcr().catch(() => undefined)}
                  >
                    重新准备
                  </button>
                )}
            </div>
          </div>
          <p className="small muted">
            联网自动下载识别资源，含移动网络。仅在主动选图时读取截图。
          </p>
          {state.standalone ? (
            <p>已安装到本机。</p>
          ) : state.installable ? (
            <div className="actions">
              <button type="button" onClick={() => void installApp()}>
                安装成长助手
              </button>
            </div>
          ) : (
            <details>
              <summary>添加到主屏幕</summary>
              <p>
                在浏览器菜单中选择「安装应用」或「添加到主屏幕」。使用 Safari 时，先点「分享」。
              </p>
              <p>清理浏览器数据或更换设备前，请先导出完整备份。</p>
            </details>
          )}
        </>
      )}
    </Card>
  )
}

export function UpdateNotice() {
  const state = useOffline()
  if (!state.update && !state.pending && !state.refreshError && !state.reopen) return null
  const message = state.pending
    ? state.waitingFor
      ? '请等待' + state.waitingFor + '完成，随后自动刷新此页。'
      : '正在核对新版…'
    : state.reopen
      ? state.baseError
      : (state.refreshError ?? '新版已就绪。更新内容可在设置中查看。')
  return (
    <aside aria-label="应用更新" className="offline-notice">
      <p role="status">{message}</p>
      {state.pending ? (
        <button type="button" onClick={cancelRefresh}>
          取消刷新
        </button>
      ) : (
        state.update && (
          <button type="button" className="primary" onClick={requestRefresh}>
            刷新更新
          </button>
        )
      )}
    </aside>
  )
}
