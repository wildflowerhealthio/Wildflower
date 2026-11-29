/**
 * An import run with no reviewer: a picked batch, or copies already read,
 * planned with every suggestion taken, resolved and written as one
 * transaction's resources, which the caller persists.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { ImportPlan, type PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Data, Effect, Option } from 'effect'

import type { ReadRegistry } from './pipeline/1-batch/claim-picks.ts'
import type * as ImportedCopy from './pipeline/3-place/imported-copy.ts'
import * as ImportedRecord from './pipeline/4-group/imported-record.ts'
import type * as RecordKey from './pipeline/4-group/record-key.ts'
import type { FindStoredMatch } from './pipeline/5-match/find-stored-match.ts'
import * as ImportWrite from './pipeline/7-resolve/import-write.ts'
import type * as PlanResolution from './pipeline/7-resolve/plan-resolution.ts'
import { resolvePlan } from './pipeline/7-resolve/resolve-plan.ts'
import { planImport } from './plan-import.ts'
import { type BatchCopies, copiesOf, readBatchCopies } from './read/read-batch-copies.ts'
import type { FormatSettings } from './registry.ts'

/** One record with no choice, as a failure names it: its key and its title. */
interface UndecidedRecord {
  readonly key: RecordKey.Type
  readonly title: string
}

/**
 * The run's plan left records with no choice: their suggestions need a
 * reviewer (several stored records are the record, or several name matches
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
      title: ImportedRecord.titleOf(record),
    }))
  )

/**
 * Import copies already read with every suggestion taken: the copies are
 * matched by `findMatch` and planned (`planImport`), resolved
 * (`resolvePlan`) and written (`ImportWrite.of`).
 *
 * @param copies - Every copy of the import, in plan order (`copiesOf`, or
 *   one format's `fileCopiesOf`)
 * @param findMatch - `findStoredMatch` to match against the FHIR server, or
 *   `noStore` for an import with no store, every record then saved as new
 * @returns The resolution and the resources to write, which nothing here
 *   sends; fails with {@link UndecidedRecords} naming every record a reviewer
 *   has to decide, and with whatever `findMatch` fails with
 */
const importCopiesWithSuggestions = <E, R>(
  copies: readonly ImportedCopy.Type[],
  findMatch: FindStoredMatch<E, R>
): Effect.Effect<SuggestedWrite, E | UndecidedRecords, R> =>
  Effect.gen(function* () {
    const plan = yield* planImport(copies, findMatch)
    const resolution = yield* resolvePlan(plan)
    const resources = yield* ImportWrite.match(ImportWrite.of(resolution), {
      Ready: ({ resources: ready }) => Effect.succeed(ready),
      Blocked: ({ undecided }) =>
        Effect.fail(new UndecidedRecords({ records: undecidedRecordsOf(plan, undecided) })),
    })
    return { resolution, resources }
  })

/**
 * Read `picks` and import them with every suggestion taken: the batch is
 * read as copies of records (`readBatchCopies`) and its copies imported
 * ({@link importCopiesWithSuggestions}).
 *
 * @param registry - The registered formats
 * @param settings - Every format's settings
 * @param picks - The batch, in pick order
 * @param findMatch - `findStoredMatch` to match against the FHIR server, or
 *   `noStore` for an import with no store, every record then saved as new
 * @returns The resolution and the resources to write, which nothing here
 *   sends; fails with {@link UndecidedRecords} naming every record a reviewer
 *   has to decide, and with whatever `findMatch` fails with
 *
 * @remarks
 * A file set the import stage cannot import is reported as an unreadable row
 * per picked file of its format, as `readBatchCopies` reports it, and the
 * rest of the batch is imported.
 */
const importWithSuggestions = <E, R, RMatch>(
  registry: ReadRegistry<R>,
  settings: FormatSettings,
  picks: readonly PickedFile.NamedBytes[],
  findMatch: FindStoredMatch<E, RMatch>
): Effect.Effect<SuggestedImport, E | UndecidedRecords, R | RMatch> =>
  Effect.gen(function* () {
    const batchCopies = yield* readBatchCopies(registry, settings, picks)
    const suggestedWrite = yield* importCopiesWithSuggestions(copiesOf(batchCopies), findMatch)
    return { ...batchCopies, ...suggestedWrite }
  })

export { importCopiesWithSuggestions, importWithSuggestions, UndecidedRecords }
export type { SuggestedImport, SuggestedWrite, UndecidedRecord }
