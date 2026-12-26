/**
 * Building the import plan: an import's file-set records given candidates as the
 * caller names, and suggested from what the server holds.
 *
 * @packageDocumentation
 */
import { ProvisionalId } from '@wildflowerhealthio/importer-fundamentals'
import { Effect } from 'effect'

import type { ImportPlan, FileSetRecord } from '../../domain/index.ts'
import {
  assignCandidateAnswers,
  assignExternalReferenceTargetAnswers,
} from './find-on-server/assign-answers.ts'
import { buildCandidateQueries } from './find-on-server/build-candidate-queries.ts'
import { buildExternalReferenceTargetQueries } from './find-on-server/build-external-reference-target-queries.ts'
import type * as FindCandidates from './find-on-server/find-candidates.ts'
import type * as FindExternalReferenceTargets from './find-on-server/find-external-reference-targets.ts'
import { gradeMatchesOfImport } from './grade-matches.ts'
import { groupFileSetRecords } from './group-file-set-records.ts'
import { suggestPlan } from './suggest-plan.ts'

/**
 * The import plan of `fileSetRecords`. Their records are asked about
 * (`buildCandidateQueries`) and `findCandidates` answers; their external
 * references are asked about (`buildExternalReferenceTargetQueries`) and
 * `findExternalReferenceTargets` answers. The two are independent and run at
 * once. Each answer is assigned to the record or the external reference that
 * asked it (`assignCandidateAnswers`,
 * `assignExternalReferenceTargetAnswers`). Each record's matches are then
 * graded (`gradeMatchesOfImport`), each record with its id if saved as new,
 * a random one (`ProvisionalId.randomResourceId`) when a server record sits
 * under its provisional id, and the records are suggested from what was
 * found ({@link suggestPlan}).
 *
 * @param fileSetRecords - Every file-set record of the import, in plan order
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
  fileSetRecords: readonly FileSetRecord.Type[],
  findCandidates: FindCandidates.Type<E, R>,
  findExternalReferenceTargets: FindExternalReferenceTargets.Type<E, R>
): Effect.Effect<ImportPlan.Type, E, R> => {
  const { records, recordReferences } = groupFileSetRecords(fileSetRecords)
  const candidateQueries = buildCandidateQueries(records)
  const externalReferenceTargetQueries = buildExternalReferenceTargetQueries(
    recordReferences.external
  )
  return Effect.all(
    {
      recordsFound: findCandidates(candidateQueries).pipe(
        Effect.flatMap((answers) => assignCandidateAnswers(candidateQueries, answers))
      ),
      externalReferenceTargetsFound: findExternalReferenceTargets(
        externalReferenceTargetQueries
      ).pipe(
        Effect.flatMap((answers) =>
          assignExternalReferenceTargetAnswers(externalReferenceTargetQueries, answers)
        )
      ),
    },
    { concurrency: 'unbounded' }
  ).pipe(
    Effect.map(({ recordsFound, externalReferenceTargetsFound }) => {
      const { recordsWithCandidates, externalReferenceTargetMatches } = gradeMatchesOfImport(
        ProvisionalId.randomResourceId,
        {
          recordsFound,
          recordKeyIndex: recordReferences.recordKeyIndex,
          externalReferenceTargetsFound,
        }
      )
      return suggestPlan(recordsWithCandidates, externalReferenceTargetMatches, recordReferences)
    })
  )
}

export { planImport }
