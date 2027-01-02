// The import plan page in Chromium (#1566): mounts the page (harnessed.tsx)
// over a generated plan and exposes window.harness for the Playwright driver
// (run.ts).
import '@wildflowerhealthio/react-tundraish/styles'

import {
  FileSet,
  type FileSetRecord,
  type ImportPlan,
  type PlannedBatch,
  RecordChoice,
  RecordKeyed,
} from '@wildflowerhealthio/importer-core/domain'
import { formatRegistry } from '@wildflowerhealthio/importer-core/formats'
import { ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Effect, Option } from 'effect'
import { StrictMode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'

import {
  mergingIntoOneOf,
  prescribingImportAgainOf,
  prescribingImportOf,
  serverAfterFirstImportOf,
} from '../../importer-core/src/testing/plan-at-scale.test-helpers.ts'
import { READ_AT } from '../../importer-core/src/testing/planned-batch.test-helpers.ts'
import { planOf } from '../../importer-core/src/testing/resolve-plan.test-helpers.ts'
import { Harnessed } from './harnessed.tsx'
import { onScreen } from './on-screen.ts'

type Scenario = 'first' | 'again' | 'mergingIntoOne'

/**
 * Each scenario's file-set records (none for the merging scenario, whose
 * file-set records plan-at-scale does not export) and its plan, at `n`.
 */
const scenarios: {
  readonly [S in Scenario]: {
    readonly fileSetRecordsOf: (n: number) => readonly FileSetRecord.Type[]
    readonly planOf: (n: number) => ImportPlan.Type
  }
} = {
  first: {
    fileSetRecordsOf: prescribingImportOf,
    planOf: (n) => planOf(prescribingImportOf(n)),
  },
  again: {
    fileSetRecordsOf: prescribingImportAgainOf,
    planOf: (n) => planOf(prescribingImportAgainOf(n), serverAfterFirstImportOf(n)),
  },
  mergingIntoOne: {
    fileSetRecordsOf: () => [],
    planOf: mergingIntoOneOf,
  },
}

/**
 * `plan` as a batch read from the one HAR file `a.har` its file-set records
 * name (plan-at-scale's fileSetIdOf), holding `records`.
 */
const pickedFiles = [
  await Effect.runPromise(
    PickedFile.precomputeContentHash({
      id: 'a.har',
      fileName: 'a.har',
      bytes: new Uint8Array(),
      lastModified: Option.none(),
    })
  ),
] as const
let fileSetRecordsOfBatch: readonly FileSetRecord.Type[] = []
const plannedBatchOf = (plan: ImportPlan.Type): PlannedBatch => ({
  fileSets: [
    FileSet.read({
      format: 'har',
      pickedFiles,
      settings: formatRegistry.har.defaultSettings,
      records: fileSetRecordsOfBatch,
      notes: [],
      answeredDecodeDiagnosticQuestions: [],
    }),
  ],
  unreadableFiles: [],
  unrecognizedFiles: [],
  duplicateFiles: [],
  readAt: READ_AT,
  plan,
})

/** Resolves after the next frame's rendering update: rAF, then a task after it. */
const nextPaint = (): Promise<{ raf: number; paint: number }> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => {
      const raf = performance.now()
      const channel = new MessageChannel()
      channel.port1.addEventListener('message', () => resolve({ raf, paint: performance.now() }), {
        once: true,
      })
      channel.port1.start()
      channel.port2.postMessage(0)
    })
  })

const timeRuns = (runs: number, warmup: number, work: () => unknown): number[] => {
  for (let index = 0; index < warmup; index++) work()
  const times: number[] = []
  for (let index = 0; index < runs; index++) {
    const start = performance.now()
    work()
    times.push(performance.now() - start)
  }
  return times
}

/** Don't add for the entry of `state`'s plan at `index`. */
const dontAddAt = (state: ReviewMachine.State, index: number): ReviewMachine.Event => {
  const entry = state.review.plan.entries.at(index)
  if (entry === undefined) throw new Error('no entry')
  return ReviewMachine.Event.ChoiceMade({
    keys: [RecordKeyed.keyOf(entry)],
    choice: RecordChoice.DontAdd(),
  })
}

/**
 * Times a choice on a newly started review, as the benchmark's
 * timedOnNewReview: before each run, untimed, `scenario`'s plan at `n` is
 * built, its review started, and `choiceOn` makes ready on it the choice
 * the run times, so no run finds what an earlier one left in a memo.
 */
const timeRunsOnNewReview = (
  scenario: Scenario,
  n: number,
  runs: number,
  warmup: number,
  choiceOn: (started: ReviewMachine.State) => () => unknown
): number[] => {
  const timedOnce = (): number => {
    fileSetRecordsOfBatch = scenarios[scenario].fileSetRecordsOf(n)
    const choice = choiceOn(
      ReviewMachine.startReviewing(plannedBatchOf(scenarios[scenario].planOf(n)))
    )
    const start = performance.now()
    choice()
    return performance.now() - start
  }
  for (let index = 0; index < warmup; index++) timedOnce()
  return Array.from({ length: runs }, timedOnce)
}

/** One measured event, in ms from its listener's start; null where it ran no apply or changed no DOM. */
type Measured = {
  readonly beforeApplyMs: number | null
  readonly applyMs: number | null
  readonly applyEndToCommitMs: number | null
  readonly toCommitMs: number | null
  readonly commitToPaintMs: number | null
  readonly toRafMs: number
  readonly totalMs: number
}

const rootElement = document.getElementById('root')
if (rootElement === null) throw new Error('index.html has no #root')
let root: Root | undefined
let started: ReviewMachine.State | undefined
let commitListener: ((at: number) => void) | undefined
let armed: Promise<Measured> | undefined

/** How long a choice may take to be applied before its measurement fails. */
const CHOICE_APPLIED_WITHIN_MS = 60_000

const harness = {
  /** Builds the plan and starts the review for `scenario` at `n`, timing each once. */
  setup(scenario: Scenario, n: number) {
    fileSetRecordsOfBatch = scenarios[scenario].fileSetRecordsOf(n)
    const t0 = performance.now()
    const plan = scenarios[scenario].planOf(n)
    const t1 = performance.now()
    started = ReviewMachine.startReviewing(plannedBatchOf(plan))
    const t2 = performance.now()
    return { planMs: t1 - t0, startMs: t2 - t1, entries: plan.entries.length }
  },

  /**
   * Untimed: builds `scenario`'s plan anew, starts a new review over it and
   * mounts the page fresh, so a timed choice finds nothing an earlier run
   * left in a memo (as the benchmark's timedOnNewReview).
   */
  async restart(scenario: Scenario, n: number) {
    harness.setup(scenario, n)
    return harness.mount()
  },

  /** The model timings Node's benchmark takes, in the browser, plus the page's per-review model work. */
  modelTimings(scenario: Scenario, n: number, runs: number, warmup: number) {
    if (started === undefined) throw new Error('setup first')
    const plan = started.review.plan
    const out: Record<string, number[]> = {}
    if (scenario === 'first' || scenario === 'again') {
      const fileSetRecords = scenarios[scenario].fileSetRecordsOf(n)
      const candidatesBy = scenario === 'again' ? serverAfterFirstImportOf(n) : undefined
      out['T1 plan built'] = timeRuns(runs, warmup, () =>
        plannedBatchOf(
          candidatesBy === undefined ? planOf(fileSetRecords) : planOf(fileSetRecords, candidatesBy)
        )
      )
    } else {
      out['plan built (mergingIntoOneOf)'] = timeRuns(runs, warmup, () => mergingIntoOneOf(n))
    }
    out['T2 review started'] = timeRuns(runs, warmup, () =>
      ReviewMachine.startReviewing(plannedBatchOf(plan))
    )
    const prescriptionIndex = plan.entries.length - Math.ceil(n / 2)
    const timedOnNewReview = (
      choiceOn: (newlyStarted: ReviewMachine.State) => () => unknown
    ): number[] => timeRunsOnNewReview(scenario, n, runs, warmup, choiceOn)
    if (scenario !== 'mergingIntoOne') {
      out["T3 prescription don't add (apply)"] = timedOnNewReview((newlyStarted) => {
        const event = dontAddAt(newlyStarted, prescriptionIndex)
        return () => ReviewMachine.apply({ state: newlyStarted, event })
      })
    }
    out["Patient/first don't add (apply)"] = timedOnNewReview((newlyStarted) => {
      const event = dontAddAt(newlyStarted, 0)
      return () => ReviewMachine.apply({ state: newlyStarted, event })
    })
    out["editsRemovedBy prescription/last don't add"] = timedOnNewReview((newlyStarted) => {
      const event = dontAddAt(newlyStarted, scenario === 'mergingIntoOne' ? -1 : prescriptionIndex)
      return () => ReviewMachine.editsRemovedBy({ state: newlyStarted, event })
    })
    return out
  },

  /** Mounts the page fresh over the started review; resolves with render+commit and paint times. */
  async mount() {
    if (started === undefined) throw new Error('setup first')
    root?.unmount()
    root = createRoot(rootElement)
    globalThis.componentRenders?.clear()
    const initial = started
    let committedAt = 0
    const committed = new Promise<void>((resolve) => {
      commitListener = (at) => {
        if (committedAt === 0) {
          committedAt = at
          resolve()
        }
      }
    })
    const t0 = performance.now()
    root.render(
      <StrictMode>
        <Harnessed initial={initial} onCommit={(at) => commitListener?.(at)} />
      </StrictMode>
    )
    await committed
    const { paint } = await nextPaint()
    return { commitMs: committedAt - t0, paintMs: paint - t0 }
  },

  /**
   * Arms a measurement of the next `type` event (capture phase at document):
   * from the listener's start to the first DOM mutation callback (commit end)
   * and to the next frame's paint; with the apply's timing when one ran. One
   * that `makesChoice` ends once the choice is applied and painted, however
   * many frames that takes (a slow one paints its status first), and fails
   * when none is applied within {@link CHOICE_APPLIED_WITHIN_MS}.
   */
  arm(type: string, makesChoice: boolean) {
    armed = new Promise((resolve, reject) => {
      const onEvent = (): void => {
        document.removeEventListener(type, onEvent, true)
        const t0 = performance.now()
        onScreen.lastApply.start = 0
        onScreen.lastApply.end = 0
        let mutatedAt = 0
        const observer = new MutationObserver(() => {
          const isCommitTimed = !makesChoice || onScreen.lastApply.end > 0
          if (mutatedAt === 0 && isCommitTimed) mutatedAt = performance.now()
        })
        observer.observe(rootElement, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        })
        const finishAtPaint = ({ raf, paint }: { raf: number; paint: number }): void => {
          // The frame that shows the choice is the first to start after its commit.
          if (makesChoice && (mutatedAt === 0 || raf < mutatedAt)) {
            if (paint - t0 > CHOICE_APPLIED_WITHIN_MS) {
              observer.disconnect()
              reject(new Error(`the ${type} made no choice`))
            } else void nextPaint().then(finishAtPaint)
            return
          }
          observer.disconnect()
          const applied = onScreen.lastApply.start >= t0
          resolve({
            beforeApplyMs: applied ? onScreen.lastApply.start - t0 : null,
            applyMs: applied ? onScreen.lastApply.end - onScreen.lastApply.start : null,
            applyEndToCommitMs:
              applied && mutatedAt > 0 ? mutatedAt - onScreen.lastApply.end : null,
            toCommitMs: mutatedAt > 0 ? mutatedAt - t0 : null,
            commitToPaintMs: mutatedAt > 0 ? paint - mutatedAt : null,
            toRafMs: raf - t0,
            totalMs: paint - t0,
          })
        }
        void nextPaint().then(finishAtPaint)
      }
      document.addEventListener(type, onEvent, true)
    })
  },

  /** The armed measurement, once its event has run and the next frame painted. */
  result(): Promise<Measured> {
    if (armed === undefined) throw new Error('arm first')
    return armed
  },

  /**
   * Don't add for the plan's entry at `index` through the actions, with no
   * DOM event (for a row the page does not show: a folded one), rendered
   * synchronously as a discrete event's update is; measured by an arm('harness-choice') made first.
   */
  chooseWithoutDom(index: number) {
    const entry = onScreen.state?.review.plan.entries.at(index)
    if (entry === undefined || onScreen.actions === undefined) throw new Error('no entry')
    const actions = onScreen.actions
    document.dispatchEvent(new Event('harness-choice'))
    flushSync(() => {
      void actions.makeChoice([RecordKeyed.keyOf(entry)], RecordChoice.DontAdd())
    })
  },

  /** DOM nodes and component renders since the last clear (count builds only). */
  census() {
    const renders = globalThis.componentRenders
    return {
      domNodes: document.getElementsByTagName('*').length,
      renders:
        renders === undefined
          ? null
          : Object.fromEntries([...renders].toSorted((a, b) => b[1] - a[1])),
    }
  },
  clearRenders() {
    globalThis.componentRenders?.clear()
  },
}

declare global {
  interface Window {
    /** The harness run.ts drives. */
    harness: typeof harness
  }
}

window.harness = harness
