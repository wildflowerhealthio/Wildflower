/**
 * An import run with no reviewer: a picked batch, or file-set records already read,
 * planned with every suggestion taken, resolved and written as one
 * transaction's resources, which the caller persists.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Data, DateTime, Effect, Option } from 'effect'

import {
  type BatchAsRead,
  fileSetRecordsOf,
  ImportPlan,
  type FileSetRecord,
  RecordDesignation,
  type RecordKey,
  RecordKeyed,
  Suggestion,
} from '../domain/index.ts'
import {
  type FindCandidates,
  type FindExternalReferenceTargets,
  planImport,
  type ReadRegistry,
  readPickedFiles,
} from '../planning/index.ts'
import { ImportWrite, type PlanResolution, resolvePlan } from '../review/index.ts'

/** One record only a reviewer can decide, as a failure names it: its key and its designation. */
interface UndecidedRecord {
  readonly key: RecordKey.Type
  readonly designation: string
}

/**
 * The run's plan holds records only a reviewer can decide
 * (`Suggestion.blocksImportWithNoReviewer`), so nothing can be written.
 */
class UndecidedRecords extends Data.TaggedError('UndecidedRecords')<{
  readonly records: readonly UndecidedRecord[]
}> {
  override get message(): string {
    return `No choice for ${this.records.map(({ designation }) => designation).join(', ')}`
  }
}

/**
 * File-set records imported with every suggestion taken: the plan resolved, and the
 * resources of the one transaction that writes it.
 */
interface SuggestedWrite {
  readonly resolution: PlanResolution.Type
  /** The transaction's resources, each once, in plan order (`ImportWrite.Ready`). */
  readonly resources: readonly FhirResourceWithId[]
}

/**
 * A run's result: the batch as read (`readPickedFiles`), its file sets in
 * plan order, the picks a format claimed that are in no file set and the
 * picks no format claimed, beside the plan resolved and the resources of
 * the one transaction that writes it ({@link SuggestedWrite}). The file
 * sets' file-set records are the file-set records the plan was built from, the same resources
 * the resolution's records hold.
 */
interface SuggestedImport extends Omit<BatchAsRead, 'readAt'>, SuggestedWrite {}

/** The records of `plan` under `keys`, each named by its key and its designation. */
const undecidedRecordsOf = (
  plan: ImportPlan.Type,
  keys: readonly RecordKey.Type[]
): readonly UndecidedRecord[] =>
  Arr.filterMap(keys, (key) =>
    Option.map(ImportPlan.get(plan, key), (entry) => ({
      key,
      designation: RecordDesignation.designationOf(entry),
    }))
  )

/**
 * SKETCH (#1470). Who is one person, for an import with no reviewer: the
 * records of `question` to combine, or none of them to keep them separate;
 * `None` when the caller cannot say.
 *
 * Both functions below take one. The default says `None` to every question,
 * so an import that meets one fails with {@link UndecidedRecords} naming
 * its records and writes nothing. For an answer that names records, they
 * are combined with what the check step would show unedited
 * (`synthesizedCombinationOf`), so the content comes over there too.
 *
 * The Synthetic Data Loader and the golden imports, the only imports that
 * run so, pass {@link asTickedAtFirst}: we expect it to tell their
 * people apart, which running them will show.
 */
type AnswerSamePersonQuestion = (
  question: SamePersonQuestion.Type
) => Option.Option<readonly RecordKey.Type[]>

/** SKETCH (#1470). Says that the records ticked at first are one; `None` for a question with none ticked. */
declare const asTickedAtFirst: AnswerSamePersonQuestion

/**
 * Import file-set records already read with every suggestion taken: the file-set records are
 * given their candidates by `findCandidates`, their external references'
 * targets by `findExternalReferenceTargets`, and planned (`planImport`), resolved
 * (`resolvePlan`) at the clock's instant, read once, and written
 * (`ImportWrite.of`).
 *
 * @param fileSetRecords - Every file-set record of the import, in plan order (`fileSetRecordsOf`)
 * @param findCandidates - `FindCandidates.findCandidatesOnServer` to find
 *   the records' candidates on the FHIR server, or `FindCandidates.nothingFound`
 *   for an import with no server, every record then saved as new but one
 *   that names no patient, which is not added
 * @param findExternalReferenceTargets -
 *   `FindExternalReferenceTargets.findExternalReferenceTargetsOnServer` to find
 *   the external references' targets on the FHIR server, or
 *   `FindExternalReferenceTargets.nothingFound` for an import with no server
 * @returns The resolution and the resources to write, which nothing here
 *   sends; fails with {@link UndecidedRecords} naming every record a reviewer
 *   has to decide, and with whatever either finder fails with
 */
const importFileSetRecordsWithSuggestions = <E, R>(
  fileSetRecords: readonly FileSetRecord.Type[],
  findCandidates: FindCandidates.Type<E, R>,
  findExternalReferenceTargets: FindExternalReferenceTargets.Type<E, R>
): Effect.Effect<SuggestedWrite, E | UndecidedRecords, R> =>
  Effect.gen(function* () {
    const plan = yield* planImport(fileSetRecords, findCandidates, findExternalReferenceTargets)
    const keysOfRecordsOnlyAReviewerDecides = plan.entries
      .filter(({ suggestion }) => Suggestion.blocksImportWithNoReviewer(suggestion.reason))
      .map(RecordKeyed.keyOf)
    if (keysOfRecordsOnlyAReviewerDecides.length > 0) {
      return yield* new UndecidedRecords({
        records: undecidedRecordsOf(plan, keysOfRecordsOnlyAReviewerDecides),
      })
    }
    const now = yield* DateTime.now
    const resolution = resolvePlan(now, plan)
    const resources = yield* ImportWrite.match(ImportWrite.of(resolution), {
      Ready: ({ resources: ready }) => Effect.succeed(ready),
      Blocked: ({ undecided }) =>
        Effect.fail(new UndecidedRecords({ records: undecidedRecordsOf(plan, undecided) })),
    })
    return { resolution, resources }
  })

/**
 * Read `picks` and import them with every suggestion taken: the batch is
 * read as file-set records (`readPickedFiles`) and those imported
 * ({@link importFileSetRecordsWithSuggestions}).
 *
 * @param registry - The registered formats, each file set read under its
 *   format's `defaultSettings`
 * @param picks - The batch, in pick order
 * @param findCandidates - `FindCandidates.findCandidatesOnServer` to find
 *   the records' candidates on the FHIR server, or `FindCandidates.nothingFound`
 *   for an import with no server, every record then saved as new but one
 *   that names no patient, which is not added
 * @param findExternalReferenceTargets -
 *   `FindExternalReferenceTargets.findExternalReferenceTargetsOnServer` to find
 *   the external references' targets on the FHIR server, or
 *   `FindExternalReferenceTargets.nothingFound` for an import with no server
 * @returns The resolution and the resources to write, which nothing here
 *   sends; fails with {@link UndecidedRecords} naming every record a reviewer
 *   has to decide, and with whatever either finder fails with
 *
 * @remarks
 * A file set its decode rejects, or Place cannot finish, is `Unreadable`,
 * as `readPickedFiles` reads it, and the rest of the batch is imported.
 */
const importWithSuggestions = <E, R, RMatch>(
  registry: ReadRegistry<R>,
  picks: readonly PickedFile.NamedBytes[],
  findCandidates: FindCandidates.Type<E, RMatch>,
  findExternalReferenceTargets: FindExternalReferenceTargets.Type<E, RMatch>
): Effect.Effect<SuggestedImport, E | UndecidedRecords, R | RMatch> =>
  Effect.gen(function* () {
    const read = yield* readPickedFiles(registry, picks)
    const suggestedWrite = yield* importFileSetRecordsWithSuggestions(
      fileSetRecordsOf(read),
      findCandidates,
      findExternalReferenceTargets
    )
    return { ...read, ...suggestedWrite }
  })

export { importFileSetRecordsWithSuggestions, importWithSuggestions, UndecidedRecords }
export type { SuggestedImport, SuggestedWrite, UndecidedRecord }
