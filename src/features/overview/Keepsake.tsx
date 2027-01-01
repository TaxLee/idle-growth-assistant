import { useState } from 'react'
import { Icon, Modal } from '../../ui/shared'
import { picture, pictureDescription, type Picture } from './picture'

export function Keepsake({ report }: { report: Picture }) {
  const [preview, setPreview] = useState<
    { image: string; description: string } | { error: string }
  >()
  function generate() {
    try {
      setPreview({ image: picture(report), description: pictureDescription(report) })
    } catch (error) {
      const message =
        error instanceof Error && error.message.includes('无法生成')
          ? error.message
          : '无法生成纪念图。请重试，或换用支持绘图的浏览器。'
      setPreview({ error: message })
    }
  }
  return (
    <>
      <button
        type="button"
        onClick={generate}
        className="small"
        aria-label={'生成' + report.kind + '纪念图'}
      >
        <Icon name="image" />
        生成纪念图
      </button>
      {preview && (
        <Modal title="成长纪念图" onClose={() => setPreview(undefined)}>
          {'image' in preview ? (
            <>
              <img className="ov-picture" src={preview.image} alt={preview.description} />
              <p className="small muted">
                图片只含成长数值，不含玩家身份、备注和来源。请自行保存完整备份。
              </p>
              <a
                className="button primary"
                href={preview.image}
                download={'无限升级-' + report.kind + '.png'}
              >
                <Icon name="download" />
                下载 PNG 图片
              </a>
            </>
          ) : (
            <p className="error" role="alert">
              {preview.error}
            </p>
          )}
        </Modal>
      )}
    </>
  )
}
