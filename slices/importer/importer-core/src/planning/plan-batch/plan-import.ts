/**
 * Building the import plan: an import's copies given candidates as the
 * caller names, and suggested from what the server holds.
 *
 * @packageDocumentation
 */
import { randomResourceId } from '@wildflowerhealthio/fhir-r4-adoption'
import { Effect } from 'effect'

import type { ImportPlan, PlacedResource } from '../../domain/index.ts'
import {
  attributeCandidateAnswers,
  attributeExternalReferenceAnswers,
} from './find-candidates/attribute-answers.ts'
import { buildCandidateQueries } from './find-candidates/build-candidate-queries.ts'
import * as ExternalReferenceLookups from './find-candidates/external-reference-lookups.ts'
import type * as PlanLookups from './find-candidates/plan-lookups.ts'
import { groupPlacedResources } from './group-placed-resources.ts'
import { suggestPlan } from './suggest-plan.ts'

/**
 * The import plan of `copies`. Their records are asked about
 * (`buildCandidateQueries`) and `findCandidates` answers; their external
 * references are asked about (`ExternalReferenceLookups.queryOf`) and
 * `lookUpExternalReferences` answers; the two run at once. Each answer is
 * given to the record or the reference that asked it
 * (`attributeCandidateAnswers`, `attributeExternalReferenceAnswers`), each
 * record with its id if saved as new, a random one (`randomResourceId`) when
 * a server record sits under its provisional id. The records are then
 * suggested from what was found ({@link suggestPlan}).
 *
 * @param copies - Every copy of every record of the import, in plan order
 * @param lookups - `PlanLookups.onServer` to look on the FHIR server, or
 *   `PlanLookups.nothingFound` for an import with no server
 * @returns The plan; fails with whatever either lookup fails with, and dies
 *   when either gives more or fewer answers than it was asked queries
 */
const planImport = <E, R>(
  copies: readonly PlacedResource.Type[],
  { findCandidates, lookUpExternalReferences }: PlanLookups.Type<E, R>
): Effect.Effect<ImportPlan.Type, E, R> => {
  const { records, recordReferences } = groupPlacedResources(copies)
  const candidateQueries = buildCandidateQueries(records)
  const externalReferenceQueries = recordReferences.external.map(ExternalReferenceLookups.queryOf)
  return Effect.all(
    {
      recordsWithCandidates: findCandidates(candidateQueries).pipe(
        Effect.flatMap((answers) =>
          attributeCandidateAnswers(randomResourceId, candidateQueries, answers)
        )
      ),
      externalReferenceExactMatches: lookUpExternalReferences(externalReferenceQueries).pipe(
        Effect.flatMap((answers) =>
          attributeExternalReferenceAnswers(externalReferenceQueries, answers)
        )
      ),
    },
    { concurrency: 'unbounded' }
  ).pipe(
    Effect.map(({ recordsWithCandidates, externalReferenceExactMatches }) =>
      suggestPlan(recordsWithCandidates, externalReferenceExactMatches, recordReferences)
    )
  )
}

export { planImport }
