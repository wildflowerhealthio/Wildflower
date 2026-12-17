import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Effect, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { type ImportPlan, type RecordKey, RecordKeyed } from '../domain/index.ts'
import { FindCandidates, FindExternalReferenceTargets, planImport } from '../planning/index.ts'
import {
  derivedId,
  detached,
  sampleTyraWire,
  SOURCE,
  stored,
} from '../testing/import-plan.test-helpers.ts'
import {
  decodedOf,
  placedFileSetRecordsOf,
  runAgainst,
  sourceFileFormat,
} from '../testing/plan-import.test-helpers.ts'
import { plannedBatchOf } from '../testing/planned-batch.test-helpers.ts'
import * as ImportWrite from './resolve/import-write.ts'
import * as PlanResolution from './resolve/plan-resolution.ts'
import * as ReviewMachine from './review-machine.ts'

/**
 * Covers an existing record picked that sits under another record's derived
 * id, through `planImport` and the Review machine's `ExistingRecordPicked`:
 * the record saved as new under that id is given a minted one, so both are
 * written.
 */

/** Ada's Patient: another person, keyed by her own identifier. */
const adaWire = {
  resourceType: 'Patient',
  identifier: [{ system: SOURCE, value: 'ada' }],
  name: [{ family: 'Lovelace', given: ['Ada'] }],
  birthDate: '1815-12-10',
}

/** What is written for the record under `key` in `resolution`. */
const writtenFor = (
  resolution: PlanResolution.Type,
  key: RecordKey.Type
): Option.Option<FhirResourceWithId> =>
  Arr.findFirst(resolution, (resolved) => RecordKeyed.sameKey(resolved, key)).pipe(
    Option.flatMap(PlanResolution.writtenOf)
  )

/** The key of the record of `plan` saved as new under `id`. */
const keyUnder = (plan: ImportPlan.Type, id: string): RecordKey.Type =>
  RecordKeyed.keyOf(
    Option.getOrThrow(Arr.findFirst(plan.entries, (entry) => entry.idIfSavedAsNew === id))
  )

describe('an existing record picked under another record’s derived id', () => {
  it('should save the other record as new under a minted id, so both records are written', async () => {
    // Arrange — nothing on the server when Find runs, so both are saved as new
    const tyraDerivedId = derivedId('Patient', 'tyra')
    const fileSetRecords = await Effect.runPromise(
      placedFileSetRecordsOf(
        { sourceFileFormat },
        decodedOf([
          ['tyra', detached(sampleTyraWire)],
          ['ada', detached(adaWire)],
        ])
      )
    )
    const { result: plan } = await runAgainst(
      planImport(
        fileSetRecords,
        FindCandidates.findCandidatesOnServer,
        FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
      ),
      []
    )
    const tyra = keyUnder(plan, tyraDerivedId)
    const ada = keyUnder(plan, derivedId('Patient', 'ada'))
    // A server record that appeared under Tyra's derived id after Find
    const appeared = stored({
      resourceType: 'Patient',
      id: tyraDerivedId,
      name: [{ family: 'Lovelace', given: ['Ada'] }],
    })

    // Act
    const picked = ReviewMachine.apply({
      state: ReviewMachine.startReviewing(plannedBatchOf(plan)),
      event: ReviewMachine.Event.ExistingRecordPicked({
        key: ada,
        existing: appeared,
      }),
    })

    // Assert
    if (picked._tag !== 'Continues') throw new Error('The pick changes the plan')
    const { resolution, write } = picked.destination.review
    const tyraWritten = Option.getOrThrow(writtenFor(resolution, tyra))
    const adaWritten = Option.getOrThrow(writtenFor(resolution, ada))
    expect({
      adaWritten: literalReferenceOf(adaWritten),
      tyraMinted: tyraWritten.id !== tyraDerivedId,
      patientsWritten: ImportWrite.match(write, {
        Ready: ({ resources }) =>
          resources.filter(({ resourceType }) => resourceType === 'Patient'),
        Blocked: (): readonly FhirResourceWithId[] => [],
      }),
    }).toEqual({
      adaWritten: `Patient/${tyraDerivedId}`,
      tyraMinted: true,
      patientsWritten: [tyraWritten, adaWritten],
    })
  })
})
