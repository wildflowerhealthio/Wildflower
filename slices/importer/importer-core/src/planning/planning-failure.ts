/**
 * A planning failure: why the Planning machine did not hand on a planned
 * batch.
 *
 * @packageDocumentation
 */
import { NextLinkWithoutCursor } from '@wildflowerhealthio/fhir-r4/clients'
import { Array as Arr, Cause, Chunk, Data, Option } from 'effect'

import { StoredRecordUnreadable as StoredRecordUnreadableError } from './plan-batch/find-on-server/stored-record-unreadable.ts'

/**
 * - `FilesNotRead`: the files could not be read, or read again.
 * - `ReadingTimedOut`: the read, or the read again, outlasted its time
 *   limit on this device and was stopped.
 * - `MatchingFailed`: the files were read, and their records could not be
 *   matched against the server: a search or a read the server refused,
 *   did not answer, or answered with what the client cannot read, naming
 *   no stored record.
 * - `MatchingTimedOut`: the files were read, and the plan outlasted its
 *   time limit waiting on the server's searches and was stopped.
 * - `MatchesOutOfReach`: the files were read, and a search has more matches
 *   than the client can ask the server for. One of those may be a record of
 *   an entity the files hold, so the records are not matched without them,
 *   and the same files fail the same way again.
 * - `StoredRecordUnreadable`: the files were read, and the server answered
 *   a search or a read with a stored record the client cannot read, the
 *   record under `storedLiteral`. It may be a record of an entity the
 *   files hold, so the records are not matched without it.
 */
type Type = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  FilesNotRead: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ReadingTimedOut: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  MatchingFailed: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  MatchingTimedOut: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  MatchesOutOfReach: Record<never, never>
  StoredRecordUnreadable: { readonly storedLiteral: string }
}>

/** Why reading the files, or reading them again, failed. */
type OfReadFiles = Data.TaggedEnum.Value<Type, 'FilesNotRead' | 'ReadingTimedOut'>

/** Why planning a batch as read failed. */
type OfPlanBatch = Data.TaggedEnum.Value<
  Type,
  'MatchingFailed' | 'MatchingTimedOut' | 'MatchesOutOfReach' | 'StoredRecordUnreadable'
>

const {
  FilesNotRead,
  ReadingTimedOut,
  MatchingFailed,
  MatchingTimedOut,
  MatchesOutOfReach,
  StoredRecordUnreadable,
  $match: match,
} = Data.taggedEnum<Type>()

/** Whether `cause` failed by outlasting its time limit (`Effect.timeout`). */
const isTimedOut = (cause: Cause.Cause<unknown>): boolean =>
  Chunk.some(Cause.failures(cause), Cause.isTimeoutException)

/**
 * Why reading the files failed with `cause`: `ReadingTimedOut` when the
 * read outlasted its time limit, else `FilesNotRead`.
 */
const ofReadFilesCause = (cause: Cause.Cause<unknown>): OfReadFiles =>
  isTimedOut(cause) ? ReadingTimedOut() : FilesNotRead()

/** The stored record a finder failed naming, among `cause`'s failures. */
const storedRecordUnreadableIn = (
  cause: Cause.Cause<unknown>
): Option.Option<StoredRecordUnreadableError> =>
  Arr.findFirst(
    Cause.failures(cause),
    (error): error is StoredRecordUnreadableError => error instanceof StoredRecordUnreadableError
  )

/** Whether a search in `cause` stopped at a `next` link the client can't follow. */
const isOutOfReach = (cause: Cause.Cause<unknown>): boolean =>
  Chunk.some(Cause.failures(cause), (error) => error instanceof NextLinkWithoutCursor)

/**
 * Why planning a batch failed with `cause`: `MatchingTimedOut` when the
 * plan outlasted its time limit, `StoredRecordUnreadable` when a finder
 * failed naming a stored record the client cannot read,
 * `MatchesOutOfReach` when a search has more matches than the client can ask
 * for, else `MatchingFailed`.
 */
const ofPlanBatchCause = (cause: Cause.Cause<unknown>): OfPlanBatch =>
  isTimedOut(cause)
    ? MatchingTimedOut()
    : storedRecordUnreadableIn(cause).pipe(
        Option.map(({ storedLiteral }): OfPlanBatch => StoredRecordUnreadable({ storedLiteral })),
        Option.getOrElse((): OfPlanBatch =>
          isOutOfReach(cause) ? MatchesOutOfReach() : MatchingFailed()
        )
      )

export {
  FilesNotRead,
  MatchesOutOfReach,
  MatchingFailed,
  MatchingTimedOut,
  match,
  ofPlanBatchCause,
  ofReadFilesCause,
  ReadingTimedOut,
  StoredRecordUnreadable,
}
export type { OfPlanBatch, OfReadFiles, Type }
