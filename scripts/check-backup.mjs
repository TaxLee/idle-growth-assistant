// No browser, database, network, temporary copy or output file.
// Never print decoder exceptions. They can include private fields or paths.
import { readFile, stat } from 'node:fs/promises'
import { importDomain } from './import-domain.mjs'

const { decodeBackup, encodeBackup, combine } = await importDomain('archive')
const { blank } = await importDomain('model')
const { sameValue } = await importDomain('archiveIdentity')

async function main() {
  const path = process.argv[2]
  if (process.argv.length !== 3 || !path) {
    console.error('请指定一个本机 JSON 备份文件。')
    return 1
  }
  let message = '无法读取所选文件。请确认文件已下载到本机且允许读取。'
  try {
    if (!(await stat(path)).isFile()) throw Error()
    const raw = await readFile(path)
    message = '无法按 UTF-8 读取，请核对文件编码。'
    const text = new TextDecoder('utf-8', { fatal: true }).decode(raw)
    message = '备份校验失败。请保留原件，在设置中重新选择文件查看详情。'
    const data = await decodeBackup(text)
    const empty = combine(blank(), data, 'empty')
    const checked = await decodeBackup(encodeBackup(empty.data))
    if (!sameValue(checked, data)) throw Error()
    message = '重复合并校验失败。请保留原件，先在空档核对。'
    const repeated = combine(checked, data, 'merge')
    if (repeated.added || !sameValue(checked, repeated.data)) throw Error()
    const { schemaVersion } = JSON.parse(text)
    console.log(
      JSON.stringify({
        schemaVersion,
        observations: data.observations.length,
        events: data.events.length,
        deletions: data.deletions.length,
        sources: data.sources.length,
        fullRoundtrip: true,
        repeatedMerge: true,
      }),
    )
    return 0
  } catch {
    console.error(message)
    return 1
  }
}

process.exitCode = await main()
