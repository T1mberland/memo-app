#!/usr/bin/env node
// Self-check in real Chromium using origin-private File System Access handles.
// Run after npm run build.
import assert from 'node:assert'
import fs from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import('playwright-core')

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist')
await fs.access(path.join(dist, 'index.html')).catch(() => {
  console.error('no dist/ — run `npm run build` first')
  process.exit(1)
})

const freePort = () =>
  new Promise((resolve) => {
    const probe = net.createServer()
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}
const server = http.createServer(async (req, res) => {
  const name = new URL(req.url, 'http://x').pathname
  const file = path.join(dist, name === '/' ? 'index.html' : name)
  const body = await fs.readFile(file).catch(() => null)
  if (body) {
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
    res.end(body)
  } else {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(await fs.readFile(path.join(dist, 'index.html'))) // SPA fallback
  }
})
const HTTP_PORT = await freePort()
await new Promise((r) => server.listen(HTTP_PORT, '127.0.0.1', r))
const origin = `http://127.0.0.1:${HTTP_PORT}`

// --- browser ---

const browser = await chromium.launch({ executablePath: process.env.MEMO_CHROMIUM, args: ['--no-sandbox'] })

const centre = (page, sel) =>
  page.$eval(sel, (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })

// A mouse starts dragging as soon as it moves past the slop; the first short hop
// is what crosses it.
async function mouseDrag(page, fromSel, toSel, edge = 0) {
  const a = await centre(page, fromSel)
  const b = await centre(page, toSel)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(a.x + 12, a.y, { steps: 2 })
  await page.mouse.move(b.x, b.y + edge, { steps: 8 })
  await page.mouse.up()
}

// Chromium turns emulated touch into the pointer events the app listens for;
// playwright's touchscreen only taps, so drags go through raw CDP. A finger has
// to press and hold before it can move a note, because a finger that moves
// straight away meant to scroll the tree — pass `hold` to outlast that.
async function touchDrag(page, from, to, { hold = 0 } = {}) {
  const cdp = await page.context().newCDPSession(page)
  const at = (x, y) => [{ x, y, radiusX: 12, radiusY: 12, force: 1 }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(from.x, from.y) })
  if (hold) await new Promise((r) => setTimeout(r, hold))
  for (let i = 1; i <= 5; i++) {
    const t = i / 5
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: at(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t),
    })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
}

const dragResizer = (page, fromX, fromY, toX, toY) =>
  touchDrag(page, { x: fromX, y: fromY }, { x: toX, y: toY })

// what the tree shows, top to bottom (Recent has no data-path, so it is excluded)
const treeOrder = (page) => page.$$eval('.tree [data-path]', (els) => els.map((e) => e.dataset.path))

async function disk(page, operation, filePath, text, vaultName = 'vault') {
  return page.evaluate(async ({ operation, filePath, text, vaultName }) => {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(vaultName, { create: true })
    const parts = filePath.split('/')
    const basename = parts.pop()
    try {
      for (const part of parts) {
        dir = await dir.getDirectoryHandle(part, { create: operation === 'write' })
      }
      if (operation === 'remove') return dir.removeEntry(basename)
      if (operation === 'exists') {
        return await dir.getFileHandle(basename).then(() => true, () =>
          dir.getDirectoryHandle(basename).then(() => true, () => false))
      }
      const handle = await dir.getFileHandle(basename, { create: operation === 'write' })
      if (operation === 'read') return (await handle.getFile()).text()
      if (operation === 'mtime') return (await handle.getFile()).lastModified
      const writer = await handle.createWritable()
      await writer.write(text)
      await writer.close()
    } catch (err) {
      if (operation === 'exists' && err.name === 'NotFoundError') return false
      throw err
    }
  }, { operation, filePath, text, vaultName })
}

const exists = (page, ...parts) => disk(page, 'exists', parts.join('/'))

async function readSetting(page, key) {
  try {
    return JSON.parse(await disk(page, 'read', '.memo/settings.json')).settings[key]
  } catch (error) {
    if (/NotFoundError|NotReadableError/.test(String(error))) return undefined
    throw error
  }
}

async function connect(page) {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle('vault', { create: true })
  })
  await page.goto(origin)
  await disk(page, 'write', 'Root.md', '# Root\n\nbody\n\n## Second\n\nmore\n')
  await disk(page, 'write', 'folder/Nested.md', '# Nested\n\nnested body\n')
  await page.click('button:has-text("Open folder")')
  await page.waitForSelector('.sidebar')
}

const width = (sel) => (page) => page.$eval(sel, (el) => el.getBoundingClientRect().width)

// Every ask, rename and error has to be drawn by the app. A browser dialog says
// "<hostname> says", blocks the page and cannot be themed, so any that escapes is
// a bug — record them all and fail at the end rather than hanging on one.
const nativeDialogs = []
const watchDialogs = (page, where) =>
  page.on('dialog', (d) => {
    nativeDialogs.push(`${where}: ${d.type()} ${JSON.stringify(d.message())}`)
    void d.dismiss()
  })

// Row actions are revealed by hover on a desktop, and playwright checks
// visibility before it moves the mouse, so the hover has to be its own step.
async function clickRowAction(page, path, title) {
  await page.hover(`[data-path="${path}"]`)
  await page.click(`[data-path="${path}"] [title="${title}"]`)
}

// Poll from here rather than in the page: the assertions are about the order of
// several rows, which is easier to read (and to report on failure) in node.
async function waitFor(read, ok, label) {
  let last
  for (let i = 0; i < 60; i++) {
    last = await read()
    if (ok(last)) return last
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`${label} — last saw ${JSON.stringify(last)}`)
}

const dialogText = (page) => page.textContent('.dialog-message')
const answerDialog = (page) => page.click('.dialog .btn.primary')

try {
  const html = await (await fetch(origin)).text()
  const descriptive = (what, title) => {
    assert.match(title, /Memo.*Markdown/, what)
  }
  descriptive('<title>', /<title>([^<]+)<\/title>/.exec(html)?.[1])

  // ...and the app must not overwrite it with the short form on the landing page
  const intro = await browser.newContext({ viewport: { width: 1024, height: 640 } })
  const w = await intro.newPage()
  await w.goto(origin)
  await w.waitForSelector('.welcome-foot')
  descriptive('runtime landing title', await w.title())

  // === iPad: landscape, touch, desktop layout with both resizers ===
  const tablet = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true })
  const pad = await tablet.newPage()
  watchDialogs(pad, 'tablet')
  await connect(pad)
  await pad.click('.row.file:has-text("Root")') // heading-bearing note, so the outline renders
  await pad.waitForSelector('.outline')

  assert.equal(await width('.sidebar')(pad), 240, 'sidebar starts at its default width')

  // the actual bug: a finger on the grab strip did nothing, because it only
  // ever listened for mousemove
  await dragResizer(pad, 240, 400, 350, 400)
  const dragged = await width('.sidebar')(pad)
  assert.ok(Math.abs(dragged - 350) <= 4, `touch drag resized the sidebar (got ${dragged})`)
  await waitFor(() => readSetting(pad, 'mdd:sidebar-width'), (value) => value === '350', 'width persisted to disk')

  // clamps hold on touch too
  await dragResizer(pad, 350, 400, 900, 400)
  assert.equal(await width('.sidebar')(pad), 420, 'sidebar clamps at 420')

  // right-hand outline resizer, dragged leftwards to widen
  const outlineBefore = await width('.outline')(pad)
  await dragResizer(pad, 1024 - outlineBefore, 400, 1024 - outlineBefore - 90, 400)
  const outlineAfter = await width('.outline')(pad)
  assert.ok(Math.abs(outlineAfter - (outlineBefore + 90)) <= 4, `outline touch-resized (got ${outlineAfter})`)

  // mouse must still work — pointer events cover both, but prove it
  await pad.mouse.move(420, 400)
  await pad.mouse.down()
  await pad.mouse.move(300, 400, { steps: 5 })
  await pad.mouse.up()
  const byMouse = await width('.sidebar')(pad)
  assert.ok(Math.abs(byMouse - 300) <= 4, `mouse drag still resizes (got ${byMouse})`)

  // touch targets grew, and hover-only actions are reachable without a hover
  assert.equal(await pad.$eval('.row.file', (el) => getComputedStyle(el).height), '38px', 'coarse row height')
  assert.equal(
    await pad.$eval('.row-actions', (el) => getComputedStyle(el).opacity),
    '1',
    'row actions visible without hover',
  )

  // === phone: drawer layout ===
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 3,
  })
  const ph = await phone.newPage()
  watchDialogs(ph, 'phone')
  await connect(ph)

  assert.equal(await ph.$$eval('.outline', (els) => els.length), 0, 'outline dropped on a phone')
  const drawer = await ph.$eval('.sidebar', (el) => ({
    position: getComputedStyle(el).position,
    width: el.getBoundingClientRect().width,
  }))
  assert.equal(drawer.position, 'fixed', 'sidebar overlays instead of taking a column')
  assert.ok(drawer.width <= 0.84 * 390 + 1, `drawer is at most 84vw (got ${drawer.width})`)
  assert.equal(await width('.main')(ph), 390, 'editor keeps the full width underneath')
  assert.ok(await ph.isVisible('.scrim'), 'scrim shown behind the drawer')
  assert.equal(
    await ph.evaluate(() => document.documentElement.scrollWidth),
    390,
    'nothing overflows sideways',
  )

  // tapping a note gets the drawer out of the way
  await ph.tap('.row.file:has-text("Root")')
  await ph.waitForSelector('.sidebar', { state: 'detached' })
  assert.ok(!(await ph.isVisible('.scrim')), 'scrim gone with the drawer')

  // and the toggle brings it back, then the scrim dismisses it
  await ph.tap('.sidebar-toggle')
  await ph.waitForSelector('.sidebar')
  await ph.tap('.scrim', { position: { x: 360, y: 500 } }) // to the right of the drawer
  await ph.waitForSelector('.sidebar', { state: 'detached' })

  assert.equal(
    await ph.$eval('.cm-content', (el) => getComputedStyle(el).paddingLeft),
    '16px',
    'editor padding tightened for the phone',
  )

  // rename on a phone goes through the platform dialog, not the inline field
  // that the on-screen keyboard would cover
  await ph.tap('.sidebar-toggle')
  await ph.waitForSelector('.sidebar')
  await ph.tap('.row.file:has-text("Root") [title="Rename"]')
  await ph.waitForSelector('.dialog')
  assert.equal(await dialogText(ph), 'Rename note', 'the app asks, in its own dialog')
  const nameField = await ph.waitForSelector('.dialog .text-input')
  assert.equal(await nameField.inputValue(), 'Root', 'prefilled with the current name')
  assert.equal(await ph.$$eval('.rename-input', (e) => e.length), 0, 'no inline field on a phone')
  await nameField.fill('Renamed on phone')
  await answerDialog(ph)
  // the drawer must survive the rename — it closes on opening a note, not on
  // any change of the active path
  await ph.waitForSelector('.row.file:has-text("Renamed on phone")')
  assert.ok(await exists(ph, 'Renamed on phone.md'))

  // === desktop: hover is the only thing that hides row actions, so this is
  // where a note you just made can end up with no visible way to rename it ===
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const dk = await desk.newPage()
  watchDialogs(dk, 'desktop')
  await connect(dk)
  await dk.click('.sidebar-header .icon-btn[title="New note"]')
  await dk.waitForSelector('.row.file.active:has-text("Untitled")')

  await dk.waitForSelector('.cm-content:focus')
  const active = await dk.$$('.row.file.active')
  assert.equal(active.length, 2, 'the new note is listed under Recent and in the tree')
  // Faded rather than `visibility: hidden`, so they stay focusable and a keyboard
  // user can reach them; opacity is what says whether they are on show. Polled,
  // because the fade takes 120ms and a bare read catches it mid-transition.
  // The buttons live in a .row-actions cluster and that is what fades, so the
  // cluster's opacity is the truth about whether its buttons are on show.
  const shown = (handle) => () =>
    handle.evaluate((el) => getComputedStyle(el.closest('.row-actions')).opacity)
  for (const row of active) {
    const rename = await row.$('[title="Rename"]')
    assert.ok(rename, 'every listing of a note offers rename')
    await waitFor(shown(rename), (o) => o === '1', 'the open note shows its actions without a hover')
  }
  const idle = await dk.$('.row.file:not(.active)')
  const idleRename = await idle.$('[title="Rename"]')
  await waitFor(shown(idleRename), (o) => o === '0', 'notes you are not editing stay quiet until hovered')
  // ...but they come out for the keyboard, or they would be unreachable without a mouse
  await idleRename.focus()
  await waitFor(shown(idleRename), (o) => o === '1', 'focus reveals them too')
  await dk.evaluate(() => document.activeElement?.blur())

  // rename through the Recent copy, which used to render a bare name
  await (await active[0].$('[title="Rename"]')).click()
  const field = await dk.waitForSelector('.rename-input')
  await field.fill('Renamed by test')
  await field.press('Enter')
  await dk.waitForSelector('.row.file:has-text("Renamed by test")')
  assert.ok(await exists(dk, 'Renamed by test.md'))

  // a new note names itself from its first H1, once that line is finished
  const names = () => dk.$$eval('.row-name', (els) => els.map((e) => e.textContent))
  await dk.click('.sidebar-header .icon-btn[title="New note"]')
  await dk.waitForSelector('.row.file.active:has-text("Untitled")')
  await dk.keyboard.type('# Kitchen notes')
  await dk.waitForTimeout(1200) // autosave is 800ms idle
  assert.ok(
    (await names()).includes('Untitled'),
    'still Untitled while the cursor sits on the title line',
  )
  await dk.keyboard.type('\nbody')
  await dk.waitForSelector('.row.file:has-text("Kitchen notes")')
  assert.ok(await exists(dk, 'Kitchen notes.md'))
  assert.ok(!(await names()).includes('Untitled'), 'the placeholder name is gone')

  // a second note with the same heading must not overwrite the first
  await dk.click('.sidebar-header .icon-btn[title="New note"]')
  await dk.waitForSelector('.row.file.active:has-text("Untitled")')
  await dk.keyboard.type('# Kitchen notes\nsomething else')
  await dk.waitForTimeout(1500)
  assert.ok((await names()).includes('Untitled'), 'a taken name leaves the note as Untitled')
  assert.equal(
    await disk(dk, 'read', 'Kitchen notes.md'),
    '# Kitchen notes\nbody',
    'the original note was not clobbered',
  )

  // === icons ===
  // The header used to be text glyphs. If a name is wrong the import resolves to
  // nothing and the button renders empty, which looks like a styling bug.
  // prefix match: the hide button's title ends in a backslash, which a CSS
  // attribute selector would read as an escape
  for (const title of ['New note', 'New folder', 'Sort', 'Settings', 'Hide sidebar']) {
    const svg = await dk.$(`.sidebar-header .icon-btn[title^="${title}"] svg`)
    assert.ok(svg, `${title} renders an icon`)
    assert.ok(await svg.evaluate((el) => el.innerHTML.length > 20), `${title} icon has artwork`)
  }

  // === folders: create, rename, drag a note in and out, delete when empty ===
  await dk.click('.sidebar-header .icon-btn[title="New folder"]')
  const folderField = await dk.waitForSelector('.rename-input')
  await folderField.fill('Archive')
  await folderField.press('Enter')
  await dk.waitForSelector('[data-path="Archive"]')
  assert.ok(await exists(dk, 'Archive'), 'folder created on disk')

  await mouseDrag(dk, '[data-path="Kitchen notes.md"]', '[data-path="Archive"]')
  await dk.waitForSelector('[data-path="Archive/Kitchen notes.md"]')
  assert.ok(await exists(dk, 'Archive', 'Kitchen notes.md'), 'note dragged into the folder')
  assert.ok(!(await exists(dk, 'Kitchen notes.md')), 'and left the root')

  // renaming a folder has to take everything inside it along
  await clickRowAction(dk, 'Archive', 'Rename')
  const again = await dk.waitForSelector('.rename-input')
  await again.fill('Archived')
  await again.press('Enter')
  await dk.waitForSelector('[data-path="Archived/Kitchen notes.md"]')
  assert.ok(await exists(dk, 'Archived', 'Kitchen notes.md'), 'the note moved with its folder')

  // deleting a folder with anything in it must say so rather than take the notes down
  await clickRowAction(dk, 'Archived', 'Delete folder')
  assert.match(await dialogText(dk), /Delete folder/, 'asked before deleting')
  await answerDialog(dk)
  await dk.waitForFunction(() =>
    document.querySelector('.dialog-message')?.textContent?.includes('empty'),
  )
  assert.match(await dialogText(dk), /isn’t empty/, 'the refusal says why')
  await answerDialog(dk)
  await dk.waitForSelector('.dialog', { state: 'detached' })
  assert.ok(await exists(dk, 'Archived', 'Kitchen notes.md'), 'the note inside survived')

  // drag it back out: the empty space under the tree is the vault root
  const treeBox = await dk.$eval('.tree', (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.bottom - 12 }
  })
  const note = await centre(dk, '[data-path="Archived/Kitchen notes.md"]')
  await dk.mouse.move(note.x, note.y)
  await dk.mouse.down()
  await dk.mouse.move(note.x + 12, note.y, { steps: 2 })
  await dk.mouse.move(treeBox.x, treeBox.y, { steps: 8 })
  await dk.mouse.up()
  await dk.waitForSelector('[data-path="Kitchen notes.md"]')
  assert.ok(!(await exists(dk, 'Archived', 'Kitchen notes.md')), 'dragged back to the root')

  await clickRowAction(dk, 'Archived', 'Delete folder')
  await answerDialog(dk)
  await dk.waitForSelector('[data-path="Archived"]', { state: 'detached' })
  await dk.waitForSelector('.dialog', { state: 'detached' })
  assert.ok(!(await exists(dk, 'Archived')), 'an empty folder just goes')

  // === sorting ===
  await dk.evaluate(() => window.dispatchEvent(new Event('focus'))) // picks up disk changes
  await dk.waitForTimeout(400)

  const rootFiles = (order) => order.filter((p) => !p.includes('/') && p.endsWith('.md'))
  const byNameOrder = rootFiles(await treeOrder(dk))
  assert.deepEqual([...byNameOrder].sort(), byNameOrder, 'name sort is alphabetical')

  await dk.click('.sort-menu .icon-btn')
  await dk.click('.menu-item:has-text("Date edited")')
  await waitFor(async () => {
    const byDate = rootFiles(await treeOrder(dk))
    return Promise.all(byDate.map((file) => disk(dk, 'mtime', file)))
  }, (times) => times.length === byNameOrder.length && times.every((time, index) =>
    index === 0 || times[index - 1] >= time), 'newest notes sort first once timestamps load')
  await waitFor(() => readSetting(dk, 'mdd:sort'), (value) => value === 'date', 'sort choice persisted to disk')

  // manual: drag one note above another and the order is yours to keep
  await dk.click('.sort-menu .icon-btn')
  await dk.click('.menu-item:has-text("Manual")')
  const start = rootFiles(await treeOrder(dk))
  const [first, second] = [start[0], start[1]]
  // -8px lands in the upper half of the row, which means "insert before it"
  await mouseDrag(dk, `[data-path="${second}"]`, `[data-path="${first}"]`, -8)
  await waitFor(
    async () => rootFiles(await treeOrder(dk)).slice(0, 2),
    (got) => got[0] === second && got[1] === first,
    'the dragged note took the position above',
  )
  await waitFor(async () => {
    const order = JSON.parse(await readSetting(dk, 'mdd:manual-order') ?? '{}')['']
    return order?.indexOf(second) < order?.indexOf(first)
  }, Boolean, 'order persisted to disk')

  // Recent is a shortcut list, not a place — it must not be draggable
  assert.equal(
    await dk.$$eval('[data-nodrop] [data-path]', (els) => els.length),
    0,
    'recent rows are not drop targets',
  )

  // === touch: press and hold to drag, but a straight swipe still scrolls ===
  await disk(pad, 'write', 'Kitchen notes.md', await disk(dk, 'read', 'Kitchen notes.md'))
  await pad.evaluate(() => window.dispatchEvent(new Event('focus')))
  await pad.click('.sort-menu .icon-btn')
  await pad.click('.menu-item:has-text("Name")')
  await pad.waitForSelector('[data-path="folder"]')
  await pad.waitForSelector('[data-path="Kitchen notes.md"]')
  const swipeFrom = await centre(pad, '[data-path="Kitchen notes.md"]')
  await touchDrag(pad, swipeFrom, { x: swipeFrom.x, y: swipeFrom.y + 120 })
  await pad.waitForTimeout(300)
  assert.ok(
    await exists(pad, 'Kitchen notes.md'),
    'a swipe without a hold scrolls, it does not move the note',
  )

  const holdFrom = await centre(pad, '[data-path="Kitchen notes.md"]')
  const onto = await centre(pad, '[data-path="folder"]')
  await touchDrag(pad, holdFrom, onto, { hold: 550 })
  await pad.waitForSelector('[data-path="folder/Kitchen notes.md"]', { timeout: 5000 })
  assert.ok(await exists(pad, 'folder', 'Kitchen notes.md'), 'press-and-hold drag moved the note')

  // === keyboard and motion ===
  // The file list is a pile of divs, so without this it is mouse-only. One tab
  // stop for the tree, arrows within it.
  const focused = () =>
    dk.evaluate(() => document.activeElement?.getAttribute('data-path') ?? document.activeElement?.className)
  await dk.evaluate(() => document.querySelector('.tree').focus())
  const landed = await focused()
  assert.ok(landed?.endsWith('.md'), `tabbing into the tree lands on a note (got ${landed})`)

  const order = await treeOrder(dk)
  await dk.keyboard.press('Home')
  assert.equal(await focused(), order[0], 'Home goes to the top')
  await dk.keyboard.press('ArrowDown')
  assert.equal(await focused(), order[1], 'ArrowDown moves down the tree')
  await dk.keyboard.press('ArrowUp')
  assert.equal(await focused(), order[0], 'and ArrowUp comes back')
  await dk.keyboard.press('End')
  assert.equal(await focused(), order.at(-1), 'End goes to the bottom')

  // a folder opens and closes with the arrows rather than needing a click
  const folderRow = (await treeOrder(dk)).find((p) => !p.includes('.'))
  if (folderRow) {
    await dk.evaluate((p) => document.querySelector(`[data-path="${p}"]`).focus(), folderRow)
    const expanded = () => dk.getAttribute(`[data-path="${folderRow}"]`, 'aria-expanded')
    const before = await expanded()
    await dk.keyboard.press(before === 'true' ? 'ArrowLeft' : 'ArrowRight')
    assert.notEqual(await expanded(), before, 'arrow keys open and shut a folder')
    await dk.keyboard.press(before === 'true' ? 'ArrowRight' : 'ArrowLeft')
  }

  // Answering a dialog has to put the keyboard back where it came from, or every
  // confirm dumps you at the top of the page.
  const victim = (await treeOrder(dk)).find((p) => p.endsWith('.md'))
  await dk.hover(`[data-path="${victim}"]`)
  await dk.focus(`[data-path="${victim}"] [title="Delete"]`)
  await dk.keyboard.press('Enter')
  await dk.waitForSelector('.dialog')
  assert.ok(
    await dk.evaluate(() => document.querySelector('.dialog')?.contains(document.activeElement)),
    'focus moves into the dialog',
  )
  await dk.keyboard.press('Escape')
  await dk.waitForSelector('.dialog', { state: 'detached' })
  assert.equal(await dk.evaluate(() => document.activeElement?.title), 'Delete', 'and back to the trigger')
  assert.ok(await exists(dk, victim), 'Escape cancelled rather than deleted')

  // the sort button says whether its menu is open, and the arrows walk it
  assert.equal(await dk.getAttribute('.sort-menu .icon-btn', 'aria-expanded'), 'false')
  await dk.click('.sort-menu .icon-btn')
  assert.equal(await dk.getAttribute('.sort-menu .icon-btn', 'aria-expanded'), 'true')
  await dk.keyboard.press('ArrowDown')
  assert.ok(
    await dk.evaluate(() => document.activeElement?.classList.contains('menu-item')),
    'ArrowDown steps into the menu',
  )
  await dk.keyboard.press('Escape')
  await dk.waitForSelector('.menu', { state: 'detached' })

  // === search ===
  // A vault you cannot search is one you can only browse. Names come out of the
  // tree already in memory, bodies have to be read off the server, so the two
  // arrive separately and both have to land.
  await dk.click('.sidebar-header .icon-btn[title="New note"]')
  await dk.waitForSelector('.row.file.active:has-text("Untitled")')
  await dk.click('.cm-content') // the editor takes focus a beat after the row appears
  await dk.keyboard.type('# Zeppelin log\nthe hydrogen inventory needs checking')
  await dk.waitForSelector('[data-path="Zeppelin log.md"]')

  const results = () => dk.$$eval('.row.hit', (els) => els.map((e) => e.dataset.path))
  await dk.fill('.search-input', 'zepp')
  await waitFor(results, (r) => r.join() === 'Zeppelin log.md', 'a name match is listed')
  assert.equal(
    await dk.textContent('.row.hit mark'),
    'Zepp',
    'the matched run is marked, in the case the note actually spells it',
  )
  assert.equal(await dk.$$eval('.row.dir', (e) => e.length), 0, 'the tree gives way to the results')

  // a word in no note's name — this one costs a read per note
  await dk.fill('.search-input', 'hydrogen')
  await waitFor(results, (r) => r.join() === 'Zeppelin log.md', 'a body match is listed')
  assert.equal(
    await dk.textContent('.row.hit .hit-line'),
    'the hydrogen inventory needs checking',
    'and it shows the line it matched on',
  )

  // the field is where a search starts, so the results have to be reachable from it
  await dk.focus('.search-input')
  await dk.keyboard.press('ArrowDown')
  assert.equal(await focused(), 'Zeppelin log.md', 'ArrowDown steps from the field into the results')

  await dk.fill('.search-input', 'no-such-note-anywhere')
  await waitFor(
    () => dk.textContent('.section-label'),
    (t) => t === 'No matches',
    'an empty result says so rather than looking like an empty vault',
  )

  await dk.focus('.search-input')
  await dk.keyboard.press('Escape')
  await dk.waitForSelector('.row.dir')
  assert.equal(await dk.inputValue('.search-input'), '', 'Escape clears the field and the tree returns')

  // ⌘K is how anyone actually reaches the field
  await dk.evaluate(() => document.querySelector('.cm-content')?.focus())
  await dk.keyboard.press('Control+k')
  await waitFor(
    () => dk.evaluate(() => document.activeElement?.className),
    (c) => String(c).includes('search-input'),
    '⌘K puts the keyboard in the search field',
  )
  await dk.keyboard.press('Escape')

  // The drawer slides; the desktop column must not. It is toggled with ⌘\ dozens
  // of times a day, and animating a keyboard action makes it feel broken.
  if (!(await ph.$('.sidebar'))) {
    await ph.tap('.sidebar-toggle') // the rename check may have left it open
    await ph.waitForSelector('.sidebar')
  }
  assert.match(
    await ph.$eval('.sidebar', (el) => getComputedStyle(el).transitionProperty),
    /transform/,
    'the phone drawer slides in',
  )
  // duration, not property: with nothing declared the property computes to the
  // initial `all`, and only the 0s duration says it never actually moves
  assert.equal(
    await dk.$eval('.sidebar', (el) => getComputedStyle(el).transitionDuration),
    '0s',
    'the desktop sidebar has no transition — it is a keyboard toggle',
  )

  // === local folder vault ===
  const local = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  await local.addInitScript(() => {
    window.showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle('vault', { create: true })
  })
  const lo = await local.newPage()
  watchDialogs(lo, 'local')

  const onDisk = () =>
    lo.evaluate(async () => {
      const walk = async (dir, prefix) => {
        const out = []
        for await (const [name, handle] of dir.entries()) {
          if (name === '.memo') continue
          out.push(prefix + name + (handle.kind === 'directory' ? '/' : ''))
          if (handle.kind === 'directory') out.push(...(await walk(handle, `${prefix}${name}/`)))
        }
        return out
      }
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('vault', {
        create: true,
      })
      return (await walk(root, '')).sort()
    })

  await lo.goto(origin)
  await lo.evaluate(() => localStorage.setItem('mdd:tab-size', '4'))
  await lo.click('button:has-text("Open folder")')
  await lo.waitForSelector('.sidebar')
  assert.equal(await readSetting(lo, 'mdd:tab-size'), '4', 'a missing settings file imports legacy preferences')

  await lo.click('.sidebar-header .icon-btn[title="New note"]')
  await lo.waitForSelector('.row.file.active:has-text("Untitled")')
  await lo.waitForSelector('.cm-content:focus')
  await lo.keyboard.type('# Local note\nbody')
  await lo.waitForSelector('[data-path="Local note.md"]')

  await lo.click('.sidebar-header .icon-btn[title="New folder"]')
  const localField = await lo.waitForSelector('.rename-input')
  await localField.fill('Kept')
  await localField.press('Enter')
  await lo.waitForSelector('[data-path="Kept"]')
  assert.deepEqual(await onDisk(), ['Kept/', 'Local note.md'], 'folder made in the local vault')

  await mouseDrag(lo, '[data-path="Local note.md"]', '[data-path="Kept"]')
  await lo.waitForSelector('[data-path="Kept/Local note.md"]')
  assert.deepEqual(
    await onDisk(),
    ['Kept/', 'Kept/Local note.md'],
    'the note moved into the folder and left nothing behind',
  )

  // the recursive case: renaming the folder has to carry the note with it
  await clickRowAction(lo, 'Kept', 'Rename')
  const localAgain = await lo.waitForSelector('.rename-input')
  await localAgain.fill('Moved')
  await localAgain.press('Enter')
  await lo.waitForSelector('[data-path="Moved/Local note.md"]')
  assert.deepEqual(await onDisk(), ['Moved/', 'Moved/Local note.md'], 'folder rename moved its note')
  // the heading's `#` is hidden by the live preview once the cursor leaves the line
  assert.equal(
    await lo.textContent('.cm-content'),
    'Local notebody',
    'and the open note still reads its contents from the new path',
  )

  const localTree = await lo.$eval('.tree', (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.bottom - 12 }
  })
  const localNote = await centre(lo, '[data-path="Moved/Local note.md"]')
  await lo.mouse.move(localNote.x, localNote.y)
  await lo.mouse.down()
  await lo.mouse.move(localNote.x + 12, localNote.y, { steps: 2 })
  await lo.mouse.move(localTree.x, localTree.y, { steps: 8 })
  await lo.mouse.up()
  await lo.waitForSelector('[data-path="Local note.md"]')

  await clickRowAction(lo, 'Moved', 'Delete folder')
  await answerDialog(lo)
  await lo.waitForSelector('[data-path="Moved"]', { state: 'detached' })
  assert.deepEqual(await onDisk(), ['Local note.md'], 'the emptied folder was removed')

  // Reduced motion means fewer and gentler, not none: the fade still explains
  // that something arrived, only the movement goes.
  await lo.emulateMedia({ reducedMotion: 'reduce' })
  await clickRowAction(lo, 'Local note.md', 'Delete')
  await lo.waitForSelector('.dialog')
  const motion = await lo.$eval('.dialog', (el) => {
    const s = getComputedStyle(el)
    return { transform: s.transform, props: s.transitionProperty }
  })
  assert.equal(motion.transform, 'none', 'reduced motion drops the scale')
  assert.match(motion.props, /opacity/, 'and keeps the fade')
  await lo.click('.dialog .btn:has-text("Cancel")')
  await lo.emulateMedia({ reducedMotion: null })


  // External writers use real File System Access while the note is open.
  const math = [
    'Inline $x^2$ and \\(y^2\\). A price is $5.',
    '',
    '$$', '\\begin{aligned} x &= 1 \\\\ y &= 2 \\end{aligned}', '$$',
    '',
    '\\[\\Var(X)=1\\]',
    '',
    'INLINE_CODE',
    '',
    'FENCE', '$notmath$', 'FENCE',
    '',
  ].join('\n')
  const mathText = math.replace('INLINE_CODE', () => String.fromCharCode(96) + '$code$' + String.fromCharCode(96))
    .replaceAll('FENCE', String.fromCharCode(96).repeat(3))
  await disk(lo, 'write', 'Math.md', mathText)
  await lo.evaluate(() => window.dispatchEvent(new Event('focus')))
  await lo.click('[data-path="Math.md"]')
  await waitFor(
    () => lo.locator('.cm-content .memo-inline-math, .cm-content .memo-display-math').evaluateAll((widgets) =>
      widgets.map((widget) => widget.querySelector('annotation')?.textContent)),
    (formulas) => formulas.length === 4 && formulas.every(Boolean),
    'all four math delimiters render',
  )
  await lo.locator('.cm-content').press('Control+End')
  await lo.keyboard.insertText('Memo edit')
  await lo.keyboard.press('Control+s')
  await waitFor(() => disk(lo, 'read', 'Math.md'), (text) => text === mathText + 'Memo edit', 'math source round trips')
  await local.grantPermissions(['clipboard-read', 'clipboard-write'])
  await lo.keyboard.press('Shift+Home')
  await lo.click('button:has-text("Copy AI context")')
  assert.match(await lo.evaluate(() => navigator.clipboard.readText()), /^Math\.md:\d+\n\nMemo edit$/)

  await lo.keyboard.press('End')
  await lo.keyboard.insertText(' and another draft edit')
  await disk(lo, 'write', 'Math.md', mathText + 'External edit')
  await lo.keyboard.press('Control+s')
  await lo.click('button:has-text("Review external change")')
  assert.match(await lo.locator('textarea').nth(0).inputValue(), /another draft edit$/)
  assert.equal(await lo.locator('textarea').nth(1).inputValue(), mathText + 'External edit')
  assert.equal(await disk(lo, 'read', 'Math.md'), mathText + 'External edit')
  await lo.locator('textarea').nth(0).fill(mathText + 'Merged edits')
  await lo.click('button:has-text("Save merged draft")')
  await waitFor(() => disk(lo, 'read', 'Math.md').catch(() => null), (text) => text === mathText + 'Merged edits', 'reviewed merge saves')

  await lo.locator('.cm-content').focus()
  await lo.keyboard.press('Control+End')
  await lo.keyboard.insertText(' unsaved')
  await disk(lo, 'remove', 'Math.md')
  await lo.keyboard.press('Control+s')
  await lo.click('button:has-text("Review external change")')
  assert.match(await lo.locator('.conflict-review h2').textContent(), /removed/)
  assert.match(await lo.locator('textarea').inputValue(), /unsaved$/)
  assert.equal(await exists(lo, 'Math.md'), false, 'autosave does not recreate a deleted file')
  await lo.click('button:has-text("Discard draft")')
  // Vim mode can be enabled without reloading the note or replacing its buffer.
  await lo.click('[data-path="Local note.md"]')
  await lo.waitForSelector('.cm-content')
  await lo.click('.sidebar-header [title="Settings"]')
  await lo.getByRole('checkbox', { name: 'Vim mode' }).check()
  await lo.getByLabel('Vim key mappings').fill('unsupported config')
  await lo.getByRole('button', { name: 'Save mappings' }).click()
  assert.match(await lo.getByRole('alert').textContent(), /Line 1/)
  await lo.getByLabel('Vim key mappings').fill('inoremap jk <Esc>\nnnoremap h $\nvnoremap L $')
  await lo.getByRole('button', { name: 'Save mappings' }).click()
  await waitFor(
    () => lo.getByRole('button', { name: 'Save mappings' }).isEnabled(),
    (enabled) => !enabled,
    'settings save the key mappings',
  )
  await lo.keyboard.press('Escape')
  await lo.waitForSelector('.cm-vim-panel')
  await lo.keyboard.press('j')
  await lo.keyboard.press('h')
  await lo.keyboard.press('a')
  await lo.keyboard.type(' Vim')
  await lo.keyboard.type('jk', { delay: 350 })
  await lo.keyboard.type(':w')
  await lo.keyboard.press('Enter')
  await waitFor(
    () => disk(lo, 'read', 'Local note.md'),
    (text) => text === '# Local note\nbody Vim',
    'custom motion, jk, and :w preserve Markdown',
  )
  await lo.keyboard.type('yy')
  await waitFor(
    () => lo.evaluate(() => navigator.clipboard.readText()),
    (text) => text === 'body Vim\n',
    'Vim yank copies the entire line to the system clipboard',
  )
  await lo.evaluate(() => navigator.clipboard.writeText('unrelated text'))
  await lo.keyboard.type('dd')
  await waitFor(() => lo.evaluate(() => navigator.clipboard.readText()),
    (text) => text === 'body Vim\n', 'dd copies the deleted line to the system clipboard')
  await lo.keyboard.press('p')
  await waitFor(() => lo.locator('.cm-content').textContent(), (text) => text?.endsWith('body Vim'),
    'plain p pastes the deleted line')
  await lo.evaluate(() => navigator.clipboard.writeText(' from clipboard'))
  await lo.keyboard.press('p')
  await waitFor(
    () => lo.locator('.cm-content').textContent(),
    (text) => text?.includes('from clipboard'),
    'Vim clipboard register pastes externally copied text',
  )
  await lo.keyboard.press('u')
  await waitFor(
    () => lo.locator('.cm-content').textContent(),
    (text) => text?.endsWith('body Vim'),
    'undo leaves earlier edits intact',
  )
  await lo.keyboard.type(':w')
  await lo.keyboard.press('Enter')
  await waitFor(
    () => disk(lo, 'read', 'Local note.md'),
    (text) => text === '# Local note\nbody Vim',
    'undo restores the original note after clipboard paste',
  )
  await lo.evaluate(() => navigator.clipboard.writeText('Windows clipboard\r\n'))
  await lo.keyboard.type('2P')
  await waitFor(
    () => lo.locator('.cm-content').textContent(),
    (text) => text?.includes('Windows clipboardWindows clipboardbody Vim'),
    'Vim clipboard paste handles CRLF, linewise put before, and counts',
  )
  await lo.keyboard.press('u')
  await lo.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'readText', {
      configurable: true,
      value: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')),
    })
  })
  await lo.keyboard.type('"+p')
  await waitFor(() => dialogText(lo), (text) => text?.includes('Clipboard read blocked'),
    'Vim reports blocked clipboard access')
  await answerDialog(lo)
  await lo.evaluate(() => Reflect.deleteProperty(navigator.clipboard, 'readText'))
  await lo.locator('.cm-content').focus()
  await lo.keyboard.type('""p')
  await waitFor(() => lo.locator('.cm-content').textContent(),
    (text) => text?.includes('body Vimbody Vim'), 'the explicitly selected unnamed register still works')
  await lo.keyboard.press('u')
  await lo.keyboard.press('i')
  await lo.keyboard.press('j')
  await lo.locator('.cm-content').evaluate((editor) => {
    editor.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    editor.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
  })
  await lo.keyboard.type('jk')
  await lo.keyboard.type(':w')
  await lo.keyboard.press('Enter')
  await waitFor(() => disk(lo, 'read', 'Local note.md'),
    (text) => text?.includes('j') && !text.includes('jk') && !text.includes(':w'),
    'jk works after a composition boundary and retains preceding input')
  await lo.keyboard.press('u')
  await lo.keyboard.type(':w')
  await lo.keyboard.press('Enter')
  await waitFor(() => disk(lo, 'read', 'Local note.md'),
    (text) => text === '# Local note\nbody Vim', 'undo restores text from before the composition')
  await lo.click('.sidebar-header [title="Settings"]')
  assert.match(await lo.getByLabel('Vim key mappings').inputValue(), /nnoremap h/)
  await lo.getByRole('checkbox', { name: 'Vim mode' }).uncheck()
  await lo.keyboard.press('Escape')
  await lo.waitForSelector('.cm-vim-panel', { state: 'detached' })

  // Tabs reuse open paths and preserve a conflicting draft during navigation.
  await disk(lo, 'write', 'Second.md', '# Second\n\n**Other note**\n\n- Item with $x^2$\n\n`code`\n\n<em>raw HTML</em>\n\n[[Local note|Wiki target]]\n\n[Markdown target](Local%20note.md)\n\n```js\nconst n = 1\n```')
  await lo.evaluate(() => window.dispatchEvent(new Event('focus')))
  await lo.locator('.tree [data-path="Second.md"]').click()
  const tabs = lo.getByRole('navigation', { name: 'Open notes' })
  const firstTab = tabs.getByRole('button', { name: 'Local note', exact: true })
  const secondTab = tabs.getByRole('button', { name: 'Second', exact: true })
  await secondTab.waitFor()
  await firstTab.click()
  await waitFor(() => firstTab.getAttribute('aria-current'), (value) => value === 'page', 'switch to the first note')
  await lo.locator('.cm-content').press('Control+End')
  await lo.keyboard.insertText(' tab draft')
  await disk(lo, 'write', 'Local note.md', '# Local note\n\nExternal tab edit')
  await secondTab.click()
  await waitFor(() => secondTab.getAttribute('aria-current'), (value) => value === 'page', 'switch away from a conflict')
  assert.equal(await tabs.locator('.note-tab').count(), 2, 'switching reuses tabs')
  await tabs.getByRole('button', { name: 'Close Local note.md', exact: true }).click()
  await lo.getByRole('button', { name: 'Review external change' }).click()
  assert.match(await lo.locator('.conflict-review textarea').first().inputValue(), /tab draft$/)
  await lo.getByRole('button', { name: 'Discard draft and reload' }).click()
  await tabs.getByRole('button', { name: 'Close Local note.md', exact: true }).click()
  await waitFor(() => secondTab.getAttribute('aria-current'), (value) => value === 'page', 'close selects the neighbor')
  assert.equal(await tabs.locator('.note-tab').count(), 1, 'close removes the tab')
  assert.match(await disk(lo, 'read', 'Local note.md'), /External tab edit$/, 'closing preserves the external edit')

  await lo.click('.sidebar-header [title="Settings"]')
  await lo.getByLabel('New note folder').fill('Research/Notes')
  await lo.getByLabel('Image attachment folder').fill('Research/Images')
  await lo.locator('.settings-panel').getByLabel('New note', { exact: true }).press('Control+Alt+m')
  await lo.locator('.settings-panel').getByLabel('Search notes', { exact: true }).press('Control+Alt+k')
  await lo.getByRole('button', { name: 'Save preferences' }).click()
  await lo.getByText('Preferences saved').waitFor()
  await lo.keyboard.press('Escape')
  await lo.keyboard.press('Control+Alt+k')
  await waitFor(() => lo.locator('.search-input').evaluate((el) => el === document.activeElement), Boolean, 'custom search shortcut focuses search')
  await lo.keyboard.press('Control+Alt+m')
  await waitFor(() => exists(lo, 'Research', 'Notes', 'Untitled.md'), Boolean, 'new notes use the configured folder')
  const notesSection = lo.getByRole('button', { name: 'Notes', exact: true })
  await notesSection.click()
  assert.equal(await notesSection.getAttribute('aria-expanded'), 'false')
  await lo.locator('.tree [data-path="Research"]').waitFor({ state: 'detached' })
  await notesSection.click()
  await lo.locator('.tree [data-path="Research"]').waitFor()
  const recentSection = lo.getByRole('button', { name: 'Recent', exact: true })
  await recentSection.click()
  assert.equal(await recentSection.getAttribute('aria-expanded'), 'false')

  const editor = lo.locator('.cm-content')
  await editor.waitFor()
  await editor.evaluate((element) => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
    const transfer = new DataTransfer()
    transfer.items.add(new File([png], 'plot.png', { type: 'image/png' }))
    transfer.items.add(new File([png], 'plot.png', { type: 'image/png' }))
    const rect = element.getBoundingClientRect()
    element.dispatchEvent(new DragEvent('drop', {
      bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.left + 30, clientY: rect.top + 55,
    }))
  })
  await waitFor(async () => await exists(lo, 'Research', 'Images', 'plot 1.png'), Boolean, 'attachment filenames do not collide')
  await waitFor(
    () => disk(lo, 'read', 'Research/Notes/Untitled.md'),
    (text) => text.includes('![[Research/Images/plot.png]]') && text.includes('![[Research/Images/plot 1.png]]'),
    'dropped images insert vault-relative links',
  )
  await editor.press('Control+End')
  await lo.keyboard.insertText('\n![[Second#Second]]\n')
  await editor.press('Control+End')
  await lo.waitForSelector('.cm-note-embed h1:has-text("Second")')
  await lo.waitForSelector('.cm-note-embed strong:has-text("Other note")')
  await lo.waitForSelector('.cm-note-embed li .katex')
  await lo.waitForSelector('.cm-note-embed code:has-text("code")')
  assert.equal(await lo.locator('.cm-note-embed em').count(), 0, 'raw HTML stays inert')
  await waitFor(
    () => editor.locator('img.cm-image').evaluateAll((images) => images.filter((image) => image.complete && image.naturalWidth > 0).length),
    (count) => count === 2,
    'dropped image links render',
  )

  const noteTabs = lo.getByRole('navigation', { name: 'Open notes' })
  await lo.locator('.cm-note-embed').getByRole('link', { name: 'Wiki target' }).click()
  await waitFor(() => noteTabs.getByRole('button', { name: 'Local note', exact: true }).getAttribute('aria-current'), (value) => value === 'page', 'wikilink in note embed opens the target')
  const reopenEmbed = async () => {
    await noteTabs.getByRole('button', { name: 'Untitled', exact: true }).click()
    await editor.press('Control+End')
    await lo.locator('.cm-note-embed').waitFor()
  }
  await reopenEmbed()
  await lo.locator('.cm-note-embed').getByRole('link', { name: 'Markdown target' }).click()
  await waitFor(() => noteTabs.getByRole('button', { name: 'Local note', exact: true }).getAttribute('aria-current'), (value) => value === 'page', 'Markdown link in note embed opens the target')
  await reopenEmbed()
  await lo.locator('.cm-note-embed').getByRole('button', { name: 'Open note' }).click()
  await waitFor(() => noteTabs.getByRole('button', { name: 'Second', exact: true }).getAttribute('aria-current'), (value) => value === 'page', 'note embed opens its source')
  await editor.getByRole('button', { name: 'Copy code' }).click()
  await waitFor(() => lo.evaluate(() => navigator.clipboard.readText()), (text) => text === 'const n = 1', 'copy excludes fence delimiters and language')

  await lo.setViewportSize({ width: 900, height: 450 })
  await lo.click('.sidebar-header [title="Settings"]')
  const settings = lo.getByRole('dialog', { name: 'Settings' })
  await settings.getByLabel('Image attachment location').selectOption('same')
  await settings.getByRole('button', { name: 'Save preferences' }).click()
  await settings.getByText('Preferences saved').waitFor()
  await settings.getByRole('button', { name: 'Vesper' }).click()
  await settings.getByRole('button', { name: 'Close', exact: true }).click()
  await settings.waitFor({ state: 'detached' })
  await lo.setViewportSize({ width: 1280, height: 800 })
  await lo.locator('.cm-content').press('Control+End')
  await lo.keyboard.insertText('\n\n## Outline update')
  await lo.keyboard.press('Control+s')
  const addedHeading = lo.locator('.outline-item', { hasText: 'Outline update' })
  await addedHeading.waitFor()
  await addedHeading.click()
  assert.match(await lo.locator('.cm-content').textContent(), /Outline update/)

  const noteTitle = lo.getByRole('textbox', { name: 'Note title' })
  assert.equal(await noteTitle.inputValue(), 'Second')
  await noteTitle.fill('Discarded title')
  await noteTitle.press('Escape')
  assert.equal(await noteTitle.inputValue(), 'Second', 'Escape discards the title edit')
  const original = await disk(lo, 'read', 'Second.md')
  await noteTitle.fill('Research title')
  await noteTitle.press('Enter')
  await waitFor(() => exists(lo, 'Research title.md'), Boolean, 'title field renames the note')
  await waitFor(() => exists(lo, 'Second.md'), (exists) => !exists, 'the old path is removed')
  assert.equal(await disk(lo, 'read', 'Research title.md'), original, 'the title is separate from Markdown contents')
  await waitFor(() => noteTitle.inputValue(), (value) => value === 'Research title', 'title hides the extension')
  await noteTabs.getByRole('button', { name: 'Research title', exact: true }).waitFor()

  await lo.click('.sidebar-header [title="Settings"]')
  await lo.getByRole('checkbox', { name: 'Vim mode' }).check()
  await lo.keyboard.press('Escape')
  await lo.waitForSelector('.cm-vim-panel')
  await lo.keyboard.press('i')
  await lo.keyboard.type('[[Untit')
  const candidate = lo.getByRole('option', { name: /Untitled.*Research\/Notes/ })
  await candidate.waitFor()
  await lo.keyboard.press('Enter')
  await lo.keyboard.type('jk')
  await lo.keyboard.type(':w')
  await lo.keyboard.press('Enter')
  await waitFor(
    () => disk(lo, 'read', 'Research title.md'),
    (text) => text.includes('[[Research/Notes/Untitled]]'),
    'Vim Insert mode accepts a vault-relative wikilink completion',
  )

  await waitFor(() => readSetting(lo, 'mdd:theme'), (value) => value === 'vesper', 'theme is in the vault settings file')
  await lo.evaluate(() => {
    localStorage.setItem('mdd:theme', 'light')
    localStorage.setItem('memo:vim-enabled', 'false')
  })
  await lo.reload()
  await lo.waitForSelector('.cm-vim-panel')
  assert.equal(await lo.locator('html').getAttribute('data-theme'), 'vesper', 'vault settings win on reload')
  assert.equal(await readSetting(lo, 'memo:vim-enabled'), 'true')

  await disk(lo, 'write', 'Render.md', [
    'Render check', '', '$$', 'x + 1', '$$', '', '$\\unknownMemoCommand$', '',
    'https://example.org/plain and [Labeled](https://example.org/labeled)', '',
    'Ungrouped $\\mathbb Q$ and padded $ \\mathbb Q $.', '',
    'FENCEjs', 'const message = "Memo"', 'FENCE', '',
    '| $\\mathbb Q$ | Text |', '| --- | ---: |',
    '| **\\(x^2\\)** | a \\| b |',
    '| $$y^2$$ | test |', '| | Last cell |', '',
  ].join('\n').replaceAll('FENCE', String.fromCharCode(96).repeat(3)))
  await lo.evaluate(() => window.dispatchEvent(new Event('focus')))
  await lo.locator('.tree [data-path="Render.md"]').click()
  await lo.waitForSelector('.memo-display-math .katex')
  await lo.waitForSelector('a.cm-web-link[href="https://example.org/labeled"]:has-text("Labeled")')
  await local.route('https://example.org/plain', (route) => route.fulfill({ body: 'Link destination' }))
  const [linkTab] = await Promise.all([
    lo.waitForEvent('popup'),
    lo.getByRole('link', { name: 'https://example.org/plain' }).click(),
  ])
  await linkTab.waitForLoadState()
  assert.equal(linkTab.url(), 'https://example.org/plain')
  await linkTab.close()
  await lo.bringToFront()
  await waitFor(() => lo.locator('.cm-line .memo-inline-math .katex annotation').allTextContents(),
    (values) => values.filter((value) => value.includes('mathbb Q')).length === 2,
    'ungrouped TeX renders with and without padding')
  await lo.waitForSelector('.memo-math-error:has-text("LaTeX error")')
  await lo.waitForSelector('.memo-code-keyword:has-text("const")')
  await lo.keyboard.press('i')
  await waitFor(
    () => lo.locator('.cm-cursor:not(.cm-fat-cursor)').first().evaluate((el) => {
      const cursor = getComputedStyle(el)
      return cursor.display !== 'none' && cursor.borderLeftColor === getComputedStyle(el.closest('.cm-editor')).color
    }),
    Boolean,
    'Vim Insert caret inherits the visible theme color',
  )
  await lo.locator('.memo-display-math').first().click()
  await lo.keyboard.insertText(' ')
  await lo.keyboard.type('jk:w')
  await lo.keyboard.press('Enter')
  await waitFor(() => disk(lo, 'read', 'Render.md').catch(() => null),
    (text) => text?.includes('$$ \nx + 1'), 'clicking display math exposes its source in Vim Insert mode')
  await lo.click('.sidebar-header [title="Settings"]')
  await lo.getByRole('checkbox', { name: 'Code syntax highlighting' }).uncheck()
  await lo.keyboard.press('Escape')
  await lo.waitForSelector('.memo-code-keyword', { state: 'detached' })

  const mathTable = lo.locator('.cm-table')
  await mathTable.scrollIntoViewIfNeeded()
  await mathTable.locator('th .katex').waitFor()
  await mathTable.locator('td strong .katex').waitFor()
  await mathTable.locator('td .katex-display').waitFor()
  assert.equal(await mathTable.locator('td').nth(1).textContent(), 'a | b')
  assert.deepEqual(await mathTable.locator('tr').last().locator('td').allTextContents(), ['', 'Last cell'])
  await mathTable.locator('td').first().click()
  await mathTable.waitFor({ state: 'detached' })
  assert.match(await lo.locator('.cm-content').textContent(), /\| --- \| ---: \|/)

  const more = lo.getByRole('button', { name: 'More note actions' })
  await more.click()
  await lo.getByRole('menuitem', { name: 'Pin to sidebar' }).click()
  await waitFor(async () => JSON.parse(await readSetting(lo, 'mdd:pinned') ?? '[]'),
    (pins) => pins.includes('Render.md'), 'note menu pins the current file')
  await more.click()
  await lo.getByRole('menuitem', { name: 'Copy vault-relative path' }).click()
  await waitFor(() => lo.evaluate(() => navigator.clipboard.readText()),
    (text) => text === 'Render.md', 'note menu copies its path')
  await more.click()
  await lo.getByRole('menuitem', { name: 'Move to folder…' }).click()
  const moveNote = lo.getByRole('dialog', { name: 'Move note' })
  await moveNote.getByRole('textbox', { name: 'Filter folders' }).fill('Research/Notes')
  await moveNote.getByRole('button', { name: 'Research/Notes', exact: true }).click()
  await moveNote.waitFor({ state: 'detached' })
  await waitFor(() => exists(lo, 'Research', 'Notes', 'Render.md'), Boolean, 'note menu moves the current file')
  assert.equal(await exists(lo, 'Render.md'), false)
  await waitFor(async () => JSON.parse(await readSetting(lo, 'mdd:pinned') ?? '[]'),
    (pins) => pins.includes('Research/Notes/Render.md') && !pins.includes('Render.md'),
    'pin follows the note after moving')
  await more.click()
  await lo.getByRole('menuitem', { name: 'Copy wikilink' }).click()
  await waitFor(() => lo.evaluate(() => navigator.clipboard.readText()),
    (text) => text === '[[Research/Notes/Render]]', 'note menu copies a wikilink for the new path')

  await more.click()
  await lo.getByRole('menuitem', { name: 'Pin tab', exact: true }).click()
  const pinnedPath = 'Research/Notes/Render.md'
  const tabsFor = (path) => lo.locator('.note-tab-name[title="' + path + '"]')
  await waitFor(async () => JSON.parse(await readSetting(lo, 'memo:pinned-tabs') ?? '[]'),
    (pins) => pins.includes(pinnedPath), 'pinned tab is saved in the vault')
  await tabsFor('Research title.md').click()
  await waitFor(() => readSetting(lo, 'mdd:last-file'),
    (path) => path === 'Research title.md', 'active tab is saved')
  await lo.reload()
  await tabsFor(pinnedPath).waitFor()
  await waitFor(() => tabsFor('Research title.md').getAttribute('aria-current'),
    (value) => value === 'page', 'restores ordinary tabs and active selection by default')
  await lo.click('.sidebar-header [title="Settings"]')
  await lo.getByRole('checkbox', { name: 'Restore unpinned tabs' }).uncheck()
  await lo.keyboard.press('Escape')
  await waitFor(() => readSetting(lo, 'memo:restore-tabs'),
    (value) => value === 'false', 'ordinary tab preference is saved')
  await lo.reload()
  await waitFor(() => tabsFor(pinnedPath).getAttribute('aria-current'),
    (value) => value === 'page', 'pinned tab restores even when ordinary tabs are disabled')
  assert.equal(await lo.locator('.note-tab').count(), 1)

  await lo.locator('.tree [data-path="Research title.md"]').first().click()
  await waitFor(() => tabsFor('Research title.md').getAttribute('aria-current'),
    (value) => value === 'page', 'opens another note before using the tab context menu')
  await tabsFor(pinnedPath).click({ button: 'right' })
  await lo.getByRole('menuitem', { name: 'Unpin tab', exact: true }).waitFor()
  await lo.getByRole('menuitem', { name: 'Copy vault-relative path' }).click()
  await waitFor(() => lo.evaluate(() => navigator.clipboard.readText()),
    (text) => text === pinnedPath, 'right-click menu targets the inactive tab')
  assert.equal(await tabsFor('Research title.md').getAttribute('aria-current'), 'page')
  await tabsFor(pinnedPath).click({ button: 'right' })
  await lo.getByRole('menuitem', { name: 'Rename note' }).click()
  await waitFor(() => lo.getByRole('textbox', { name: 'Note title' }).evaluate((input) =>
    input === document.activeElement && input.value === 'Render'), Boolean, 'rename focuses the target tab title')

  await lo.keyboard.press('Escape')
  const explorerNote = lo.locator('.tree [data-path="Research title.md"]').first()
  await explorerNote.click({ button: 'right' })
  await lo.getByRole('menuitem', { name: 'Copy wikilink' }).click()
  await waitFor(() => lo.evaluate(() => navigator.clipboard.readText()),
    (text) => text === '[[Research title]]', 'explorer menu copies the clicked note link')
  assert.equal(await tabsFor(pinnedPath).getAttribute('aria-current'), 'page')

  const explorerFolder = (path) => lo.locator('.tree [data-kind="dir"][data-path="' + path + '"]')
  await explorerFolder('Research').click({ button: 'right' })
  await lo.getByRole('menuitem', { name: 'Move to folder…' }).click()
  const moveFolder = lo.getByRole('dialog', { name: 'Move folder' })
  await moveFolder.waitFor()
  assert.equal(await moveFolder.getByRole('button', { name: /^Research/ }).count(), 0)
  await moveFolder.getByRole('button', { name: 'Cancel' }).click()
  await explorerFolder('Research').click({ button: 'right' })
  await lo.getByRole('menuitem', { name: 'Rename folder' }).click()
  const folderName = explorerFolder('Research').locator('.rename-input')
  await folderName.fill('Math')
  await folderName.press('Enter')
  await waitFor(() => exists(lo, 'Math', 'Notes', 'Render.md'), Boolean,
    'explorer renames a folder with an open note')

  await disk(lo, 'write', '.memo/theme.css', ':root { --test-vault-theme: applied; }')
  const themeValue = () => lo.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--test-vault-theme').trim())
  assert.equal(await themeValue(), '')
  await lo.click('.sidebar-header [title="Settings"]')
  const customTheme = lo.getByRole('checkbox', { name: 'Load .memo/theme.css' })
  await customTheme.check()
  await waitFor(themeValue, (value) => value === 'applied', 'vault CSS is applied when enabled')
  await waitFor(() => readSetting(lo, 'memo:custom-css'), (value) => value === 'true',
    'vault CSS toggle is persisted')
  await disk(lo, 'write', '.memo/theme.css', ':root { --test-vault-theme: revised; }')
  await lo.evaluate(() => window.dispatchEvent(new Event('focus')))
  await waitFor(themeValue, (value) => value === 'revised', 'vault CSS refreshes on focus')
  await customTheme.uncheck()
  await waitFor(themeValue, (value) => value === '', 'disabling vault CSS removes it')
  await lo.keyboard.press('Escape')

  await lo.locator('.outline-header').getByRole('button', { name: 'Hide outline' }).click()
  await lo.locator('.outline').waitFor({ state: 'detached' })
  await waitFor(() => readSetting(lo, 'memo:outline-open'), (value) => value === 'false',
    'outline visibility is saved')
  await lo.locator('.note-title').getByRole('button', { name: 'Show outline' }).click()
  await lo.locator('.outline').waitFor()
  await lo.locator('.outline-header').getByRole('button', { name: 'Hide outline' }).click()

  await lo.click('.sidebar-header [title="Settings"]')
  await lo.getByRole('checkbox', { name: 'Restore unpinned tabs' }).check()
  await lo.getByRole('checkbox', { name: 'Vim mode' }).uncheck()
  await lo.getByRole('textbox', { name: 'Daily notes folder' }).fill('Journal/Day')
  await lo.getByRole('button', { name: 'Save preferences' }).click()
  await waitFor(() => readSetting(lo, 'memo:folder:daily'), (value) => value === 'Journal/Day',
    'daily note folder preference is saved')
  await lo.keyboard.press('Escape')

  const renderPath = 'Math/Notes/Render.md'
  const researchPath = 'Research title.md'
  const tab = (path) => lo.locator('.note-tab[data-tab="' + path + '"]')
  const pane = (path) => lo.getByRole('region', { name: 'Editor group for ' + path })
  const tabOrder = () => lo.locator('.note-tab').evaluateAll((rows) => rows.map((row) => row.dataset.tab))

  await tab(researchPath).dragTo(tab(renderPath), { targetPosition: { x: 4, y: 15 } })
  await waitFor(tabOrder, (tabs) => tabs.join('|') === [researchPath, renderPath].join('|'),
    'dragging a tab before another tab changes the order')
  await pane(researchPath).waitFor()
  const body = pane(researchPath).locator('.editor-pane-body')
  let bounds = await body.boundingBox()
  await tab(renderPath).dragTo(body, { targetPosition: { x: bounds.width - 12, y: bounds.height / 2 } })
  await lo.locator('.editor-split.horizontal').waitFor()
  await pane(researchPath).locator('.pane-preview').waitFor()
  await pane(renderPath).locator('.cm-content').waitFor()
  assert.equal(await lo.locator('.cm-content').count(), 1, 'split groups share the active editor')

  const dateName = await lo.evaluate(() => {
    const today = new Date()
    return [today.getFullYear(), today.getMonth() + 1, today.getDate()]
      .map((part) => String(part).padStart(2, '0')).join('-')
  })
  const dailyPath = 'Journal/Day/' + dateName + '.md'
  const dailyButton = lo.getByRole('button', { name: 'Open today’s daily note' })
  await dailyButton.click()
  await pane(dailyPath).locator('.cm-content').waitFor()
  await lo.keyboard.insertText('Daily note body')
  const dailyBody = pane(dailyPath).locator('.editor-pane-body')
  bounds = await dailyBody.boundingBox()
  await tab(dailyPath).dragTo(dailyBody, { targetPosition: { x: bounds.width / 2, y: bounds.height - 20 } })
  await lo.locator('.editor-split.vertical').waitFor()
  await waitFor(() => disk(lo, 'read', dailyPath), (text) => text === 'Daily note body',
    'moving an edited tab to a bottom split preserves its contents')
  await dailyButton.click()
  assert.equal(await tab(dailyPath).count(), 1, 'opening Daily Note again reuses the existing tab')
  await pane(researchPath).locator('.open-note-embed').click()
  await pane(researchPath).locator('.cm-content').waitFor()
  await waitFor(() => readSetting(lo, 'memo:tab-layout'), (value) => value?.includes('"vertical"'),
    'split layout is saved')
  await waitFor(() => readSetting(lo, 'mdd:last-file'), (value) => value === researchPath,
    'active split group is saved')

  await lo.reload()
  await lo.locator('.editor-split.horizontal .editor-split.vertical').waitFor()
  await pane(researchPath).locator('.cm-content').waitFor()
  await lo.locator('.note-title').getByRole('button', { name: 'Show outline' }).waitFor()
  assert.equal(await lo.locator('.outline').count(), 0, 'outline stays hidden after reload')
  await tab(dailyPath).getByRole('button', { name: 'Close ' + dailyPath }).click()
  await lo.locator('.editor-split.vertical').waitFor({ state: 'detached' })
  assert.equal(await lo.locator('.editor-pane').count(), 2, 'closing the last tab collapses its group')

  await disk(lo, 'write', 'Templates/Daily.md', '# {{title}}\nDate <% tp.date.now("YYYY/MM/DD") %>\n<< [[<% tp.date.now("YYYY-MM-DD", -1) %>]] | [[<% tp.date.now("YYYY-MM-DD", 1) %>]] >>\n')
  await disk(lo, 'write', 'Templates/Entry.md', '\nEntry for {{date}}')
  await lo.evaluate(() => window.dispatchEvent(new Event('focus')))
  await lo.click('.sidebar-header [title="Settings"]')
  await lo.getByRole('textbox', { name: 'Daily note template' }).fill('Templates/Daily.md')
  await lo.getByRole('button', { name: 'Save preferences' }).click()
  await waitFor(() => readSetting(lo, 'memo:daily-template'), (value) => value === 'Templates/Daily.md',
    'daily template preference is saved')
  await lo.keyboard.press('Escape')
  await lo.getByRole('button', { name: 'Show calendar' }).click()
  const calendar = lo.getByRole('complementary', { name: 'Calendar' })
  await calendar.getByRole('button', { name: 'Previous month' }).click()
  const calendarDate = await calendar.locator('[data-date]').first().getAttribute('data-date')
  const selectedDay = calendar.locator('[data-date="' + calendarDate + '"]')
  await selectedDay.click()
  const datedPath = 'Journal/Day/' + calendarDate + '.md'
  await pane(datedPath).locator('.cm-content').waitFor()
  const [previousDate, nextDate] = await lo.evaluate((key) => {
    const [year, month, day] = key.split('-').map(Number)
    return [-1, 1].map((offset) => new Date(Date.UTC(year, month - 1, day + offset)).toISOString().slice(0, 10))
  }, calendarDate)
  const dailyTemplateBody = '# ' + calendarDate + '\nDate ' + calendarDate.replaceAll('-', '/') + '\n' +
    '<< [[' + previousDate + ']] | [[' + nextDate + ']] >>\n'
  assert.equal(await disk(lo, 'read', datedPath), dailyTemplateBody)
  assert.equal(await selectedDay.getAttribute('data-has-note'), 'true')
  await lo.getByRole('button', { name: 'More note actions' }).click()
  await lo.getByRole('menuitem', { name: 'Insert template' }).click()
  const picker = lo.getByRole('dialog', { name: 'Insert template' })
  await picker.getByRole('textbox', { name: 'Filter templates' }).fill('Entry')
  await picker.getByRole('button', { name: 'Entry', exact: true }).click()
  await picker.waitFor({ state: 'detached' })
  await lo.keyboard.press('Control+s')
  await waitFor(() => disk(lo, 'read', datedPath), (text) => text?.includes('Entry for ' + calendarDate),
    'template inserts date variables into the active note')
  await selectedDay.click()
  assert.match(await disk(lo, 'read', datedPath), /Entry for/)
  await pane(datedPath).locator('.cm-wikilink').filter({ hasText: previousDate }).click()
  const previousPath = 'Journal/Day/' + previousDate + '.md'
  await pane(previousPath).locator('.cm-content').waitFor()
  assert.match(await disk(lo, 'read', previousPath), new RegExp('^# ' + previousDate))
  assert.equal(await disk(lo, 'exists', previousDate + '.md'), false)
  await calendar.getByRole('button', { name: 'Hide calendar' }).click()
  await calendar.waitFor({ state: 'detached' })

  const related = [
    '[[LinkCase/Target#Heading|alias]]',
    '![[LinkCase/Target#Heading]]',
    '[Title](<LinkCase/Target.md#Heading> "caption")',
    '',
    '[ref]: LinkCase/Target.md#Heading',
    '',
    '[[Target]]',
    '`[[LinkCase/Target]]`',
    '\\[[LinkCase/Target]]',
    '```md',
    '[[LinkCase/Target]]',
    '```',
  ]
  await disk(lo, 'write', 'Incoming.md', related.join('\n'))
  await disk(lo, 'write', 'Target.md', '# A different target')
  await disk(lo, 'write', 'LinkCase/Target.md', '# Heading\n[Incoming](../Incoming.md)')
  await disk(lo, 'write', 'Destination/Other.md', '# Destination')
  await lo.evaluate(() => window.dispatchEvent(new Event('focus')))
  await lo.locator('.tree [data-path="Incoming.md"]').click()
  const caseFolder = explorerFolder('LinkCase')
  if (await caseFolder.getAttribute('aria-expanded') === 'false') await caseFolder.click()
  const renameTarget = lo.locator('.tree [data-path="LinkCase/Target.md"]')
  await renameTarget.click({ button: 'right' })
  await lo.getByRole('menuitem', { name: 'Rename note' }).click()
  const targetName = renameTarget.locator('.rename-input')
  await targetName.fill('New Name')
  await targetName.press('Enter')
  const expected = [
    '[[LinkCase/New Name#Heading|alias]]',
    '![[LinkCase/New Name#Heading]]',
    '[Title](<LinkCase/New%20Name.md#Heading> "caption")',
    '',
    '[ref]: LinkCase/New%20Name.md#Heading',
    ...related.slice(5),
  ].join('\n')
  await waitFor(() => disk(lo, 'read', 'Incoming.md'), (text) => text === expected,
    'renaming a note rewrites links, keeping aliases, fragments, code, and duplicate targets intact')
  await waitFor(() => lo.locator('.cm-content').textContent(),
    (text) => text?.includes('New Name'), 'the active referencing note sees the newest links')

  await caseFolder.click({ button: 'right' })
  await lo.getByRole('menuitem', { name: 'Move to folder…' }).click()
  await lo.getByRole('dialog', { name: 'Move folder' }).getByRole('button', { name: 'Destination', exact: true }).click()
  await waitFor(() => disk(lo, 'read', 'Incoming.md'),
    (text) => text?.includes('[[Destination/LinkCase/New Name#Heading|alias]]'), 'moving a folder updates incoming links')
  await waitFor(() => disk(lo, 'read', 'Destination/LinkCase/New Name.md'),
    (text) => text?.includes('[Incoming](../../Incoming.md)'), 'moving a folder also fixes outgoing relative links')

  const linkText = await disk(lo, 'read', 'Incoming.md')
  await lo.locator('.cm-content').focus()
  await lo.keyboard.press('Control+End')
  await lo.keyboard.insertText(' unsaved draft')
  const externalText = linkText + '\n\nOutside edit'
  await disk(lo, 'write', 'Incoming.md', externalText)
  await lo.evaluate(() => window.dispatchEvent(new Event('focus')))
  await lo.getByRole('button', { name: 'Review external change' }).waitFor()

  const destination = explorerFolder('Destination')
  if (await destination.getAttribute('aria-expanded') === 'false') await destination.click()
  const movedFolder = explorerFolder('Destination/LinkCase')
  if (await movedFolder.getAttribute('aria-expanded') === 'false') await movedFolder.click()
  const movedTarget = lo.locator('.tree [data-path="Destination/LinkCase/New Name.md"]')
  await movedTarget.click({ button: 'right' })
  await lo.getByRole('menuitem', { name: 'Rename note' }).click()
  const movedTitle = movedTarget.locator('.rename-input')
  await movedTitle.fill('Final')
  await movedTitle.press('Enter')
  await waitFor(() => dialogText(lo), (message) => message?.includes('Could not update links') &&
    message.includes('Incoming.md'), 'link update reports the conflicted note')
  assert.equal(await disk(lo, 'read', 'Incoming.md'), externalText)
  assert.match(await lo.locator('.cm-content').textContent(), /unsaved draft/)
  await answerDialog(lo)

  const workspace = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await workspace.addInitScript(() => {
    window.showDirectoryPicker = async (options) => (await navigator.storage.getDirectory())
      .getDirectoryHandle(options.id === 'mdd-add-vault' ? 'Second vault' : 'vault', { create: true })
  })
  await workspace.goto(origin)
  await disk(workspace, 'write', 'Shared.md', 'Primary text')
  await disk(workspace, 'write', 'Shared.md', 'Secondary text', 'Second vault')
  await workspace.getByRole('button', { name: 'Open folder' }).click()
  await workspace.locator('.tree [data-path="Shared.md"]').click()
  await workspace.getByRole('button', { name: 'Add vault folder' }).click()
  const secondary = workspace.getByRole('treeitem', { name: 'Second vault', exact: true })
  await secondary.waitFor()
  const secondaryRoot = await secondary.getAttribute('data-path')
  const secondaryFile = workspace.locator('.tree [data-path="' + secondaryRoot + '/Shared.md"]')
  await secondaryFile.click()
  await waitFor(() => workspace.locator('.cm-content').textContent(), (text) => text === 'Secondary text',
    'same-named notes open independently in separate vaults')
  await workspace.locator('.note-tab-name[title="Shared.md"]').click()
  await waitFor(() => workspace.locator('.cm-content').textContent(), (text) => text === 'Primary text',
    'both vaults keep their tabs open')
  await secondaryFile.click()
  const topTabs = workspace.getByRole('navigation', { name: 'Open notes', exact: true })
  await topTabs.locator('.note-tab[data-tab="' + secondaryRoot + '/Shared.md"]').dragTo(
    topTabs.locator('.note-tab[data-tab="Shared.md"]'))
  const stackRow = workspace.getByRole('navigation', { name: 'Tabs in active stack' })
  await stackRow.waitFor()
  assert.equal(await topTabs.locator('.note-tab').count(), 1)
  assert.equal(await stackRow.locator('.note-tab').count(), 2)
  await stackRow.locator('.note-tab-name[title="Shared.md"]').click()
  await waitFor(() => workspace.locator('.cm-content').textContent(), (text) => text === 'Primary text',
    'the second row switches between stacked tabs')
  await waitFor(() => readSetting(workspace, 'memo:tab-layout'),
    (value) => JSON.parse(value).stacks?.[0]?.selected === 'Shared.md', 'tab stack is saved')
  await workspace.reload()
  await stackRow.locator('.note-tab-name[title="Shared.md"][aria-current="page"]').waitFor()
  await stackRow.locator('.note-tab-name[title="Second vault/Shared.md"]').click({ button: 'right' })
  await workspace.getByRole('menuitem', { name: 'Remove from stack' }).click()
  await stackRow.waitFor({ state: 'detached' })
  assert.equal(await topTabs.locator('.note-tab').count(), 2)
  await secondaryFile.click()
  await waitFor(() => workspace.locator('.cm-content').textContent(), (text) => text === 'Secondary text',
    'unstacking keeps both notes open')
  await workspace.getByRole('button', { name: 'New note', exact: true }).click()
  await workspace.locator('.tree [data-path="Untitled.md"].active').waitFor()
  assert.equal(await disk(workspace, 'exists', 'Untitled.md', undefined, 'Second vault'), false)
  await secondaryFile.click()
  await workspace.getByRole('button', { name: 'Open today’s daily note' }).click()
  const today = await workspace.evaluate(() => {
    const date = new Date()
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
  })
  const defaultDaily = 'Daily/' + today + '.md'
  await waitFor(() => disk(workspace, 'exists', defaultDaily, undefined, 'Second vault'), Boolean,
    'daily notes go to the active vault')
  assert.equal(await disk(workspace, 'exists', defaultDaily), false)
  await waitFor(() => readSetting(workspace, 'mdd:last-file'),
    (path) => path === secondaryRoot + '/' + defaultDaily, 'daily note is remembered in the workspace')
  await workspace.reload()
  await workspace.locator('.note-tab-name[title="Second vault/' + defaultDaily + '"]').waitFor()
  await secondary.hover()
  await secondary.getByRole('button', { name: 'Remove vault from workspace' }).click()
  await secondary.waitFor({ state: 'detached' })
  assert.equal(await disk(workspace, 'read', 'Shared.md', undefined, 'Second vault'), 'Secondary text')
  await disk(workspace, 'write', 'Paper.pdf', '%PDF-1.4\n%%EOF')
  await workspace.evaluate(() => window.dispatchEvent(new Event('focus')))
  await workspace.locator('.tree [data-path="Paper.pdf"]').click()
  const pdf = workspace.locator('iframe[title="Paper.pdf"]')
  await pdf.waitFor()
  assert.equal(await pdf.evaluate(async (frame) => {
    const response = await fetch(frame.src)
    return response.headers.get('content-type')
  }), 'application/pdf')
  assert.equal(await workspace.locator('.cm-content').count(), 0, 'a PDF opens in the viewer')
  await workspace.locator('.note-tab-name[title="Shared.md"]').click()
  await waitFor(() => workspace.locator('.cm-content').textContent(), (text) => text === 'Primary text',
    'switching back from a PDF restores the Markdown editor')
  await disk(workspace, 'write', 'references/Links.md', '# Links\n\n[Open the paper](../Paper.pdf)\n\n[[Paper.pdf]]')
  await workspace.evaluate(() => window.dispatchEvent(new Event('focus')))
  await workspace.locator('.tree [data-path="references/Links.md"]').click()
  await workspace.locator('a[data-pdf-href="../Paper.pdf"]').click()
  await pdf.waitFor()
  await workspace.locator('.note-tab-name[title="references/Links.md"]').click()
  await workspace.locator('.cm-wikilink').filter({ hasText: 'Paper.pdf' }).click()
  await pdf.waitFor()
  await workspace.close()

  if (process.env.SHOTS) {
    const shot = (page, name) => page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })
    // the phone rename test leaves the drawer open
    if (await ph.isVisible('.scrim')) {
      await ph.tap('.scrim', { position: { x: 360, y: 500 } })
      await ph.waitForSelector('.sidebar', { state: 'detached' })
    }
    await shot(ph, 'phone-note')
    await ph.tap('.sidebar-toggle')
    await ph.waitForSelector('.sidebar')
    await shot(ph, 'phone-drawer')
    await shot(pad, 'tablet')

    await shot(w, 'welcome')
  }

  assert.deepEqual(nativeDialogs, [], 'nothing fell back to a browser dialog')

  console.log('layout self-check OK (touch resize, phone drawer, folders, drag, sort, search)')
} finally {
  await browser.close().catch(() => {})
  server.close()
}
process.exit(0)
