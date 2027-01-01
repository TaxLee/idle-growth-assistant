import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { importDomain } from './import-domain.mjs'
import { cutoff, trainAbc } from './calibration/abc.mjs'
import { replay } from './calibration/holdout.mjs'

const { parseText } = await importDomain('text')
const { confirmedRealm, timeline } = await importDomain('timeline')
const { train } = await importDomain('forecastFits')
const zone = 'Asia/Shanghai'
const asOf = Date.parse('2026-12-10T10:22:00+08:00')
const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8')
const digest = (text) => createHash('sha256').update(text).digest('hex')
const serialize = (result) => JSON.stringify(result, null, 2) + '\n'

// The release archive had an extra reset interval. Never append a synthetic
// sample to force a match. Every other band must match its published peer.
function compareBands(prior, published) {
  const differences = []
  let matchedBands = 0
  const groups = (p) => [[null, p.bands], ...Object.entries(p.realmBands)]
  const reference = new Map(groups(published))
  for (const [realm, bands] of groups(prior)) {
    const original = reference.get(realm)
    if (original?.length !== bands.length) throw Error('作者基线的分档数量有变化。')
    for (const [i, band] of bands.entries()) {
      const old = original[i]
      if (isDeepStrictEqual(band, old)) {
        matchedBands++
        continue
      }
      if (
        band.minLevel > 2 ||
        !isDeepStrictEqual(old, {
          ...band,
          cycles: band.cycles + 1,
          intervals: band.intervals + 1,
          rateAaPerDay: old.rateAaPerDay,
        })
      )
        throw Error(
          '作者基线存在未解释差异，请核对 ' + (realm ?? '通用') + ' ' + band.minLevel + ' 级。',
        )
      differences.push({ realm, public: band, published: old })
    }
  }
  if (prior.version !== published.version || matchedBands !== 7 || differences.length !== 4)
    throw Error('作者基线的版本或逐档复核结果与公开样本不符。')
  return { matchedBands, differences }
}

export async function calibrate() {
  const [source, archive, curves] = await Promise.all([
    read('fixtures/level_history_2026.txt'),
    read('src/model-data/author-prior.json'),
    read('src/model-data/abc-baselines.json'),
  ])
  // Pin both input and published parameter artifacts. The inaccessible
  // archive's own digest is only provenance and is never claimed as verified.
  if (digest(archive) !== 'c07b27515959465175b1830bfaf084c0ff33bdb1cf0cac05c013ef88106955ab')
    throw Error('已发布的作者基线文件发生变化。')
  const published = JSON.parse(archive)
  const sourceSha256 = digest(source)
  if (sourceSha256 !== 'ebdfc245bb00d9a1002f369d1861acfb4f1373444fdf473a3a6d2f45c3ee837e')
    throw Error('公开 TXT 的摘要与发布时不符。')
  const { rows, issues, duplicates } = await parseText(source, 'txt', zone)
  if (issues.length || duplicates || rows.length !== 341)
    throw Error('请核对公开 TXT 的解析结果。')
  const history = {
    settings: { timeZone: zone },
    observations: rows,
    events: [confirmedRealm()],
    deletions: [],
  }
  const line = timeline(history, asOf)
  const prior = { ...train(line), sourceSha256 }
  const priorSha256 = digest(serialize(prior))
  if (priorSha256 !== 'cd6a619ae52573b1ec42e3ee266ade5d4c1e36dfccee016b46b40d9181471b00')
    throw Error('公开 TXT 的复训结果发生变化，请逐档核对速率和区间。')
  const prefix = timeline(history, cutoff - 1)
  const abc = trainAbc(prefix, sourceSha256)
  if (serialize(abc) !== curves) throw Error('ABC 复训结果与已发布的参数文件不一致。')
  const report = {
    source: 'fixtures/level_history_2026.txt',
    sourceSha256,
    priorSha256,
    asOf,
    timeZone: zone,
    observations: line.points.length,
    rounds: line.rounds.length,
    distinctIntervals: prior.bands.reduce((n, b) => n + (b.basis ? 0 : b.intervals), 0),
    publishedSourceSha256: published.sourceSha256,
    limitation:
      '仅复训公开 TXT。原作者存档另含一轮，四个首段分档无法直接复现。回放按事件发生顺序重建，缺少当时录入时间。',
    ...compareBands(prior, published),
    abc: {
      cutoff,
      trainingRows: prefix.points.length,
      blocks: abc.blocks.length,
      pieces: abc.blocks.flatMap((b) => b.pieces).length,
      sha256: digest(curves),
    },
    holdout: replay(history, line),
  }
  return { prior, abc, report }
}

async function main(args) {
  const { values } = parseArgs({
    args,
    options: {
      out: { type: 'string', multiple: true },
      output: { type: 'string', multiple: true },
      check: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  })
  if (values.help) {
    console.log(
      'npm run train:prior -- [--check | --out 新目录]\n默认只读核验。--out 另存公开复训参数、ABC 系数和留出报告。',
    )
    return
  }
  const folders = [...(values.out ?? []), ...(values.output ?? [])]
  const [out] = folders
  if (out !== undefined && (!out.trim() || values.check || folders.length !== 1))
    throw Error('请选择只读 --check 或一次 --out 新目录。')
  const { prior, abc, report } = await calibrate()
  if (out !== undefined) {
    try {
      await mkdir(out)
    } catch (error) {
      if (error.code === 'EEXIST')
        throw Error('输出目录已存在，请指定新目录。', { cause: error })
      throw error
    }
    for (const [name, data] of [
      ['public-prior', prior],
      ['abc-baselines', abc],
      ['report', report],
    ])
      await writeFile(join(out, name + '.json'), serialize(data), { flag: 'wx' })
    console.log('已写入 ' + out)
  }
  console.log(
    '公开 TXT 共 ' +
      report.observations +
      ' 笔、' +
      report.rounds +
      ' 轮。作者基线 ' +
      report.matchedBands +
      '/11 档一致。' +
      report.limitation,
  )
  console.log(
    'ABC 共 ' + report.abc.blocks + ' 块、' + report.abc.pieces + ' 段，与发布文件逐字节一致。',
  )
  const { trainingRows, trainingBands, adjacent: pair } = report.holdout
  console.log(
    '11 月 12 日截点前共 ' +
      trainingRows +
      ' 笔，' +
      trainingBands +
      ' 档均与发布报告一致。留出相邻实测可评分 ' +
      pair.scored +
      ' 对，最小绝对误差 ' +
      pair.best.errorMs +
      ' 毫秒。',
  )
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2))
  } catch (error) {
    console.error('训练核验失败。' + error.message)
    process.exitCode = 1
  }
}
