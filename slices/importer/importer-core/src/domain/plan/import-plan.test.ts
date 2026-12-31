import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { ImportWrite, PlanResolution } from '../../review/index.ts'
import {
  entryIn,
  fromClinic,
  fromLab,
  fromPharmacy,
  labResult,
  pharmacyIntoLab,
  storedTyra as storedLabTyra,
  withCombination,
} from '../../testing/combined-records.test-helpers.ts'
import {
  afterSteps,
  detached,
  drBrown,
  earlierIntoSharedTyra,
  fileSetRecordOf,
  fuzzyMatches,
  keyByBatchScopedKey,
  laterIntoSharedTyra,
  prescription,
  reviewerStepArbitrary,
  samplePlan,
  sharedTyra,
  serverHolding,
  sharedTyraServer,
  stored,
  tyraA,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { planOf, resolutionOf } from '../../testing/resolve-plan.test-helpers.ts'
import type * as FileSetRecord from '../records/file-set-record.ts'
import * as OnePerRecord from '../records/one-per-record.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import * as ImportPlan from './import-plan.ts'
import * as PlanEntry from './plan-entry.ts'
import * as RecordChoice from './record-choice.ts'
import * as RecordReviewed from './record-reviewed.ts'

/**
 * Covers the plan's own transitions: reading a record by its key, the
 * reviewer's choice, a reset back to the suggestion, and an edit; and the
 * id a record is added under.
 */

const prescriptionKey = RecordKeyed.keyOf(prescription)
const drBrownKey = RecordKeyed.keyOf(drBrown)

/** The entry of the record under `key`, which the test's plan holds. */
const entryUnder = (plan: ImportPlan.Type, key: RecordKey.Type): PlanEntry.Type =>
  Option.getOrThrow(ImportPlan.get(plan, key))

/** The label of each record of `plan` once resolved, in plan order. */
const labelsOf = (plan: ImportPlan.Type): readonly string[] =>
  OnePerRecord.inOrder(resolutionOf(plan)).map(PlanResolution.labelOf)

describe('ImportPlan.get', () => {
  it('should read an entry by its record’s key, and nothing for a key the plan does not hold', () => {
    // Arrange
    const plan = samplePlan()

    // Act
    const found = ImportPlan.get(plan, RecordKeyed.keyOf(tyraA))
    const missing = ImportPlan.get(plan, keyByBatchScopedKey('nowhere'))

    // Assert
    expect({
      found: Option.map(found, ({ record }) => record.batchScopedKeys),
      missing: Option.isNone(missing),
    }).toEqual({ found: Option.some(['a.har/tyra', 'b.pdf/tyra']), missing: true })
  })
})

describe('ImportPlan.idIfAdded', () => {
  it('should give the existing record’s id for a merge, the id if saved as new for a record saved as new, and none for one not added', () => {
    // Arrange — Tyra merges, the prescription is saved as new, Dr. Brown merges, and Tyra again, not added
    const plan = samplePlan()
    const { entries } = plan
    const [tyra, prescriptionEntry] = entries
    if (tyra === undefined || prescriptionEntry === undefined)
      throw new Error('The sample plan has three records')
    const notAdded = PlanEntry.withChoice(tyra, RecordChoice.DontAdd())

    // Act
    const ids = [...entries, notAdded].map((entry) => ImportPlan.idIfAdded(plan, entry))

    // Assert
    expect(ids).toEqual([
      Option.some('p-1'),
      Option.some(PlanEntry.idIfSavedAsNew(prescriptionEntry)),
      Option.some('pr-1'),
      Option.none(),
    ])
  })
})

describe('ImportPlan.terminalEntryOf, terminalChoiceOf, isUndecided and idIfAdded', () => {
  it('should read a record combined into another through the terminal one, and every other record through itself', () => {
    // Arrange — the pharmacy's Tyra combined into the lab's, the lab's saved as new, then not added
    const plan = pharmacyIntoLab()
    const notAdded = ImportPlan.choose(plan, [RecordKeyed.keyOf(fromLab)], RecordChoice.DontAdd())

    // Act
    const read = [plan, notAdded].map((asChosen) =>
      [fromLab, fromPharmacy, labResult].map((fileSetRecord) => {
        const entry = entryIn(asChosen, fileSetRecord)
        return {
          terminal: Option.map(ImportPlan.terminalEntryOf(asChosen, entry), RecordKeyed.keyOf),
          choice: ImportPlan.terminalChoiceOf(asChosen, entry),
          isUndecided: ImportPlan.isUndecided(asChosen, entry),
          id: ImportPlan.idIfAdded(asChosen, entry),
        }
      })
    )

    // Assert
    const labId = PlanEntry.idIfSavedAsNew(entryIn(plan, fromLab))
    const labResultId = PlanEntry.idIfSavedAsNew(entryIn(plan, labResult))
    const asRead = (
      fileSetRecord: FileSetRecord.Type,
      choice: RecordChoice.Type,
      id: Option.Option<string>
    ): unknown => ({
      terminal: Option.some(RecordKeyed.keyOf(fileSetRecord)),
      choice: Option.some(choice),
      isUndecided: false,
      id,
    })
    const savedAsNew = RecordChoice.SaveAsNewRecord()
    expect(read).toEqual([
      [
        asRead(fromLab, savedAsNew, Option.some(labId)),
        asRead(fromLab, savedAsNew, Option.some(labId)),
        asRead(labResult, savedAsNew, Option.some(labResultId)),
      ],
      [
        asRead(fromLab, RecordChoice.DontAdd(), Option.none()),
        asRead(fromLab, RecordChoice.DontAdd(), Option.none()),
        asRead(labResult, savedAsNew, Option.some(labResultId)),
      ],
    ])
  })

  it.each([
    {
      chain: 'comes back on itself',
      choices: [
        [fromPharmacy, RecordKeyed.keyOf(fromLab)],
        [fromLab, RecordKeyed.keyOf(fromPharmacy)],
      ] as const,
    },
    {
      chain: 'names a record the plan holds no entry for',
      choices: [[fromPharmacy, keyByBatchScopedKey('nowhere')]] as const,
    },
  ])(
    'should give none when the chain $chain, which leaves the record undecided and blocks the write',
    ({ choices }) => {
      // Arrange — combinations made by choice alone, which the page never offers
      const plan = choices.reduce(
        (chosen, [fileSetRecord, nextConstituent]) =>
          ImportPlan.choose(
            chosen,
            [RecordKeyed.keyOf(fileSetRecord)],
            RecordChoice.CombineIntoIncomingRecord({ nextConstituent })
          ),
        planOf([fromLab, fromPharmacy])
      )
      const pharmacy = entryIn(plan, fromPharmacy)

      // Act
      const terminal = ImportPlan.terminalEntryOf(plan, pharmacy)

      // Assert
      expect({
        terminal,
        choice: ImportPlan.terminalChoiceOf(plan, pharmacy),
        isUndecided: ImportPlan.isUndecided(plan, pharmacy),
        id: ImportPlan.idIfAdded(plan, pharmacy),
        label: labelsOf(plan)[1],
        isWriteBlocked: ImportWrite.match(ImportWrite.of(resolutionOf(plan)), {
          Ready: () => false,
          Blocked: ({ undecided }) => undecided.some((key) => RecordKeyed.sameKey(pharmacy, key)),
        }),
      }).toEqual({
        terminal: Option.none(),
        choice: Option.none(),
        isUndecided: true,
        id: Option.none(),
        label: 'Open',
        isWriteBlocked: true,
      })
    }
  )
})

describe('ImportPlan.keysToDecide', () => {
  /** The plan of `fileSetRecords`, each of `undecided` asked of the reviewer: the server holds a Patient each may be. */
  const planAsking = (
    fileSetRecords: readonly FileSetRecord.Type[],
    undecided: readonly FileSetRecord.Type[]
  ): ImportPlan.Type =>
    planOf(
      fileSetRecords,
      serverHolding(
        undecided.map(
          (fileSetRecord) =>
            [RecordKeyed.keyOf(fileSetRecord), fuzzyMatches([storedLabTyra, 'possible'])] as const
        )
      )
    )

  /** Tyra from a hospital, keyed by `hospital-tyra`. */
  const fromHospital = fileSetRecordOf(detached(tyraWire('hospital-tyra')), 'tyra', 'hospital.dcm')

  it('should give one key, that of the terminal record, for an undecided record with two other constituents', () => {
    // Arrange — the pharmacy's and the clinic's Tyra combined into the lab's, which is asked of the reviewer
    const plan = withCombination(
      withCombination(
        planAsking([fromLab, fromPharmacy, fromClinic], [fromLab]),
        fromPharmacy,
        fromLab
      ),
      fromClinic,
      fromLab
    )

    // Act
    const keys = ImportPlan.keysToDecide(plan)

    // Assert
    expect(keys).toEqual([RecordKeyed.keyOf(fromLab)])
  })

  it('should give each undecided record once, in plan order, at the place of the first record it leaves undecided', () => {
    // Arrange — the pharmacy's Tyra, first in the plan, combined into the lab's, last; the lab's and the clinic's asked of the reviewer
    const plan = withCombination(
      planAsking([fromPharmacy, fromClinic, fromLab], [fromLab, fromClinic]),
      fromPharmacy,
      fromLab
    )

    // Act
    const keys = ImportPlan.keysToDecide(plan)

    // Assert
    expect(keys).toEqual([RecordKeyed.keyOf(fromLab), RecordKeyed.keyOf(fromClinic)])
  })

  it('should give a record on a chain that comes back on itself its own key', () => {
    // Arrange — combinations made by choice alone, which the page never offers
    const plan = ImportPlan.choose(
      ImportPlan.choose(
        planOf([fromLab, fromPharmacy]),
        [RecordKeyed.keyOf(fromPharmacy)],
        RecordChoice.CombineIntoIncomingRecord({ nextConstituent: RecordKeyed.keyOf(fromLab) })
      ),
      [RecordKeyed.keyOf(fromLab)],
      RecordChoice.CombineIntoIncomingRecord({ nextConstituent: RecordKeyed.keyOf(fromPharmacy) })
    )

    // Act
    const keys = ImportPlan.keysToDecide(plan)

    // Assert
    expect(keys).toEqual([RecordKeyed.keyOf(fromLab), RecordKeyed.keyOf(fromPharmacy)])
  })

  it('should give one key for the records one question asks about, the first of them still undecided, beside each other record asked about', () => {
    // Arrange — the pharmacy's Tyra kept out, and the server holding a Patient the clinic's may be
    const asked = planAsking([fromPharmacy, fromClinic, fromLab, fromHospital], [fromClinic])
    const plan = ImportPlan.choose(asked, [RecordKeyed.keyOf(fromPharmacy)], RecordChoice.DontAdd())

    // Act
    const keys = [asked, plan].map(ImportPlan.keysToDecide)

    // Assert
    expect(keys).toEqual([
      [fromPharmacy, fromClinic].map(RecordKeyed.keyOf),
      [fromClinic, fromLab].map(RecordKeyed.keyOf),
    ])
  })

  it('should give none when every record is decided, combined ones included', () => {
    // Arrange
    const plan = pharmacyIntoLab()

    // Act
    const keys = ImportPlan.keysToDecide(plan)

    // Assert
    expect(keys).toEqual([])
  })
})

describe('ImportPlan.choose, reset and setEdit', () => {
  it('should set the reviewer’s choice on the records under the keys given, and no other', () => {
    // Arrange
    const plan = samplePlan()

    // Act
    const chosen = ImportPlan.choose(plan, [prescriptionKey], RecordChoice.DontAdd())

    // Assert
    expect(
      chosen.entries.map(({ chosen: choice }) => Option.map(choice, ({ _tag }) => _tag))
    ).toEqual([Option.none(), Option.some('DontAdd'), Option.none()])
  })

  it('should clear the reviewer’s choice on reset', () => {
    // Arrange
    const chosen = ImportPlan.choose(samplePlan(), [prescriptionKey], RecordChoice.DontAdd())

    // Act
    const reset = ImportPlan.reset(chosen, [prescriptionKey])

    // Assert
    expect(Option.isNone(entryUnder(reset, prescriptionKey).chosen)).toBe(true)
  })

  it('should set and clear the edit of one entry', () => {
    // Arrange
    const plan = samplePlan()

    // Act
    const edited = ImportPlan.setEdit(plan, drBrownKey, Option.some(drBrown.resource))
    const cleared = ImportPlan.setEdit(edited, drBrownKey, Option.none())

    // Assert
    expect({
      edited: Option.isSome(entryUnder(edited, drBrownKey).edit),
      cleared: Option.isNone(entryUnder(cleared, drBrownKey).edit),
    }).toEqual({ edited: true, cleared: true })
  })
})

describe('ImportPlan.choose and reset, an edit', () => {
  it('should remove the edit of a record when they move where its edit starts', () => {
    // Arrange
    const edited = ImportPlan.setEdit(samplePlan(), drBrownKey, Option.some(drBrown.resource))

    // Act
    const chosen = ImportPlan.choose(edited, [drBrownKey, prescriptionKey], RecordChoice.DontAdd())
    const reset = ImportPlan.reset(
      ImportPlan.setEdit(chosen, drBrownKey, Option.some(drBrown.resource)),
      [drBrownKey]
    )

    // Assert
    expect([chosen, reset].map((plan) => entryUnder(plan, drBrownKey).edit)).toEqual([
      Option.none(),
      Option.none(),
    ])
  })
})

const earlierKey = RecordKeyed.keyOf(earlierIntoSharedTyra)
const laterKey = RecordKeyed.keyOf(laterIntoSharedTyra)

/** The plan of the earlier then the later record into `sharedTyra`, the earlier given `earlierChoice`, then the later edited. */
const laterEditedAfter = (earlierChoice: RecordChoice.Type): ImportPlan.Type =>
  ImportPlan.setEdit(
    ImportPlan.choose(
      planOf([earlierIntoSharedTyra, laterIntoSharedTyra], sharedTyraServer()),
      [earlierKey],
      earlierChoice
    ),
    laterKey,
    Option.some(stored({ ...tyraWire('tyra', { gender: 'other' }), id: 'p-1' }))
  )

/** The edits `change` removes from `before`, and the later record's edit after it. */
const laterEditAfter = (
  before: ImportPlan.Type,
  change: (plan: ImportPlan.Type) => ImportPlan.Type
): { readonly removed: readonly RecordKey.Type[]; readonly laterEdited: boolean } => {
  const after = change(before)
  return {
    removed: ImportPlan.keysWithEditRemoved({ before, after }),
    laterEdited: RecordReviewed.isEdited(entryUnder(after, laterKey)),
  }
}

describe('ImportPlan.choose and reset, an edit of a later record into the same existing record', () => {
  it('should remove the later record’s edit when the earlier record’s contribution changes, both ways', () => {
    // Arrange — the earlier record merges taking no field, or is not added
    const merged = laterEditedAfter(RecordChoice.mergeTakingNoField(sharedTyra))
    const notAdded = laterEditedAfter(RecordChoice.DontAdd())

    // Act
    const changes = [
      laterEditAfter(merged, (plan) =>
        ImportPlan.choose(plan, [earlierKey], RecordChoice.DontAdd())
      ),
      laterEditAfter(merged, (plan) =>
        ImportPlan.choose(
          plan,
          [earlierKey],
          RecordChoice.MergeIntoExistingRecord({
            existing: sharedTyra,
            fieldsTaken: HashSet.make('telecom'),
          })
        )
      ),
      laterEditAfter(notAdded, (plan) => ImportPlan.reset(plan, [earlierKey])),
    ]

    // Assert
    expect(changes).toEqual([
      { removed: [laterKey], laterEdited: false },
      { removed: [laterKey], laterEdited: false },
      { removed: [laterKey], laterEdited: false },
    ])
  })

  it('should keep the later record’s edit when the earlier record’s choice changes but not its contribution, or the later record’s own choice changes', () => {
    // Arrange — the earlier record not added
    const notAdded = laterEditedAfter(RecordChoice.DontAdd())

    // Act
    const changes = [
      laterEditAfter(notAdded, (plan) =>
        ImportPlan.choose(plan, [earlierKey], RecordChoice.SaveAsNewRecord())
      ),
      laterEditAfter(notAdded, (plan) =>
        ImportPlan.choose(plan, [laterKey], RecordChoice.mergeTakingNoField(sharedTyra))
      ),
    ]

    // Assert
    expect(changes).toEqual([
      { removed: [], laterEdited: true },
      { removed: [], laterEdited: true },
    ])
  })

  it('should keep an earlier record’s edit when a later record’s contribution changes, and a later record’s edit when an edited earlier record takes other fields', () => {
    // Arrange — both records merge into shared Tyra taking no field, both edited
    const bothEdited = ImportPlan.setEdit(
      laterEditedAfter(RecordChoice.mergeTakingNoField(sharedTyra)),
      earlierKey,
      Option.some(stored({ ...tyraWire('tyra', { gender: 'male' }), id: 'p-1' }))
    )

    // Act — the earlier record's edit stands under any merge into shared Tyra, and takes no field while it stands
    const changes = [
      ImportPlan.choose(bothEdited, [laterKey], RecordChoice.DontAdd()),
      ImportPlan.choose(
        bothEdited,
        [earlierKey],
        RecordChoice.MergeIntoExistingRecord({
          existing: sharedTyra,
          fieldsTaken: HashSet.make('telecom'),
        })
      ),
    ]

    // Assert
    expect(
      changes.map((after) => ImportPlan.keysWithEditRemoved({ before: bothEdited, after }))
    ).toEqual([[laterKey], []])
  })

  it('should take merge order, not plan order: an implied record merges after a decoded one it comes before', () => {
    // Arrange — the implied record first in plan order, edited
    const impliedTyra = fileSetRecordOf(laterIntoSharedTyra.resource, 'tyra', 'b.pdf', {
      isImplied: true,
    })
    const before = ImportPlan.setEdit(
      planOf([impliedTyra, earlierIntoSharedTyra], sharedTyraServer()),
      laterKey,
      Option.some(stored({ ...tyraWire('tyra', { gender: 'other' }), id: 'p-1' }))
    )

    // Act
    const after = ImportPlan.choose(before, [earlierKey], RecordChoice.DontAdd())

    // Assert
    expect(ImportPlan.keysWithEditRemoved({ before, after })).toEqual([laterKey])
  })
})

describe('ImportPlan.keysWithEditRemoved', () => {
  it('should give the key of each record whose edit a change removes, and none of one whose edit it keeps', () => {
    // Arrange — Dr. Brown and the prescription edited; Don't add moves where Dr. Brown's edit starts, not the prescription's
    const before = ImportPlan.setEdit(
      ImportPlan.setEdit(samplePlan(), drBrownKey, Option.some(drBrown.resource)),
      prescriptionKey,
      Option.some(prescription.resource)
    )
    const after = ImportPlan.choose(before, [drBrownKey, prescriptionKey], RecordChoice.DontAdd())

    // Act
    const removed = ImportPlan.keysWithEditRemoved({ before, after })

    // Assert
    expect(removed).toEqual([drBrownKey])
  })
})

describe('ImportPlan properties', () => {
  it('should restore every suggestion when each entry is reset after the reviewer’s choices', () => {
    fc.assert(
      fc.property(fc.array(reviewerStepArbitrary), (steps) => {
        // Arrange
        const suggested = samplePlan()
        const reviewed = afterSteps(suggested, steps)

        // Act
        const reset = ImportPlan.reset(reviewed, reviewed.entries.map(RecordKeyed.keyOf))

        // Assert
        expect(
          reset.entries.every(
            (entry, index) =>
              Option.isNone(entry.chosen) &&
              !RecordReviewed.isChanged(entry) &&
              Option.exists(Arr.get(suggested.entries, index), (suggestedEntry) =>
                RecordKeyed.sameKey(entry, suggestedEntry)
              )
          )
        ).toBe(true)
        expect(labelsOf(reset)).toEqual(labelsOf(suggested))
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('ImportPlan, its memos', () => {
  it('should share its differences and contributions memos with every copy its transitions make', () => {
    // Arrange
    const plan = samplePlan()
    const tyraKey = RecordKeyed.keyOf(tyraA)

    // Act
    const plans = [
      ImportPlan.choose(plan, [tyraKey], RecordChoice.DontAdd()),
      ImportPlan.reset(plan, [tyraKey]),
      ImportPlan.setEdit(plan, tyraKey, Option.none()),
      ImportPlan.withEntries(plan, plan.entries),
    ]

    // Assert
    expect(
      plans.map(({ differencesMemo, contributionsMemo }) => ({
        differencesMemo: differencesMemo === plan.differencesMemo,
        contributionsMemo: contributionsMemo === plan.contributionsMemo,
      }))
    ).toEqual(Arr.replicate({ differencesMemo: true, contributionsMemo: true }, plans.length))
  })
})
