// Keep output directories in place on synced filesystems. Removing and immediately
// recreating dist/assets can cause OneDrive to rename the new directory to "assets 2".
import { cp, lstat, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { build } from 'vite'

const staged = await mkdtemp(join(tmpdir(), 'idle-growth-build-'))
const dist = fileURLToPath(new URL('../dist/', import.meta.url))

async function checkDirectory(source, destination) {
  const names = new Set(await readdir(source))
  for (const name of names) {
    const expected = join(source, name)
    const actual = join(destination, name)
    if ((await lstat(expected)).isDirectory()) {
      await checkDirectory(expected, actual)
    } else if (!(await readFile(expected)).equals(await readFile(actual))) {
      throw new Error('生产构建文件校验失败：' + actual)
    }
  }
  // Only dist is reconciled, and only after the complete staged build exists.
  for (const name of await readdir(destination)) {
    if (!names.has(name))
      await rm(join(destination, name), { recursive: true, force: true })
  }
}

try {
  await build({ build: { outDir: staged, emptyOutDir: false } })
  await cp(staged, dist, { recursive: true })
  await checkDirectory(staged, dist)
} finally {
  await rm(staged, { recursive: true, force: true })
}
