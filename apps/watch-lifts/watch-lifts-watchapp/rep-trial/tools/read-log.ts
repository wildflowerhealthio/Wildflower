// Makes a CSV file of each set in a log of the trial:
//   pebble logs --cloudpebble | tee trial.log
//   node tools/read-log.ts trial.log <folder>
// A set printed more than once gives one file; one with lines missing is named
// and skipped.
/* oxlint-disable no-console -- a command-line tool */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** What `src/pkjs/index.js` prints of a set before its samples. */
type RecordedSet = {
  readonly startedAt: number
  readonly lift: number
  readonly repsDone: number
  readonly repsCounted: number
  readonly elapsedMs: number
  readonly sampleCount: number
  readonly gapCount: number
  readonly longestGapMs: number
}

const LIFTS = ['squat', 'bench-press', 'barbell-row', 'overhead-press', 'deadlift']
const BYTES_PER_SAMPLE = 6

const [logPath, folder] = process.argv.slice(2)
if (logPath === undefined || folder === undefined) {
  console.error('Usage: node read-log.ts <log> <folder>')
  process.exit(1)
}

const sets = new Map<string, RecordedSet>()
const hexByLineById = new Map<string, Map<number, string>>()
for (const line of readFileSync(logPath, 'utf8').split('\n')) {
  const header = /REPTRIAL-SET (\{.*\})/.exec(line)?.[1]
  if (header !== undefined) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the trial's own output
    const set = JSON.parse(header) as RecordedSet
    sets.set(String(set.startedAt), set)
  }
  const [, id, place, hex] = /REPTRIAL-DATA (\d+) (\d+) ([0-9a-f]+)/.exec(line) ?? []
  if (id !== undefined && place !== undefined && hex !== undefined) {
    const hexByLine = hexByLineById.get(id) ?? new Map<number, string>()
    hexByLineById.set(id, hexByLine.set(Number(place), hex))
  }
}

mkdirSync(folder, { recursive: true })
for (const [id, set] of sets) {
  const lines = [...(hexByLineById.get(id) ?? [])].toSorted(([a], [b]) => a - b)
  const bytes = Buffer.from(lines.map(([, hex]) => hex).join(''), 'hex')
  if (bytes.length !== set.sampleCount * BYTES_PER_SAMPLE) {
    const found = Math.floor(bytes.length / BYTES_PER_SAMPLE)
    console.error(`Set ${id}: ${found} of ${set.sampleCount} samples; skipped`)
    continue
  }
  const rows = Array.from({ length: set.sampleCount }, (_, sample) =>
    [0, 2, 4].map((offset) => bytes.readInt16LE(sample * BYTES_PER_SAMPLE + offset)).join(',')
  )
  const path = join(folder, `${id}-${LIFTS[set.lift] ?? 'lift'}-${set.repsDone}-reps.csv`)
  writeFileSync(path, `${rows.join('\n')}\n`)
  const hz = ((set.sampleCount * 1000) / set.elapsedMs).toFixed(1)
  console.log(
    `${path}: did ${set.repsDone}, counted ${set.repsCounted}, ${hz} Hz, ` +
      `${set.gapCount} gaps, longest ${set.longestGapMs} ms`
  )
}
