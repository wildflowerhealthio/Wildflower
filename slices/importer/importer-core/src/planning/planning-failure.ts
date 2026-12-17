/**
 * A planning failure: why the Planning machine did not hand on a planned
 * batch.
 *
 * @packageDocumentation
 */
import { Array as Arr, Cause, Data, Option } from 'effect'

import { StoredRecordUnreadable as StoredRecordUnreadableError } from './plan-batch/find-on-server/stored-record-unreadable.ts'

/**
 * - `FilesNotRead`: the files could not be read, or read again.
 * - `MatchingFailed`: the files were read, and their records could not be
 *   matched against the server: a search or a read the server refused,
 *   did not answer, or answered with what the client cannot read, naming
 *   no stored record.
 * - `StoredRecordUnreadable`: the files were read, and the server answered
 *   a search or a read with a stored record the client cannot read, the
 *   record under `storedLiteral`. It may be a record of an entity the
 *   files hold, so the records are not matched without it.
 */
type Type = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  FilesNotRead: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  MatchingFailed: Record<never, never>
  StoredRecordUnreadable: { readonly storedLiteral: string }
}>

/** Why planning a batch as read failed: every planning failure but `FilesNotRead`. */
type OfPlanBatch = Data.TaggedEnum.Value<Type, 'MatchingFailed' | 'StoredRecordUnreadable'>

const {
  FilesNotRead,
  MatchingFailed,
  StoredRecordUnreadable,
  $match: match,
} = Data.taggedEnum<Type>()

/**
 * Why planning a batch failed with `cause`: `StoredRecordUnreadable` when
 * a finder failed naming a stored record the client cannot read, else
 * `MatchingFailed`.
 */
const ofPlanBatchCause = (cause: Cause.Cause<unknown>): OfPlanBatch =>
  Arr.findFirst(
    Cause.failures(cause),
    (error): error is StoredRecordUnreadableError => error instanceof StoredRecordUnreadableError
  ).pipe(
    Option.match({
      onNone: (): OfPlanBatch => MatchingFailed(),
      onSome: ({ storedLiteral }): OfPlanBatch => StoredRecordUnreadable({ storedLiteral }),
    })
  )

export { FilesNotRead, MatchingFailed, match, ofPlanBatchCause, StoredRecordUnreadable }
export type { OfPlanBatch, Type }
