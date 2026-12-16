// Prints the timing results in results/ as table rows, median (min) ms.
import { readFileSync, readdirSync } from 'node:fs'

import { Schema } from 'effect'

const Summary = Schema.Struct({ median: Schema.Number, min: Schema.Number })
const MaybeSummary = Schema.NullOr(Summary)

/** A measured choice's summaries, as run.ts writes them in timing mode. */
const ChoiceTimings = Schema.Struct({
  beforeApplyMs: MaybeSummary,
  applyMs: MaybeSummary,
  applyEndToCommitMs: MaybeSummary,
  toCommitMs: MaybeSummary,
  commitToPaintMs: MaybeSummary,
  totalMs: Summary,
})
const isChoiceTimings = Schema.is(ChoiceTimings)

/** One scenario's results, as run.ts writes them in timing mode. */
const Result = Schema.Struct(
  {
    scenario: Schema.String,
    n: Schema.Number,
    setup: Schema.Unknown,
    model: Schema.optional(Schema.Record({ key: Schema.String, value: MaybeSummary })),
    mount: Schema.Struct({ commit: MaybeSummary, paint: MaybeSummary }),
  },
  Schema.Record({ key: Schema.String, value: Schema.Unknown })
)
const decodeResults = Schema.decodeUnknownSync(Schema.parseJson(Schema.Array(Result)))

const ms = (x: number): string => x.toFixed(x < 10 ? 1 : 0)
const f = (s: typeof MaybeSummary.Type): string =>
  s === null ? '–' : `${ms(s.median)} (${ms(s.min)})`

const dir = new URL('./results/', import.meta.url)
const lines: string[] = []
for (const file of readdirSync(dir)
  .filter((x) => x.endsWith('.json'))
  .toSorted()) {
  for (const r of decodeResults(readFileSync(new URL(file, dir), 'utf8'))) {
    lines.push(`\n## ${r.scenario} n=${r.n}  setup ${JSON.stringify(r.setup)}`)
    for (const [k, v] of Object.entries(r.model ?? {})) lines.push(`model | ${k} | ${f(v)}`)
    lines.push(`mount | commit ${f(r.mount.commit)} | paint ${f(r.mount.paint)}`)
    for (const [k, v] of Object.entries(r)) {
      if (isChoiceTimings(v)) {
        lines.push(
          `${k} | before apply ${f(v.beforeApplyMs)} | apply ${f(v.applyMs)} | apply→commit ${f(v.applyEndToCommitMs)} | to commit ${f(v.toCommitMs)} | commit→paint ${f(v.commitToPaintMs)} | total ${f(v.totalMs)}`
        )
      }
    }
  }
}
process.stdout.write(`${lines.join('\n')}\n`)
