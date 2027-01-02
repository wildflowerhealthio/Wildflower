// oxlint-disable no-await-in-loop -- the driver times one choice after another, each on a page no other run touches
// The import plan page's timing driver (#1566): serves a built harness (dist-<mode>)
// and drives it in headless Chromium through Playwright.
//
//   node run.ts <mode: timing|count|discover|profile> [scenario:n ...]
//
// CHROMIUM: path to a Chromium binary.
//
// Each timed choice is made on a newly built plan and a newly started review,
// mounted fresh (untimed), so no run finds what an earlier one left in a memo.
// Not part of any build or test run; see ../AGENTS.md for how to run it.
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { format } from 'node:util'

import { chromium, type Locator } from 'playwright-core'

type Harness = Window['harness']
type Scenario = Parameters<Harness['setup']>[0]
type Measured = Awaited<ReturnType<Harness['result']>>

/** A timing's runs: their median and minimum, in ms. */
type Summary = { readonly median: number; readonly min: number; readonly runs: number }

/** What one scenario's run found, keyed as summarise.ts reads it. */
type Result = { scenario: Scenario; n: number; [found: string]: unknown }

const MODES = ['timing', 'count', 'discover', 'profile'] as const
type Mode = (typeof MODES)[number]

const SCENARIOS = ['first', 'again', 'mergingIntoOne'] as const satisfies readonly Scenario[]

const isMode = (mode: string): mode is Mode => MODES.some((known) => known === mode)
const isScenario = (scenario: string): scenario is Scenario =>
  SCENARIOS.some((known) => known === scenario)

/** Writes a progress line to stderr, formatted as console.error formats one. */
const report = (...parts: unknown[]): void => {
  process.stderr.write(`${format(...parts)}\n`)
}

/** Writes an output line to stdout. */
const print = (line: string): void => {
  process.stdout.write(`${line}\n`)
}

const CHROMIUM =
  process.env.CHROMIUM ??
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell`

const modeArgument = process.argv[2] ?? 'timing'
if (!isMode(modeArgument)) throw new Error(`mode ${modeArgument}: not one of ${MODES.join(', ')}`)
const mode = modeArgument
// Never hold the measuring lock for long on a hang.
setTimeout(
  () => {
    report('watchdog: giving up')
    process.exit(2)
  },
  Number(process.env.WATCHDOG_MS ?? 30 * 60_000)
).unref()
const build = mode === 'timing' ? 'timing' : 'count'
const dist = fileURLToPath(new URL(`./dist-${build}/`, import.meta.url))
const RUNS = Number(process.env.RUNS ?? 7)
const WARMUP = Number(process.env.WARMUP ?? 2)

const scenarios = (
  process.argv.slice(3).length > 0
    ? process.argv.slice(3)
    : [
        'first:500',
        'first:2000',
        'first:10000',
        'again:500',
        'again:2000',
        'again:10000',
        'mergingIntoOne:50',
      ]
).map((spec) => {
  const [scenario = '', n] = spec.split(':')
  if (!isScenario(scenario)) {
    throw new Error(`scenario ${scenario}: not one of ${SCENARIOS.join(', ')}`)
  }
  return { scenario, n: Number(n) }
})

const TYPES = new Map([
  ['.html', 'text/html'],
  ['.js', 'text/javascript'],
  ['.css', 'text/css'],
  ['.woff2', 'font/woff2'],
  ['.svg', 'image/svg+xml'],
])
const server = createServer((request, response) => {
  const path = join(dist, decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname))
  const file = existsSync(path) && !path.endsWith('/') ? path : join(dist, 'index.html')
  response.writeHead(200, {
    'content-type': TYPES.get(extname(file)) ?? 'application/octet-stream',
  })
  createReadStream(file).pipe(response)
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const address = server.address()
if (address === null || typeof address === 'string') throw new Error('server has no port')
const url = `http://127.0.0.1:${address.port}/`

const median = (xs: readonly number[]): number => {
  const s = xs.toSorted((a, b) => a - b)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}
const summary = (xs: readonly number[]): Summary | null =>
  xs.length === 0 ? null : { median: median(xs), min: Math.min(...xs), runs: xs.length }

/** Each measured key's summary over `runs`, leaving out the runs it is null in. */
const summariesOf = (
  runs: readonly Readonly<Record<string, number | null>>[]
): Record<string, Summary | null> => {
  const byKey = new Map<string, number[]>()
  for (const run of runs) {
    for (const [key, value] of Object.entries(run)) {
      const values = byKey.get(key) ?? []
      if (value !== null) values.push(value)
      byKey.set(key, values)
    }
  }
  return Object.fromEntries([...byKey].map(([key, values]) => [key, summary(values)]))
}

/** A CPU profile node as its function, file and line. */
const labelOf = (node: {
  readonly callFrame: { functionName: string; url: string; lineNumber: number }
}): string =>
  `${node.callFrame.functionName || '(anon)'} ${node.callFrame.url.split('/').pop()}:${node.callFrame.lineNumber + 1}`

/** The 60 largest of `msByLabel`, as aligned lines. */
const topOf = (msByLabel: ReadonlyMap<string, number>): string[] =>
  [...msByLabel]
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 60)
    .map(([k, v]) => `${v.toFixed(1).padStart(8)}  ${k}`)

/** Resolves after the page's next frame and a task after it. */
const settled = (): Promise<void> =>
  new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))

const browser = await chromium.launch({ executablePath: CHROMIUM })
const results: Result[] = []

for (const { scenario, n } of scenarios) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  page.on('pageerror', (error) => {
    report('pageerror', error)
    process.exit(1)
  })
  page.on('console', (message) => {
    if (message.type() === 'error') report('console', message.text())
  })
  await page.goto(url)
  await page.waitForFunction(() => 'harness' in window)
  const setup = await page.evaluate(([s, k]) => window.harness.setup(s, k), [scenario, n] as const)
  const result: Result = { scenario, n, setup }
  report(scenario, n, 'setup', JSON.stringify(setup))

  if (mode === 'discover') {
    await page.evaluate(() => window.harness.mount())
    result.discover = await page.evaluate(() => ({
      h2: [...document.querySelectorAll('h2,h3,h4')].map((h) => `${h.tagName} ${h.textContent}`),
      selects: [...document.querySelectorAll('select')].slice(0, 40).map((s) => ({
        label: s.getAttribute('aria-label'),
        value: s.value,
        options: [...s.options].map(
          (o) => `${o.value}:${o.textContent}${o.disabled ? '(disabled)' : ''}`
        ),
      })),
      selectCount: document.querySelectorAll('select').length,
      buttons: [
        ...new Set(
          [...document.querySelectorAll('button')].map((b) => b.textContent.trim().slice(0, 60))
        ),
      ].slice(0, 60),
      buttonCount: document.querySelectorAll('button').length,
      domNodes: document.getElementsByTagName('*').length,
      cardsGuess: document.querySelectorAll('article').length,
    }))
    print(JSON.stringify(result, null, 1))
    await context.close()
    continue
  }

  if (mode === 'timing' && process.env.MODEL === '1') {
    const timings = await page.evaluate(([s, k, r, w]) => window.harness.modelTimings(s, k, r, w), [
      scenario,
      n,
      RUNS,
      WARMUP,
    ] as const)
    result.model = Object.fromEntries(
      Object.entries(timings).map(([name, xs]) => [name, summary(xs)])
    )
    report(scenario, n, 'model done')
  }

  // Rows shown: mount fresh, WARMUP + RUNS times.
  const mounts: { commitMs: number; paintMs: number }[] = []
  for (let run = 0; run < (mode === 'timing' ? WARMUP + RUNS : 1); run++) {
    const mount = await page.evaluate(() => window.harness.mount())
    if (run >= (mode === 'timing' ? WARMUP : 0)) mounts.push(mount)
  }
  const mount = {
    commit: summary(mounts.map((m) => m.commitMs)),
    paint: summary(mounts.map((m) => m.paintMs)),
  }
  result.mount = mount
  if (mode === 'count') result.mountCensus = await page.evaluate(() => window.harness.census())
  report(scenario, n, 'mount', JSON.stringify(mount))

  /**
   * Measures `act` (a real input) WARMUP + RUNS times, `before` ahead of each
   * and `undo` after it, unmeasured. One that `makesChoice` is measured until
   * the choice is applied and painted.
   */
  const measure = async (
    name: string,
    type: string,
    act: () => Promise<unknown>,
    undo?: () => Promise<unknown>,
    { makesChoice = false, before }: { makesChoice?: boolean; before?: () => Promise<unknown> } = {}
  ): Promise<void> => {
    const runs: Measured[] = []
    const censuses: unknown[] = []
    const total = mode === 'timing' ? WARMUP + RUNS : 1
    for (let run = 0; run < total; run++) {
      if (before !== undefined) {
        await before()
        await page.evaluate(settled)
      }
      await page.evaluate(() => window.harness.clearRenders())
      await page.evaluate(([t, m]) => window.harness.arm(t, m), [type, makesChoice] as const)
      await act()
      const measured = await page.evaluate(() => window.harness.result())
      if (mode === 'count') censuses.push(await page.evaluate(() => window.harness.census()))
      if (run >= (mode === 'timing' ? WARMUP : 0)) runs.push(measured)
      if (undo !== undefined) {
        await undo()
        await page.evaluate(settled)
      }
    }
    const measuredResult =
      mode === 'timing' ? summariesOf(runs) : { census: censuses[0], measured: runs[0] }
    result[name] = measuredResult
    report(scenario, n, name, JSON.stringify(measuredResult))
  }

  /** The select of the `index`th row of the group whose heading starts with `heading`. */
  const selectIn = (heading: RegExp, index = 0): Locator =>
    page
      .locator('h4', { hasText: heading })
      .locator('xpath=ancestor::div[2]')
      .locator('select')
      .nth(index)

  /** Moves `select` to `label` by key: the row holds the choice, and Enter makes it. */
  const holdChoice = async (select: Locator, label: string): Promise<void> => {
    await select.focus()
    // A closed select's type-ahead: a real key press that changes the value and fires change.
    await page.keyboard.type(label.slice(0, 1))
  }

  /** Untimed: a newly built plan, a newly started review, the page mounted fresh, then `prepare`. */
  const restart = async (prepare?: () => Promise<unknown>): Promise<void> => {
    await page.evaluate(([s, k]) => window.harness.restart(s, k), [scenario, n] as const)
    if (prepare !== undefined) await prepare()
    await page.evaluate(settled)
  }

  const pickAndUndo = async (
    name: string,
    select: Locator,
    label: string,
    prepare?: () => Promise<unknown>
  ): Promise<void> => {
    const original = await select.evaluate(
      (s: HTMLSelectElement) => s.options[s.selectedIndex]?.textContent ?? ''
    )
    if (original === label) throw new Error(`${name}: already ${label}`)
    await measure(
      name,
      'keydown',
      () => page.keyboard.press('Enter'),
      () => restart(prepare),
      { makesChoice: true, before: () => holdChoice(select, label) }
    )
  }

  const prescriptionHeading = /^MedicationRequest ·/
  if (mode === 'profile') {
    // CPU profile (CDP sampling, 100 µs) of one choice after a warm-up; inclusive ms per function.
    const cdp = await context.newCDPSession(page)
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 100 })
    const profiled = async (name: string, select: Locator): Promise<void> => {
      const originalIndex = await select.evaluate((s: HTMLSelectElement) => s.selectedIndex)
      const act = async (): Promise<Measured> => {
        await holdChoice(select, "Don't add")
        await page.evaluate(() => window.harness.arm('keydown', true))
        await page.keyboard.press('Enter')
        return page.evaluate(() => window.harness.result())
      }
      const undo = async (): Promise<void> => {
        await select.selectOption({ index: originalIndex })
        await page.keyboard.press('Enter')
        await page.evaluate(settled)
      }
      await act()
      await undo()
      await cdp.send('Profiler.start')
      const measured = await act()
      const { profile } = await cdp.send('Profiler.stop')
      await undo()
      const byId = new Map(profile.nodes.map((node) => [node.id, node]))
      const parentOf = new Map<number, number>()
      for (const node of profile.nodes) {
        for (const child of node.children ?? []) parentOf.set(child, node.id)
      }
      const inclusive = new Map<string, number>()
      const self = new Map<string, number>()
      for (const [index, id] of (profile.samples ?? []).entries()) {
        const dt = (profile.timeDeltas?.[index + 1] ?? 0) / 1000
        const seen = new Set<string>()
        const leaf = byId.get(id)
        if (leaf === undefined) continue
        self.set(labelOf(leaf), (self.get(labelOf(leaf)) ?? 0) + dt)
        for (
          let cursor: number | undefined = id;
          cursor !== undefined;
          cursor = parentOf.get(cursor)
        ) {
          const node = byId.get(cursor)
          if (node === undefined) break
          const key = labelOf(node)
          if (seen.has(key)) continue
          seen.add(key)
          inclusive.set(key, (inclusive.get(key) ?? 0) + dt)
        }
      }
      result[name] = { measured, inclusive: topOf(inclusive), self: topOf(self).slice(0, 30) }
      report(scenario, n, name, JSON.stringify(measured))
    }
    if (scenario === 'again') {
      await page
        .locator('h4', { hasText: prescriptionHeading })
        .locator('xpath=ancestor::div[2]')
        .locator('ul button[aria-expanded]')
        .click()
    }
    if (scenario === 'mergingIntoOne') {
      await profiled('firstContributorDontAdd', page.locator('select').nth(0))
    } else {
      await profiled('prescriptionDontAdd', selectIn(prescriptionHeading, 0))
      await profiled('patientDontAdd', selectIn(/^Patient ·/, 0))
    }
    results.push(result)
    await context.close()
    continue
  }
  if (scenario === 'first' || scenario === 'again') {
    const prescriptionGroup = page.locator('h4', { hasText: prescriptionHeading })
    // A prescription's choice through the actions, no DOM event: on a
    // re-import its row is folded away, so no control on the page reaches it.
    await measure(
      'prescriptionDontAddWithoutDom',
      'harness-choice',
      () =>
        page.evaluate((k) => window.harness.chooseWithoutDom(k), setup.entries - Math.ceil(n / 2)),
      () => restart(),
      { makesChoice: true }
    )
    if (scenario === 'again') {
      // The re-import's prescriptions are folded as same as existing: unfold once, measured.
      const fold = prescriptionGroup
        .locator('xpath=ancestor::div[2]')
        .locator('ul button[aria-expanded]')
      await measure(
        'unfold',
        'click',
        () => fold.click(),
        () => fold.click()
      )
      await fold.click()
      await page.evaluate(settled)
      result.unfoldedCensus = await page.evaluate(() => window.harness.census())
    }
    const unfold =
      scenario === 'again'
        ? (): Promise<void> =>
            prescriptionGroup
              .locator('xpath=ancestor::div[2]')
              .locator('ul button[aria-expanded]')
              .click()
        : undefined
    await pickAndUndo('prescriptionDontAdd', selectIn(prescriptionHeading, 0), "Don't add", unfold)
    await pickAndUndo('patientDontAdd', selectIn(/^Patient ·/, 0), "Don't add", unfold)
    if (scenario === 'again') {
      await prescriptionGroup
        .locator('xpath=ancestor::div[2]')
        .locator('ul button[aria-expanded]')
        .click()
    }
    if (scenario === 'first') {
      // Show more: fresh mount, then one click, RUNS + WARMUP times.
      await measure(
        'showMore',
        'click',
        () =>
          prescriptionGroup
            .locator('xpath=ancestor::div[2]')
            .getByRole('button', { name: /^Show \d+ more/ })
            .click(),
        () => page.evaluate(() => window.harness.mount())
      )
      // Record sheet: open the first prescription row's sheet, then a choice in it.
      const rowText = selectIn(prescriptionHeading, 0)
        .locator('xpath=ancestor::li[1]')
        .getByRole('button')
        .first()
      const dialog = page.getByRole('dialog')
      await measure(
        'sheetOpen',
        'click',
        () => rowText.click(),
        () => dialog.getByRole('button', { name: 'Close' }).click()
      )
      await rowText.click()
      await dialog.waitFor()
      await measure(
        'sheetDontAdd',
        'click',
        () => dialog.getByRole('radio', { name: "Don't add" }).click(),
        () =>
          restart(async () => {
            await rowText.click()
            await dialog.waitFor()
          }),
        { makesChoice: true }
      )
    }
  } else {
    const selects = page.locator('select')
    // Show every contributor, so the last in merge order can be chosen for.
    const more = page.getByRole('button', { name: /^Show \d+ more/ })
    const showAll = async (): Promise<void> => {
      while ((await more.count()) > 0) await more.first().click()
    }
    await showAll()
    const selectCount = await selects.count()
    result.selectCount = selectCount
    await pickAndUndo('firstContributorDontAdd', selects.nth(0), "Don't add", showAll)
    await pickAndUndo('lastContributorDontAdd', selects.nth(selectCount - 1), "Don't add", showAll)
  }
  results.push(result)
  await context.close()
}

await browser.close()
server.close()
const out = process.env.OUT ?? fileURLToPath(new URL(`./results/${mode}.json`, import.meta.url))
if (mode !== 'discover') {
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify(results, null, 1))
}
print(`wrote ${out}`)
