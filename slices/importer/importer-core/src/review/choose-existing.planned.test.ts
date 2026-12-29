import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Effect, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  ImportPlan,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
} from '../domain/index.ts'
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
import { chooseExisting, chooseIncoming } from './choose-existing.ts'
import { otherRecordCollidingWith } from './colliding-record.ts'
import { keepChoices } from './keep-choices.ts'
import { possibleMergesOf, possibleMergesOfRecord } from './possible-merges.ts'
import * as ReviewMachine from './review-machine.ts'

/**
 * Covers an existing record picked that sits under another record's derived
 * id, through `planImport` and the Review machine's `ExistingRecordPicked`:
 * the pick is refused for any record but the one the server record is of.
 */

/** Ada's Patient: another person, keyed by her own identifier. */
const adaWire = {
  resourceType: 'Patient',
  identifier: [{ system: SOURCE, value: 'ada' }],
  name: [{ family: 'Lovelace', given: ['Ada'] }],
  birthDate: '1815-12-10',
}

/** The key of the record of `plan` saved as new under `id`. */
const keyUnder = (plan: ImportPlan.Type, id: string): RecordKey.Type =>
  RecordKeyed.keyOf(
    Option.getOrThrow(
      Arr.findFirst(plan.entries, (entry) => PlanEntry.idIfSavedAsNew(entry) === id)
    )
  )

describe('an existing record picked under another record’s derived id', () => {
  /**
   * Tyra and Ada planned against an empty server, so both are saved as new,
   * the keys of the two, and the plan of the same two against a server
   * holding `onServer`.
   */
  const planOfTyraAndAda = async (): Promise<{
    readonly plan: ImportPlan.Type
    readonly tyra: RecordKey.Type
    readonly ada: RecordKey.Type
    readonly planAgainst: (onServer: readonly FhirResourceWithId[]) => Promise<ImportPlan.Type>
  }> => {
    const fileSetRecords = await Effect.runPromise(
      placedFileSetRecordsOf(
        { sourceFileFormat },
        decodedOf([
          ['tyra', detached(sampleTyraWire)],
          ['ada', detached(adaWire)],
        ])
      )
    )
    const planAgainst = async (
      onServer: readonly FhirResourceWithId[]
    ): Promise<ImportPlan.Type> => {
      const { result } = await runAgainst(
        planImport(
          fileSetRecords,
          FindCandidates.findCandidatesOnServer,
          FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
        ),
        onServer
      )
      return result
    }
    const plan = await planAgainst([])
    return {
      planAgainst,
      plan,
      tyra: keyUnder(plan, tyraDerivedId),
      ada: keyUnder(plan, derivedId('Patient', 'ada')),
    }
  }
  const tyraDerivedId = derivedId('Patient', 'tyra')
  /** Tyra's own record, written under her derived id since Find ran. */
  const tyraSinceWritten = stored({ ...sampleTyraWire, id: tyraDerivedId })

  it('should refuse the pick for another record, the plan unchanged, and name the record whose id collides with it', async () => {
    // Arrange
    const { plan, tyra, ada } = await planOfTyraAndAda()

    // Act
    const collidingRecord = otherRecordCollidingWith(plan, ada, tyraSinceWritten)
    const picked = ReviewMachine.apply({
      state: ReviewMachine.startReviewing(plannedBatchOf(plan)),
      event: ReviewMachine.Event.ExistingRecordPicked({ key: ada, existing: tyraSinceWritten }),
    })

    // Assert
    expect({
      collidingRecord: Option.map(collidingRecord, RecordKeyed.keyOf),
      outcome: picked._tag,
    }).toEqual({
      collidingRecord: Option.some(tyra),
      outcome: 'Unchanged',
    })
  })

  it('should take the pick for the record that would be saved as new under its id, which merges into it', async () => {
    // Arrange
    const { plan, tyra } = await planOfTyraAndAda()

    // Act
    const collidingRecord = otherRecordCollidingWith(plan, tyra, tyraSinceWritten)
    const picked = ReviewMachine.apply({
      state: ReviewMachine.startReviewing(plannedBatchOf(plan)),
      event: ReviewMachine.Event.ExistingRecordPicked({ key: tyra, existing: tyraSinceWritten }),
    })

    // Assert
    if (picked._tag !== 'Continues') throw new Error('The pick changes the plan')
    expect({
      collidingRecord,
      tyraAddedUnder: Option.flatMap(
        ImportPlan.get(picked.destination.review.plan, tyra),
        (entry) => ImportPlan.idIfAdded(picked.destination.review.plan, entry)
      ),
    }).toEqual({ collidingRecord: Option.none(), tyraAddedUnder: Option.some(tyraDerivedId) })
  })

  it('should not keep a merge into a server record that, read again, sits under the id another record would be saved as new under', async () => {
    // Arrange — Tyra's own record matched, and Ada merged into it; then it is deleted from the server
    const { tyra, ada, planAgainst } = await planOfTyraAndAda()
    const from = await planAgainst([tyraSinceWritten])
    const adaMerged = Option.getOrThrow(chooseExisting(from, ada, tyraSinceWritten))
    const onto = await planAgainst([])

    // Act
    const { plan, keysOfChoicesNotKept } = keepChoices({ from: adaMerged, onto })

    // Assert — each is written under her own id
    expect({
      keysOfChoicesNotKept,
      addedUnder: [tyra, ada].map((key) =>
        Option.flatMap(ImportPlan.get(plan, key), (entry) => ImportPlan.idIfAdded(plan, entry))
      ),
    }).toEqual({
      keysOfChoicesNotKept: [ada],
      addedUnder: [Option.some(tyraDerivedId), Option.some(derivedId('Patient', 'ada'))],
    })
  })

  it('should not offer the server record to a record merged into the one whose id collides with it', async () => {
    // Arrange — Ada merged into Tyra, then Tyra into her own record on the server
    const { plan, tyra, ada } = await planOfTyraAndAda()
    const adaIntoTyra = Option.getOrThrow(chooseIncoming(plan, ada, tyra))
    const tyraOntoServer = Option.getOrThrow(chooseExisting(adaIntoTyra, tyra, tyraSinceWritten))

    // Act
    const offeredToAda = possibleMergesOfRecord(possibleMergesOf(tyraOntoServer), ada)
    const tyraAsNewAgain = ImportPlan.choose(tyraOntoServer, [tyra], RecordChoice.SaveAsNewRecord())

    // Assert
    expect({
      offeredToAda: offeredToAda.map(({ into }) => into.id),
      adaAddedUnder: Option.flatMap(ImportPlan.get(tyraAsNewAgain, ada), (entry) =>
        ImportPlan.idIfAdded(tyraAsNewAgain, entry)
      ),
    }).toEqual({ offeredToAda: [], adaAddedUnder: Option.some(tyraDerivedId) })
  })
})
