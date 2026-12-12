/**
 * Building the import plan: an import's copies given candidates as the
 * caller names, and suggested from what the server holds.
 *
 * @packageDocumentation
 */
import { randomResourceId } from '@wildflowerhealthio/fhir-r4-adoption'
import { Effect } from 'effect'

import type { ImportPlan, PlacedResource } from '../../domain/index.ts'
import { attributeAnswers } from './find-candidates/attribute-answers.ts'
import { buildCandidateQueries } from './find-candidates/build-candidate-queries.ts'
import * as ExternalReferenceLookups from './find-candidates/external-reference-lookups.ts'
import type * as FindCandidates from './find-candidates/find-candidates.ts'
import { groupPlacedResources } from './group-placed-resources.ts'
import { suggestPlan } from './suggest-plan.ts'

/**
 * The import plan of `copies`. Their records (`buildCandidateQueries`) and
 * external references (`ExternalReferenceLookups.queryOf`) are asked about,
 * `findCandidates` answers, and each answer is given to the record or the
 * reference that asked it (`attributeAnswers`), each record with its id if
 * saved as new, a random one (`randomResourceId`) when a server record sits
 * under its provisional id. The records are then suggested from what was found
 * ({@link suggestPlan}).
 *
 * @param copies - Every copy of every record of the import, in plan order
 * @param findCandidates - `FindCandidates.findCandidatesOnServer` to find candidates on the FHIR
 *   server, or `FindCandidates.nothingFound` for an import with no server
 * @returns The plan; fails with whatever `findCandidates` fails with, and dies
 *   when `findCandidates` gives more or fewer answers than it was asked queries
 */
const planImport = <E, R>(
  copies: readonly PlacedResource.Type[],
  findCandidates: FindCandidates.Type<E, R>
): Effect.Effect<ImportPlan.Type, E, R> => {
  const { records, recordReferences } = groupPlacedResources(copies)
  const candidateQueries = buildCandidateQueries(records)
  const externalReferenceQueries = recordReferences.external.map(ExternalReferenceLookups.queryOf)
  return findCandidates(candidateQueries, externalReferenceQueries).pipe(
    Effect.flatMap((answers) =>
      attributeAnswers(randomResourceId, candidateQueries, externalReferenceQueries, answers)
    ),
    Effect.map((recordsWithCandidates) => suggestPlan(recordsWithCandidates, recordReferences))
  )
}

export { planImport }
