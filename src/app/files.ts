export async function readText(file: File, preserveBOM = false): Promise<string> {
  let buffer: ArrayBuffer
  try {
    buffer = await file.arrayBuffer()
  } catch (cause) {
    throw new Error('无法读取所选文件。请将文件另存到本机“下载”文件夹，再重新选择。', { cause })
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: preserveBOM }).decode(buffer)
  } catch {
    throw new Error('文件无法按 UTF-8 读取，请核对编码后再试。')
  }
}
export function download(
  name: string,
  contents: string | Blob,
  mime = 'application/json;charset=utf-8',
) {
  const blob = typeof contents === 'string' ? new Blob([contents], { type: mime }) : contents
  const address = URL.createObjectURL(blob)
  const link = document.createElement('a')
  try {
    link.href = address
    link.download = name
    link.hidden = true
    document.body.append(link)
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(address), 30000)
  }
}
export function problem(error: unknown): string {
  if (error instanceof Error) {
    if (/QuotaExceeded|quota exceeded/i.test(error.name + ' ' + error.message))
      return '本机空间不足。请先导出备份，再清理其他文件。'
    if (error.message) return error.message
  }
  return typeof error === 'string' && error ? error : '操作未完成，请核对输入后重试。'
}
