/**
 * Building the import plan: an import's copies matched as the caller names
 * and suggested from what the server holds.
 *
 * @packageDocumentation
 */
import { randomResourceId } from '@wildflowerhealthio/fhir-r4-adoption'
import { Effect } from 'effect'

import type * as PlacedResource from '../3-place/placed-resource.ts'
import { groupPlacedResources } from '../4-group/group-placed-resources.ts'
import * as MatchedRecord from '../5-match/matched-record.ts'
import type { Matcher } from '../5-match/matcher.ts'
import { thatThrowsIfAnswersDifferFromInput } from '../5-match/that-throws-if-answers-differ-from-input.ts'
import { suggestPlan } from '../6-suggest/suggest-plan.ts'
import type * as ImportPlan from './import-plan.ts'

/**
 * The import plan of `copies`. Their records (`groupPlacedResources`) are
 * matched by `matcher`. Each matched record is given the id it is written
 * under if it is saved as new (`MatchedRecord.withIdIfSavedAsNew`), in plan
 * order. The records are then suggested from what `matcher` found
 * ({@link suggestPlan}).
 *
 * @param copies - Every copy of every record of the import, in plan order
 * @param matcher - `matchAgainstServer` to match against the FHIR
 *   server, or `noServer` for an import with no server
 * @param mintId - Draws the id of each record a server record sits under
 *   the provisional id of; `randomResourceId` outside tests
 * @returns The plan; fails with whatever `matcher` fails with, and dies
 *   when the matcher answers about other records or external references
 *   than the ones it was asked about
 *   (`thatThrowsIfAnswersDifferFromInput`): a plan is of the records it was
 *   asked to plan
 */
const planImport = <E, R>(
  copies: readonly PlacedResource.Type[],
  matcher: Matcher<E, R>,
  mintId: () => string = randomResourceId
): Effect.Effect<ImportPlan.Type, E, R> => {
  const { records, recordReferences } = groupPlacedResources(copies)
  return thatThrowsIfAnswersDifferFromInput(matcher)(records, recordReferences.external).pipe(
    Effect.map(({ records: matchedRecords, externalReferences }) =>
      suggestPlan(
        matchedRecords.map((matchedRecord) =>
          MatchedRecord.withIdIfSavedAsNew(mintId, matchedRecord)
        ),
        externalReferences,
        recordReferences
      )
    )
  )
}

export { planImport }
