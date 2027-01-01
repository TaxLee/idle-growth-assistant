import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { importDomain } from './import-domain.mjs'
import { backtest } from './reports/evaluation.mjs'

const { parseText } = await importDomain('text')
const { blank } = await importDomain('model')
const { timeline, confirmedRealm } = await importDomain('timeline')
const { ZONE, parseInstant, startOfDay } = await importDomain('time')
const root = fileURLToPath(new URL('../', import.meta.url))
const fixture = join(root, 'fixtures/level_history_2026.txt')
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const json = (data) => JSON.stringify(data, null, 2) + '\n'
const usage = [
  'npm run backtest -- [--output 目录]',
  'npm run backtest:eta -- [目录]',
  'npm run backtest:windows -- [--output 汇总.json] [--origins 明细.jsonl]',
  '可选 --input 等级历史.txt 或 .csv，--zone 时区，--cutoff "YYYY-MM-DD HH:mm:ss"',
  '默认使用上海时区的公开历史。普通和 ETA 回测截至 2026-12-10 10:22，选窗截至 2026-12-08 10:02。',
  '普通回测和选窗沿用 2026-12-09 的 AUTO 对照策略。查看含 ABC 与速度下限的 M1，请运行 backtest:eta。',
  '另传历史时默认取最后一条实测，不添加作者事件。合成轨迹及第 17 轮对照仅随公开 ETA 回放生成。',
].join('\n')

async function version() {
  const paths = ['scripts/backtest.mjs', 'scripts/import-domain.mjs']
  for (const [dir, filter] of [
    ['scripts/reports', /\.mjs$/],
    ['src/model-data', /\.json$/],
    [
      'src/domain',
      /^(?:model|power|abc|forecast\w*|legacy\w*|text|time|timeline|validation)\.ts$/,
    ],
    ['src/domain/validation', /\.ts$/],
  ]) {
    paths.push(
      ...(await readdir(join(root, dir)))
        .filter((f) => filter.test(f) && !f.includes('.test.'))
        .map((f) => dir + '/' + f),
    )
  }
  paths.sort()
  const hash = createHash('sha256')
  for (const p of paths)
    hash
      .update(p + '\0')
      .update(await readFile(join(root, p)))
      .update('\0')
  return { codeFiles: paths, codeSha256: hash.digest('hex') }
}

function options(argv) {
  const text = { type: 'string' }
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      eta: { type: 'boolean' },
      windows: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      input: text,
      output: text,
      origins: text,
      zone: text,
      cutoff: text,
    },
  })
  if (values.eta && values.windows) throw Error('不能同时进行 ETA 和选窗回测。')
  if (positionals.length > 1 || (values.output && positionals.length))
    throw Error('请只指定一个输出路径。')
  if (!values.windows && values.origins) throw Error('--origins 只适用于选窗回测。')
  const mode = values.windows ? 'windows' : values.eta ? 'eta' : 'backtest'
  const output = resolve(values.output ?? positionals[0] ?? join(root, 'test-results', mode))
  const files = values.windows && extname(output).toLowerCase() === '.json'
  const dir = files ? dirname(output) : output
  const summary = files ? output : join(dir, 'summary.json')
  const origins = resolve(values.origins ?? join(dir, 'origins.jsonl'))
  const input = values.input ? resolve(values.input) : fixture
  if (
    input === output ||
    input === summary ||
    (values.windows && (origins === input || origins === summary))
  )
    throw Error('请使用不同文件路径，避免覆盖输入或汇总。')
  return { ...values, mode, summary, origins, dir, input, zone: values.zone ?? ZONE }
}

async function dataset(opts) {
  const published = opts.input === fixture
  const bytes = await readFile(opts.input)
  const format = extname(opts.input).toLowerCase() === '.csv' ? 'csv' : 'txt'
  const { rows, issues, duplicates } = await parseText(
    new TextDecoder('utf-8', { fatal: true }).decode(bytes),
    format,
    opts.zone,
  )
  if (issues.length)
    throw Error(
      '历史第 ' + issues[0].line + ' 行错误，共 ' + issues.length + ' 处。' + issues[0].reason,
    )
  if (!rows.length) throw Error('未找到可回测的等级记录。')
  const limit = opts.windows ? '2026-12-08 10:02' : '2026-12-10 10:22'
  const cutoff = opts.cutoff ?? (published ? limit : undefined)
  const asOf = cutoff ? parseInstant(cutoff, opts.zone).timestamp : rows.at(-1).time.timestamp
  const data = blank(opts.zone)
  data.observations = rows.filter((r) => r.time.timestamp <= asOf)
  if (!data.observations.length) throw Error('截点前没有等级记录。')
  const realm = confirmedRealm()
  if (published && opts.zone === ZONE && startOfDay(realm.time) <= asOf) data.events.push(realm)
  const metadata = {
    sourceSha256: digest(bytes),
    ...(await version()),
    observations: data.observations.length,
    cycles: timeline(data, asOf).rounds.length,
    zone: opts.zone,
    knownEvents: data.events.map((e) => e.id),
    duplicates,
    asOf,
  }
  return { data, asOf, metadata }
}

// Prepare everything before replacing an earlier report. Never write directly
// into a symlink or into the file being evaluated.
async function save(files, input) {
  const source = await stat(input)
  for (const [path] of files) {
    const old = await stat(path).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
    if (old && (!old.isFile() || (old.ino === source.ino && old.dev === source.dev)))
      throw Error('拒绝覆盖输入或无效的报告路径。')
  }
  for (const [path, contents] of files) {
    await mkdir(dirname(path), { recursive: true })
    const temp = path + '.' + randomUUID() + '.tmp'
    try {
      await writeFile(temp, contents, { flag: 'wx' })
      await rename(temp, path)
    } finally {
      await unlink(temp).catch((e) => {
        if (e.code !== 'ENOENT') throw e
      })
    }
  }
}

export async function run(argv) {
  const opts = options(argv)
  if (opts.help) return usage
  const { data, asOf, metadata } = await dataset(opts)
  const files = []
  let report
  if (opts.eta) {
    const { etaStudy } = await import('./reports/eta.mjs')
    const eta = etaStudy(data, asOf, metadata)
    report = eta.report
    for (const [file, value] of Object.entries(eta.files))
      files.push([join(opts.dir, file), value])
  } else if (opts.windows) {
    const { windowStudy } = await import('./reports/windows.mjs')
    const windows = windowStudy(data, asOf)
    report = windows.report
    files.push([opts.origins, windows.jsonl])
  } else {
    const standard = backtest(data, asOf)
    report = standard.report
    files.push([join(opts.dir, 'origins.csv'), standard.csv])
  }
  files.push([opts.summary, json({ ...metadata, ...report })])
  await save(files, opts.input)
  return (
    '已回测 ' +
    metadata.observations +
    ' 条观测，' +
    metadata.cycles +
    ' 轮。汇总已写入 ' +
    opts.summary
  )
}

if (import.meta.main) {
  try {
    console.log(await run(process.argv.slice(2)))
  } catch (e) {
    console.error('回测失败。' + e.message)
    process.exitCode = 1
  }
}
