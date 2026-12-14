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
  attributeExternalReferenceTargetAnswers,
} from './find-candidates/attribute-answers.ts'
import { buildCandidateQueries } from './find-candidates/build-candidate-queries.ts'
import { buildExternalReferenceTargetQueries } from './find-candidates/build-external-reference-target-queries.ts'
import type * as FindCandidates from './find-candidates/find-candidates.ts'
import type * as FindExternalReferenceTargets from './find-candidates/find-external-reference-targets.ts'
import { groupPlacedResources } from './group-placed-resources.ts'
import { suggestPlan } from './suggest-plan.ts'

/**
 * The import plan of `copies`. Their records are asked about
 * (`buildCandidateQueries`) and `findCandidates` answers; their external
 * references are asked about (`buildExternalReferenceTargetQueries`) and
 * `findExternalReferenceTargets` answers. The two are independent and run at
 * once. Each answer is given to the record or the external reference that
 * asked it (`attributeCandidateAnswers`,
 * `attributeExternalReferenceTargetAnswers`), each record with its id if
 * saved as new, a random one (`randomResourceId`) when a server record sits
 * under its provisional id. The records are then suggested from what was found
 * ({@link suggestPlan}).
 *
 * @param copies - Every copy of every record of the import, in plan order
 * @param findCandidates - `FindCandidates.findCandidatesOnServer` to find the
 *   records' candidates on the FHIR server, or `FindCandidates.nothingFound`
 *   for an import with no server
 * @param findExternalReferenceTargets -
 *   `FindExternalReferenceTargets.findExternalReferenceTargetsOnServer` to find
 *   the external references' targets on the FHIR server, or
 *   `FindExternalReferenceTargets.nothingFound` for an import with no server
 * @returns The plan; fails with whatever either fails with, and dies when
 *   either gives more or fewer answers than it was asked queries
 */
const planImport = <E, R>(
  copies: readonly PlacedResource.Type[],
  findCandidates: FindCandidates.Type<E, R>,
  findExternalReferenceTargets: FindExternalReferenceTargets.Type<E, R>
): Effect.Effect<ImportPlan.Type, E, R> => {
  const { records, recordReferences } = groupPlacedResources(copies)
  const candidateQueries = buildCandidateQueries(records)
  const externalReferenceTargetQueries = buildExternalReferenceTargetQueries(
    recordReferences.external
  )
  return Effect.all(
    {
      recordsWithCandidates: findCandidates(candidateQueries).pipe(
        Effect.flatMap((answers) =>
          attributeCandidateAnswers(randomResourceId, candidateQueries, answers)
        )
      ),
      externalReferenceExactMatches: findExternalReferenceTargets(
        externalReferenceTargetQueries
      ).pipe(
        Effect.flatMap((answers) =>
          attributeExternalReferenceTargetAnswers(externalReferenceTargetQueries, answers)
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
