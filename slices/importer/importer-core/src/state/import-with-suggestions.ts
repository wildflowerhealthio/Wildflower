// oxlint-disable import/max-dependencies -- the two runs with no reviewer compose every step, one directly and one through the import's state
/**
 * An import run with no reviewer: a picked batch, or copies already read,
 * planned with every suggestion taken, resolved and written as one
 * transaction's resources, which the caller persists.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Data, DateTime, Effect, Option } from 'effect'

import type { ReadRegistry } from '../pipeline/1-batch/claim-picks.ts'
import type * as PlacedResource from '../pipeline/3-place/placed-resource.ts'
import * as IncomingRecord from '../pipeline/4-group/incoming-record.ts'
import type * as RecordKey from '../pipeline/4-group/record-key.ts'
import type { Matcher } from '../pipeline/5-match/matcher.ts'
import * as ImportWrite from '../pipeline/7-resolve/import-write.ts'
import type * as PlanResolution from '../pipeline/7-resolve/plan-resolution.ts'
import { resolvePlan } from '../pipeline/7-resolve/resolve-plan.ts'
import * as ImportPlan from '../pipeline/plan/import-plan.ts'
import type { BatchCopies } from '../read/read-batch-copies.ts'
import type { FormatSettings } from '../registry.ts'
import * as ImportEvent from './import-event.ts'
import * as ImportState from './import-state.ts'
import { planImport } from './plan-import.ts'
import type { Review } from './review.ts'
import { performWork } from './run-work.ts'
import * as Work from './work.ts'

/** One record with no choice, as a failure names it: its key and its title. */
interface UndecidedRecord {
  readonly key: RecordKey.Type
  readonly title: string
}

/**
 * The run's plan left records with no choice: their suggestions need a
 * reviewer (several server records are the record, or several look-alikes
 * on a record other records reference), so nothing can be written.
 */
class UndecidedRecords extends Data.TaggedError('UndecidedRecords')<{
  readonly records: readonly UndecidedRecord[]
}> {
  override get message(): string {
    return `No choice for ${this.records.map(({ title }) => title).join(', ')}`
  }
}

/**
 * Copies imported with every suggestion taken: the plan resolved, and the
 * resources of the one transaction that writes it.
 */
interface SuggestedWrite {
  readonly resolution: PlanResolution.Type
  /** The transaction's resources, each once, in plan order (`ImportWrite.Ready`). */
  readonly resources: readonly FhirResourceWithId[]
}

/**
 * A run's result: the batch as read (`readBatchCopies`), each claimed
 * format's `FormatCopies` (its format, copies, notes and unreadable files)
 * in registry order and the picks no format claimed, beside the plan
 * resolved and the resources of the one transaction that writes it
 * ({@link SuggestedWrite}). `formats[].copies` are the copies the plan was
 * built from, the same resources the resolution's records hold.
 */
interface SuggestedImport extends BatchCopies, SuggestedWrite {}

/** The records of `plan` under `keys`, each named by its key and its title. */
const undecidedRecordsOf = (
  plan: ImportPlan.Type,
  keys: readonly RecordKey.Type[]
): readonly UndecidedRecord[] =>
  Arr.filterMap(keys, (key) =>
    Option.map(ImportPlan.get(plan, key), ({ record }) => ({
      key,
      title: IncomingRecord.titleOf(record),
    }))
  )

/**
 * Import copies already read with every suggestion taken: the copies are
 * matched by `matcher` and planned (`planImport`), resolved
 * (`resolvePlan`) at the clock's instant, read once, and written
 * (`ImportWrite.of`). A direct composition of the steps an import's state
 * also reads its review with (`ImportState`), for copies placed already,
 * which no picked file reads.
 *
 * @param copies - Every copy of the import, in plan order (`copiesOf`, or
 *   one format's `fileCopiesOf`)
 * @param matcher - `matchAgainstServer` to match against the FHIR
 *   server, or `noServer` for an import with no server, every record then
 *   saved as new
 * @returns The resolution and the resources to write, which nothing here
 *   sends; fails with {@link UndecidedRecords} naming every record a reviewer
 *   has to decide, and with whatever `matcher` fails with
 */
const importCopiesWithSuggestions = <E, R>(
  copies: readonly PlacedResource.Type[],
  matcher: Matcher<E, R>
): Effect.Effect<SuggestedWrite, E | UndecidedRecords, R> =>
  Effect.gen(function* () {
    const plan = yield* planImport(copies, matcher)
    const now = yield* DateTime.now
    const resolution = resolvePlan(plan, now)
    const resources = yield* ImportWrite.match(ImportWrite.of(resolution), {
      Ready: ({ resources: ready }) => Effect.succeed(ready),
      Blocked: ({ undecided }) =>
        Effect.fail(new UndecidedRecords({ records: undecidedRecordsOf(plan, undecided) })),
    })
    return { resolution, resources }
  })

/** What an import with no review imports, a run of no picks: nothing read, nothing planned, nothing to write. */
const NOTHING_REVIEWED: SuggestedImport = {
  formats: [],
  unrecognizedFiles: [],
  resolution: [],
  resources: [],
}

/**
 * `review` imported with every suggestion taken: the batch as read beside
 * the resolution and the resources of its write when it is ready; fails with
 * {@link UndecidedRecords} when a record is left for a reviewer.
 */
const suggestedImportOf = (review: Review): Effect.Effect<SuggestedImport, UndecidedRecords> =>
  ImportWrite.match(review.write, {
    Ready: ({ resources }) =>
      Effect.succeed({ ...review.batchCopies, resolution: review.resolution, resources }),
    Blocked: ({ undecided }) =>
      Effect.fail(new UndecidedRecords({ records: undecidedRecordsOf(review.plan, undecided) })),
  })

/**
 * Read `picks` and import them with every suggestion taken: an import's
 * state with no reviewer, the picks picked (`ImportState`), its read done
 * (`performWork`) and reported, and the write of the plan it then reviews
 * read.
 *
 * @param registry - The registered formats
 * @param settings - Every format's settings
 * @param picks - The batch, in pick order
 * @param matcher - `matchAgainstServer` to match against the FHIR
 *   server, or `noServer` for an import with no server, every record then
 *   saved as new
 * @returns The resolution and the resources to write, which nothing here
 *   sends, resolved at the instant the picks were read; fails with
 *   {@link UndecidedRecords} naming every record a reviewer has to decide,
 *   and with whatever `matcher` fails with
 *
 * @remarks
 * A file set Place cannot finish is reported as an unreadable row
 * per picked file of its format, as `readBatchCopies` reports it, and the
 * rest of the batch is imported. A state with no review, which no picks
 * leave, imports nothing.
 */
const importWithSuggestions = <E, R, RMatch>(
  registry: ReadRegistry<R>,
  settings: FormatSettings,
  picks: readonly PickedFile.NamedBytes[],
  matcher: Matcher<E, RMatch>
): Effect.Effect<SuggestedImport, E | UndecidedRecords, R | RMatch> => {
  const picked = ImportState.apply(
    ImportState.initial(settings),
    ImportEvent.FilesPicked({ picks })
  )
  const read = Option.match(
    Option.filter(ImportState.pendingWorkOf(picked), Work.is('ReadPicks')),
    {
      onNone: () => Effect.succeed(picked),
      onSome: (work) =>
        Effect.map(performWork({ registry, matcher })(work), (report) =>
          ImportState.apply(picked, report)
        ),
    }
  )
  return Effect.flatMap(read, (state) =>
    Option.match(ImportState.reviewOf(state), {
      onNone: () => Effect.succeed(NOTHING_REVIEWED),
      onSome: suggestedImportOf,
    })
  )
}

export { importCopiesWithSuggestions, importWithSuggestions, UndecidedRecords }
export type { SuggestedImport, SuggestedWrite, UndecidedRecord }
