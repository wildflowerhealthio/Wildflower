/**
 * The rules for the record the reviewer picks for an incoming record to
 * merge into: a server record, or another incoming record.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'

import { ImportPlan, type RecordKey } from '../domain/index.ts'
import { otherRecordCollidingWith } from './colliding-record.ts'
import {
  mergeFillingGaps,
  possibleMergeIntoPicked,
  possibleMergeIntoPickedIncoming,
} from './possible-merges.ts'

/**
 * `plan` with the record under `key` merged into `existing`, a server
 * record the reviewer picks. The merge takes the fields that fill a gap in
 * `existing` (`mergeFillingGaps`).
 *
 * @remarks
 * The differences are those of the possible merge into `existing`
 * (`possibleMergeIntoPicked`): what has accumulated into `existing` when
 * the record's turn comes is applied to it first.
 *
 * A pick of a server record another record's id collides with
 * (`otherRecordCollidingWith`) is refused: merging into it would
 * leave that record to be saved as new over it, or beside it as a second
 * record of one entity. The page says why before a reviewer can make it.
 *
 * @returns `None`, the plan unchanged, when `plan` holds no entry for a
 *   record under `key`, and when the pick is refused.
 */
const chooseExisting = (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  existing: FhirResourceWithId
): Option.Option<ImportPlan.Type> =>
  Option.isSome(otherRecordCollidingWith(plan, key, existing))
    ? Option.none()
    : Option.map(possibleMergeIntoPicked(plan, key, existing), (possibleMerge) =>
        ImportPlan.choose(plan, [key], mergeFillingGaps(possibleMerge))
      )

/**
 * `plan` with the record under `key` merged into the incoming record under
 * `into`, which the reviewer picks, taking the fields that fill a gap in it
 * (`mergeFillingGaps`), as {@link chooseExisting} does for a server record.
 *
 * @returns `None` when `into` is not one the record could merge into
 *   (`possibleMergeIntoPickedIncoming`): the two are one record or of two
 *   types, `into` is not saved as new, or the record under `key` has an
 *   identity match on the server that may be its own, which is where it
 *   goes.
 */
const chooseIncoming = (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  into: RecordKey.Type
): Option.Option<ImportPlan.Type> =>
  Option.map(possibleMergeIntoPickedIncoming(plan, key, into), (possibleMerge) =>
    ImportPlan.choose(plan, [key], mergeFillingGaps(possibleMerge))
  )

export { chooseExisting, chooseIncoming }
