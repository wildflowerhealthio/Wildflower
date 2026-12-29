/**
 * Building the import plan: an import's file-set records given candidates as the
 * caller names, and suggested from what the server holds.
 *
 * @packageDocumentation
 */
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
import { gradeCandidatesOfImport } from './grade-candidates.ts'
import { groupFileSetRecords } from './group-file-set-records.ts'
import { suggestPlan } from './suggest-plan.ts'

/**
 * The import plan of `fileSetRecords`. Their records are asked about
 * (`buildCandidateQueries`) and `findCandidates` answers; their external
 * references are asked about (`buildExternalReferenceTargetQueries`) and
 * `findExternalReferenceTargets` answers. The two are independent and run at
 * once. Each answer is assigned to the record or the external reference that
 * asked it (`assignCandidateAnswers`,
 * `assignExternalReferenceTargetAnswers`). Each record's candidates are then
 * graded (`gradeCandidatesOfImport`), and the records are suggested from their
 * matches ({@link suggestPlan}).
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
      recordsWithCandidates: findCandidates(candidateQueries).pipe(
        Effect.flatMap((answers) => assignCandidateAnswers(candidateQueries, answers))
      ),
      externalReferenceTargetCandidates: findExternalReferenceTargets(
        externalReferenceTargetQueries
      ).pipe(
        Effect.flatMap((answers) =>
          assignExternalReferenceTargetAnswers(externalReferenceTargetQueries, answers)
        )
      ),
    },
    { concurrency: 'unbounded' }
  ).pipe(
    Effect.map(({ recordsWithCandidates, externalReferenceTargetCandidates }) => {
      const { recordsWithMatches, externalReferenceTargetMatches } = gradeCandidatesOfImport({
        recordsWithCandidates,
        recordKeyIndex: recordReferences.recordKeyIndex,
        externalReferenceTargetCandidates,
      })
      return suggestPlan(recordsWithMatches, externalReferenceTargetMatches, recordReferences)
    })
  )
}

export { planImport }
