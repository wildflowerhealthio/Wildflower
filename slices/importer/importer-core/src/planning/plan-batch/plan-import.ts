/**
 * Building the import plan: an import's copies matched as the caller names
 * and suggested from what the server holds.
 *
 * @packageDocumentation
 */
import { randomResourceId } from '@wildflowerhealthio/fhir-r4-adoption'
import { Effect } from 'effect'

import type { ImportPlan, PlacedResource } from '../../domain/index.ts'
import { groupPlacedResources } from './group-placed-resources.ts'
import { attributeAnswers } from './match/attribute-answers.ts'
import { buildMatchQueries } from './match/build-match-queries.ts'
import type { Matcher } from './match/matcher.ts'
import { suggestPlan } from './suggest-plan.ts'

/**
 * The import plan of `copies`. Their records (`groupPlacedResources`) and
 * external references are asked about (`buildMatchQueries`), `matcher`
 * answers, and each answer is given to the record or the reference that
 * asked it (`attributeAnswers`), each record with its id if saved as new, a
 * random one (`randomResourceId`) when a server record sits under its
 * provisional id. The records are then suggested from what was found
 * ({@link suggestPlan}).
 *
 * @param copies - Every copy of every record of the import, in plan order
 * @param matcher - `matchAgainstServer` to match against the FHIR
 *   server, or `noServer` for an import with no server
 * @returns The plan; fails with whatever `matcher` fails with, and dies
 *   when the matcher gives more or fewer answers than it was asked queries
 */
const planImport = <E, R>(
  copies: readonly PlacedResource.Type[],
  matcher: Matcher<E, R>
): Effect.Effect<ImportPlan.Type, E, R> => {
  const { records, recordReferences } = groupPlacedResources(copies)
  const queries = buildMatchQueries(records, recordReferences.external)
  return matcher(queries).pipe(
    Effect.flatMap((answers) => attributeAnswers(randomResourceId, queries, answers)),
    Effect.map((matchedRecords) => suggestPlan(matchedRecords, recordReferences))
  )
}

export { planImport }
