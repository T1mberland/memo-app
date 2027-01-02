import assert from 'node:assert/strict'
import { createScanQueue, walkVault } from './vaultScan'

let active = 0
let peak = 0
let stats = 0

async function diskRead(value) {
  active++
  peak = Math.max(peak, active)
  await new Promise((resolve) => setTimeout(resolve, 1))
  active--
  return value
}

const file = (name, mtime) => ({
  name,
  kind: 'file',
  async getFile() { stats++; return diskRead({ lastModified: mtime }) },
})
const dir = (name, entries) => ({
  name,
  kind: 'directory',
  async *values() { yield* await diskRead(entries) },
})

const folders = Array.from({ length: 24 }, (_, i) => dir('Folder ' + i, [
  file('Shared.md', i + 1),
  file('Paper.pdf', i + 2),
  file('plot.png', i + 3),
]))
const root = dir('Vault', [file('Shared.md', 50), ...folders, dir('.memo', [file('Hidden.md', 80)])])

const paths = await walkVault(root, false)
assert.equal(stats, 0, 'name and manual sort do not open files')
assert.ok(peak > 1, 'folders are scanned in parallel')
assert.equal(paths.mdIndex.get('shared'), 'Folder 0/Shared.md')
assert.equal(paths.assetIndex.get('plot.png'), 'Folder 0/plot.png')
assert.ok(!paths.mdIndex.has('hidden'))
assert.ok(!paths.mdIndex.has('paper.pdf'))

const queue = createScanQueue()
const [dated] = await Promise.all([walkVault(root, true, queue), walkVault(root, true, queue)])
assert.ok(peak <= 16, 'mounted vaults share the IO bound')
assert.deepEqual(dated.mdIndex, paths.mdIndex, 'IO completion order does not change wikilink precedence')
assert.equal(dated.tree.find(({ name }) => name === 'Folder 0').mtime, 2)
assert.equal(stats, 98, 'date sort reads only visible Markdown and PDF metadata')
console.log('vault scan checks passed')
