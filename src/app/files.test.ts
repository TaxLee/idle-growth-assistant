import { expect, it, vi } from 'vitest'
import { readText } from './files'

it.each(['NotReadableError', 'NotFoundError', 'SecurityError'])(
  '本机文件句柄失效时提供可操作的中文说明 %s',
  async (name) => {
    const file = new File(['{}'], '临时.json')
    vi.spyOn(file, 'arrayBuffer').mockRejectedValue(
      new DOMException('The requested file could not be read', name),
    )
    await expect(readText(file)).rejects.toThrow(/无法读取所选文件.*下载.*重新选择/)
  },
)

it('损坏编码和无法访问的文件分开提示，文本导入可以保留原始 BOM', async () => {
  await expect(readText(new File([new Uint8Array([255])], 'bad.txt'))).rejects.toThrow('UTF-8')
  const txt = new File(['\ufeff原文'], 'history.txt')
  expect(await readText(txt, true)).toBe('\ufeff原文')
  expect(await readText(txt)).toBe('原文')
})
