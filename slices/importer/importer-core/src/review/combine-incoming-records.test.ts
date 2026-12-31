// oxlint-disable import/max-dependencies -- the properties read a whole import: its plan, its choices, its write and what an edit keeps
import { isDeepStrictEqual } from 'node:util'

import { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResource,
  type FhirResourceWithId,
  literalReferenceOf,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { MetaSource } from '@wildflowerhealthio/importer-fundamentals'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, Either, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  type FileSetRecord,
  ImportPlan,
  IncomingResource,
  OnePerRecord,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
} from '../domain/index.ts'
import {
  entryIn,
  fromClinic,
  fromLab,
  fromPharmacy,
  labelsOf,
  labResult,
  patientsWrittenBy,
  pharmacyIntoLab,
  pharmacyResult,
  PHONE,
  resultOf,
  storedTyra,
  withCombination,
  writtenBy,
} from '../testing/combined-records.test-helpers.ts'
import {
  detached,
  exactMatches,
  fileSetRecordOf,
  fuzzyMatches,
  observationWire,
  OTHER_SOURCE,
  serverHolding,
  SOURCE,
  stored,
  tyraWire,
} from '../testing/import-plan.test-helpers.ts'
import { planOf, planWith, resolutionOf, resolvedOf } from '../testing/resolve-plan.test-helpers.ts'
import {
  combineCandidatesOfType,
  recordsToCombineOf,
  combineIncomingRecords,
  CombineRefusal,
} from './combine-incoming-records.ts'
import {
  afterPlanStep,
  type GeneratedImport,
  generatedImportArbitrary,
  generatedPlanOf,
  combineHeavyPlanStepArbitrary,
  type PlanStep,
  planStepArbitrary,
} from './resolve/generated-import.test-helpers.ts'
import * as ImportWrite from './resolve/import-write.ts'
import * as PlanResolution from './resolve/plan-resolution.ts'
import { synthesizedCombinationOf } from './synthesize-combined-resource.ts'

/**
 * Covers one incoming record combined into another, from the choice to the
 * write: which records it can be combined with, the one choice and at most one
 * edit a combination makes, what is written and where references land for each
 * choice of the terminal record, and what holds of the write
 * whatever the reviewer's steps.
 */

const keyOf = RecordKeyed.keyOf

/** Each Observation `plan` writes, by the reference its subject holds. */
const subjectsWrittenBy = (plan: ImportPlan.Type): readonly unknown[] =>
  writtenBy(plan).flatMap((resource) =>
    resource.resourceType === 'Observation' ? [resource.subject] : []
  )

/** The reference the subject of `fileSetRecord`'s record holds once `plan` is resolved. */
const subjectResolvedIn = (plan: ImportPlan.Type, fileSetRecord: FileSetRecord.Type): unknown =>
  resolvedOf(resolutionOf(plan), fileSetRecord).resolvedReferences.find(
    ({ path }) => path === 'subject'
  )?.reference

/** The keys of the records that block `plan`'s write; none when it is ready. */
const blockedBy = (plan: ImportPlan.Type): readonly RecordKey.Type[] =>
  ImportWrite.match(ImportWrite.of(resolutionOf(plan)), {
    Ready: () => [],
    Blocked: ({ undecided }) => undecided,
  })

/** The outcome of `fileSetRecord`'s record in `plan` once resolved. */
const outcomeIn = (plan: ImportPlan.Type, fileSetRecord: FileSetRecord.Type): unknown =>
  resolvedOf(resolutionOf(plan), fileSetRecord).outcome

describe('combineIncomingRecords, the terminal record saved as new', () => {
  it('should write one Patient, under the id of the terminal record, with the identifiers of both and the content of that one alone', () => {
    // Arrange
    const plan = pharmacyIntoLab()
    const { id } = fromLab.provisionalId

    // Act
    const patients = patientsWrittenBy(plan)

    // Assert
    expect(patients).toEqual([
      stored({
        ...tyraWire('lab-tyra', { gender: 'female' }),
        id,
        identifier: [
          { system: SOURCE, value: 'lab-tyra' },
          { system: OTHER_SOURCE, value: 'rx-tyra' },
        ],
      }),
    ])
  })

  it('should land every reference to either record on the one written', () => {
    // Arrange
    const plan = pharmacyIntoLab()

    // Act
    const subjects = subjectsWrittenBy(plan)

    // Assert
    const onLab = { reference: `Patient/${fromLab.provisionalId.id}`, type: 'Patient' }
    expect(subjects).toMatchObject([onLab, onLab])
  })

  it('should count the record combined in as combined into a new record, under that record’s id, and the terminal one as created', () => {
    // Arrange
    const plan = pharmacyIntoLab()

    // Act
    const outcome = outcomeIn(plan, fromPharmacy)

    // Assert
    expect({ labels: labelsOf(plan, [fromLab, fromPharmacy]), outcome }).toEqual({
      labels: ['Create', 'CombinedIntoNewRecord'],
      outcome: { _tag: 'CombinedIntoNewRecord', id: fromLab.provisionalId.id },
    })
  })
})

describe('combineIncomingRecords, a terminal record with no choice', () => {
  it('should save it as new when it waited only on whether it is one person with others of the import', () => {
    // Arrange
    const asked = planOf([fromLab, fromPharmacy, fromClinic])

    // Act
    const plan = withCombination(asked, fromPharmacy, fromLab)

    // Assert — the clinic's is still asked about
    expect({
      before: labelsOf(asked, [fromLab, fromPharmacy, fromClinic]),
      after: labelsOf(plan, [fromLab, fromPharmacy, fromClinic]),
      chosen: entryIn(plan, fromLab).chosen,
    }).toEqual({
      before: ['Open', 'Open', 'Open'],
      after: ['Create', 'CombinedIntoNewRecord', 'Open'],
      chosen: Option.some(RecordChoice.SaveAsNewRecord()),
    })
  })

  it('should leave it undecided when the server holds a record it may be', () => {
    // Arrange
    const asked = planOf(
      [fromLab, fromPharmacy],
      serverHolding([[keyOf(fromLab), fuzzyMatches([storedTyra, 'probable'])]])
    )

    // Act
    const plan = withCombination(asked, fromPharmacy, fromLab)

    // Assert
    expect(labelsOf(plan, [fromLab, fromPharmacy])).toEqual(['Open', 'CombinedIntoUndecidedRecord'])
  })

  it('should keep the choice the reviewer made for it', () => {
    // Arrange
    const notAdded = planWith([fromLab, fromPharmacy], [[fromLab, RecordChoice.DontAdd()]])

    // Act
    const plan = withCombination(notAdded, fromPharmacy, fromLab)

    // Assert
    expect(entryIn(plan, fromLab).chosen).toEqual(Option.some(RecordChoice.DontAdd()))
  })
})

describe('combineIncomingRecords, the record combined in goes wherever the terminal one goes', () => {
  it('should go into the server record the terminal one merges into, adding its identifier and taking no field', () => {
    // Arrange — the lab's Tyra merged into her stored record, taking her gender
    const plan = ImportPlan.choose(
      pharmacyIntoLab(),
      [keyOf(fromLab)],
      RecordChoice.mergeTakingNoField(storedTyra)
    )

    // Act
    const patients = patientsWrittenBy(plan)

    // Assert
    expect({ labels: labelsOf(plan, [fromLab, fromPharmacy]), patients }).toEqual({
      labels: ['Update', 'Update'],
      patients: [
        stored({
          ...tyraWire('stored-tyra'),
          id: 'p-1',
          identifier: [
            { system: SOURCE, value: 'stored-tyra' },
            { system: SOURCE, value: 'lab-tyra' },
            { system: OTHER_SOURCE, value: 'rx-tyra' },
          ],
        }),
      ],
    })
  })

  it('should link to the server record the terminal one merges into when that record already carries its identifier', () => {
    // Arrange — the stored Tyra carries both files’ identifiers
    const storedWithBoth = stored({
      ...tyraWire('lab-tyra'),
      id: 'p-1',
      identifier: [
        { system: SOURCE, value: 'lab-tyra' },
        { system: OTHER_SOURCE, value: 'rx-tyra' },
      ],
    })
    const plan = ImportPlan.choose(
      pharmacyIntoLab(),
      [keyOf(fromLab)],
      RecordChoice.mergeTakingNoField(storedWithBoth)
    )

    // Act
    const labels = labelsOf(plan, [fromLab, fromPharmacy])

    // Assert
    expect({ labels, patients: patientsWrittenBy(plan) }).toEqual({
      labels: ['LinkToExisting', 'LinkToExisting'],
      patients: [],
    })
  })

  it('should keep the edit of a later record into that server record, and write it with the identifier it adds', () => {
    // Arrange — the lab's Tyra and the clinic's merged into her stored record, the clinic's edited over that merge
    const mergedIntoStored = ImportPlan.choose(
      planOf([fromLab, fromPharmacy, fromClinic]),
      [keyOf(fromLab), keyOf(fromClinic)],
      RecordChoice.mergeTakingNoField(storedTyra)
    )
    const clinicEdit = detached({
      ...tyraWire('stored-tyra', { maritalStatus: { text: 'Single' } }),
      identifier: [
        { system: SOURCE, value: 'stored-tyra' },
        { system: SOURCE, value: 'lab-tyra' },
        { system: SOURCE, value: 'clinic-tyra' },
      ],
    })
    const edited = ImportPlan.setEdit(mergedIntoStored, keyOf(fromClinic), Option.some(clinicEdit))

    // Act — the pharmacy's Tyra combined into the lab's, so into the stored record ahead of the clinic's
    const plan = withCombination(edited, fromPharmacy, fromLab)

    // Assert
    expect({
      edit: RecordReviewed.editIfAny(entryIn(plan, fromClinic)),
      patients: patientsWrittenBy(plan),
    }).toEqual({
      edit: Option.some(clinicEdit),
      patients: [
        stored({
          ...tyraWire('stored-tyra', { maritalStatus: { text: 'Single' } }),
          id: 'p-1',
          identifier: [
            { system: SOURCE, value: 'stored-tyra' },
            { system: SOURCE, value: 'lab-tyra' },
            { system: OTHER_SOURCE, value: 'rx-tyra' },
            { system: SOURCE, value: 'clinic-tyra' },
          ],
        }),
      ],
    })
  })

  it('should not be added when the terminal one is not, a reference to it landing on its own stub', () => {
    // Arrange
    const plan = ImportPlan.choose(pharmacyIntoLab(), [keyOf(fromLab)], RecordChoice.DontAdd())
    const pharmacyAloneNotAdded = ImportPlan.choose(
      planOf([fromLab, fromPharmacy, labResult, pharmacyResult]),
      [keyOf(fromLab), keyOf(fromPharmacy)],
      RecordChoice.DontAdd()
    )

    // Act
    const subjects = [labResult, pharmacyResult].map((result) => subjectResolvedIn(plan, result))

    // Assert
    expect({ labels: labelsOf(plan, [fromLab, fromPharmacy]), subjects }).toEqual({
      labels: ['DontAdd', 'DontAdd'],
      subjects: [labResult, pharmacyResult].map((result) =>
        subjectResolvedIn(pharmacyAloneNotAdded, result)
      ),
    })
  })

  it('should be undecided while the terminal one is, blocking the write on both', () => {
    // Arrange — the server holds a Patient the lab's Tyra may be, so she is asked of the reviewer
    const suggested = planOf(
      [fromLab, fromPharmacy],
      serverHolding([[keyOf(fromLab), fuzzyMatches([storedTyra, 'possible'])]])
    )

    // Act
    const plan = withCombination(suggested, fromPharmacy, fromLab)

    // Assert
    expect({
      isUndecided: [fromLab, fromPharmacy].map((fileSetRecord) =>
        ImportPlan.isUndecided(plan, entryIn(plan, fileSetRecord))
      ),
      labels: labelsOf(plan, [fromLab, fromPharmacy]),
      blockedBy: blockedBy(plan),
    }).toEqual({
      isUndecided: [true, true],
      labels: ['Open', 'CombinedIntoUndecidedRecord'],
      blockedBy: [keyOf(fromLab), keyOf(fromPharmacy)],
    })
  })
})

describe('combineIncomingRecords, a chain of combinations', () => {
  /** The pharmacy's Tyra combined into the lab's, then the lab's into the clinic's. */
  const pharmacyIntoLabIntoClinic = (): ImportPlan.Type =>
    withCombination(
      withCombination(planOf([fromLab, fromPharmacy, fromClinic]), fromPharmacy, fromLab),
      fromLab,
      fromClinic
    )

  it('should follow a chain to its end: one Patient under the clinic’s id, with all three identifiers', () => {
    // Arrange
    const plan = pharmacyIntoLabIntoClinic()

    // Act
    const terminal = [fromPharmacy, fromLab, fromClinic].map((fileSetRecord) =>
      Option.map(ImportPlan.terminalEntryOf(plan, entryIn(plan, fileSetRecord)), keyOf)
    )

    // Assert
    expect({
      terminal,
      labels: labelsOf(plan, [fromLab, fromPharmacy, fromClinic]),
      identifiers: patientsWrittenBy(plan).map(({ id, identifier }) => ({
        id,
        values: identifier?.map(({ value }) => value),
      })),
    }).toEqual({
      terminal: [fromClinic, fromClinic, fromClinic].map((record) => Option.some(keyOf(record))),
      labels: ['CombinedIntoNewRecord', 'CombinedIntoNewRecord', 'Create'],
      identifiers: [
        { id: fromClinic.provisionalId.id, values: ['clinic-tyra', 'lab-tyra', 'rx-tyra'] },
      ],
    })
  })

  it('should give a record back to the one it was combined into once that one’s combination is undone', () => {
    // Arrange
    const plan = pharmacyIntoLabIntoClinic()

    // Act
    const undone = ImportPlan.choose(plan, [keyOf(fromLab)], RecordChoice.SaveAsNewRecord())

    // Assert
    expect({
      terminal: Option.map(
        ImportPlan.terminalEntryOf(undone, entryIn(undone, fromPharmacy)),
        keyOf
      ),
      labels: labelsOf(undone, [fromLab, fromPharmacy, fromClinic]),
    }).toEqual({
      terminal: Option.some(keyOf(fromLab)),
      labels: ['Create', 'CombinedIntoNewRecord', 'Create'],
    })
  })
})

describe('combineIncomingRecords, the choice and the edit it makes', () => {
  it('should refuse a record that is itself combined into another as the terminal one, naming it, so the plan stays as it is', () => {
    // Arrange — the pharmacy's Tyra combined into the lab's
    const plan = withCombination(planOf([fromLab, fromPharmacy, fromClinic]), fromPharmacy, fromLab)

    // Act
    const combinedPlan = combineIncomingRecords(plan, {
      otherConstituents: [keyOf(fromClinic)],
      terminal: keyOf(fromPharmacy),
      editOfTerminal: Option.none(),
    })

    // Assert
    expect(combinedPlan).toEqual(
      Either.left(CombineRefusal.RecordIsNotTerminal({ record: keyOf(fromPharmacy) }))
    )
  })

  it('should combine several records at once into the terminal one: one Patient, under its id, with every identifier', () => {
    // Arrange
    const plan = planOf([fromLab, fromPharmacy, fromClinic, labResult, pharmacyResult])

    // Act
    const combinedPlan = Either.getOrThrow(
      combineIncomingRecords(plan, {
        otherConstituents: [keyOf(fromPharmacy), keyOf(fromClinic)],
        terminal: keyOf(fromLab),
        editOfTerminal: Option.none(),
      })
    )

    // Assert
    expect({
      labels: labelsOf(combinedPlan, [fromLab, fromPharmacy, fromClinic]),
      patients: patientsWrittenBy(combinedPlan).map(({ id, identifier }) => [
        id,
        identifier.map(({ value }) => value),
      ]),
    }).toEqual({
      labels: ['Create', 'CombinedIntoNewRecord', 'CombinedIntoNewRecord'],
      patients: [[fromLab.provisionalId.id, ['lab-tyra', 'rx-tyra', 'clinic-tyra']]],
    })
  })

  it('should combine none of several records when one is refused, naming that record', () => {
    // Arrange — the server holds the clinic's Tyra
    const plan = planOf(
      [fromLab, fromPharmacy, fromClinic],
      serverHolding([[keyOf(fromClinic), exactMatches(storedTyra)]])
    )

    // Act
    const combinedPlan = combineIncomingRecords(plan, {
      otherConstituents: [keyOf(fromPharmacy), keyOf(fromClinic)],
      terminal: keyOf(fromLab),
      editOfTerminal: Option.none(),
    })

    // Assert
    expect(combinedPlan).toEqual(
      Either.left(CombineRefusal.GoesToExistingRecord({ record: keyOf(fromClinic) }))
    )
  })

  it('should refuse a combination of no record into the terminal one', () => {
    const plan = planOf([fromLab, fromPharmacy])

    expect(
      combineIncomingRecords(plan, {
        otherConstituents: [],
        terminal: keyOf(fromLab),
        editOfTerminal: Option.none(),
      })
    ).toEqual(Either.left(CombineRefusal.UndefinedForConstituents({ record: keyOf(fromLab) })))
  })

  it('should make the edit given that of the terminal record, written with the identifiers of the record combined in', () => {
    // Arrange — the reviewer moves the pharmacy's phone number over by hand
    const edit = detached(tyraWire('lab-tyra', { gender: 'female', telecom: PHONE }))

    // Act
    const plan = withCombination(
      planOf([fromLab, fromPharmacy]),
      fromPharmacy,
      fromLab,
      Option.some(edit)
    )

    // Assert
    expect({
      edit: RecordReviewed.editIfAny(entryIn(plan, fromLab)),
      patients: patientsWrittenBy(plan),
    }).toEqual({
      edit: Option.some(edit),
      patients: [
        stored({
          ...tyraWire('lab-tyra', { gender: 'female', telecom: PHONE }),
          id: fromLab.provisionalId.id,
          identifier: [
            { system: SOURCE, value: 'lab-tyra' },
            { system: OTHER_SOURCE, value: 'rx-tyra' },
          ],
        }),
      ],
    })
  })

  it('should clear the edit the terminal record holds when none is given', () => {
    // Arrange
    const edit = detached(tyraWire('lab-tyra', { gender: 'other' }))
    const edited = ImportPlan.setEdit(
      planOf([fromLab, fromPharmacy]),
      keyOf(fromLab),
      Option.some(edit)
    )

    // Act
    const plan = withCombination(edited, fromPharmacy, fromLab)

    // Assert
    expect(
      [edited, plan].map((asEdited) => RecordReviewed.isEdited(entryIn(asEdited, fromLab)))
    ).toEqual([true, false])
  })

  it('should remove the edit a merge gave a terminal record undecided once a server record is chosen for it', () => {
    // Arrange — the server holds a Patient the lab's Tyra may be, so she is asked of the reviewer
    const undecided = planOf(
      [fromLab, fromPharmacy],
      serverHolding([[keyOf(fromLab), fuzzyMatches([storedTyra, 'possible'])]])
    )
    const combined = withCombination(
      undecided,
      fromPharmacy,
      fromLab,
      Option.some(detached(tyraWire('lab-tyra', { gender: 'female', telecom: PHONE })))
    )

    // Act — saved as new, then the server record instead
    const savedAsNew = ImportPlan.choose(combined, [keyOf(fromLab)], RecordChoice.SaveAsNewRecord())
    const intoServerRecord = ImportPlan.choose(
      combined,
      [keyOf(fromLab)],
      RecordChoice.mergeTakingNoField(storedTyra)
    )

    // Assert — the edit stands over her own resource, and not over the server record's
    expect(
      [combined, savedAsNew, intoServerRecord].map((plan) =>
        RecordReviewed.isEdited(entryIn(plan, fromLab))
      )
    ).toEqual([true, true, false])
    expect(ImportPlan.keysWithEditRemoved({ before: combined, after: intoServerRecord })).toEqual([
      keyOf(fromLab),
    ])
  })

  it('should remove the edit of the record combined in', () => {
    // Arrange
    const edited = ImportPlan.setEdit(
      planOf([fromLab, fromPharmacy]),
      keyOf(fromPharmacy),
      Option.some(detached(tyraWire('rx-tyra', { gender: 'other' }, OTHER_SOURCE)))
    )

    // Act
    const plan = withCombination(edited, fromPharmacy, fromLab)

    // Assert
    expect({
      wasEdited: RecordReviewed.isEdited(entryIn(edited, fromPharmacy)),
      isEdited: RecordReviewed.isEdited(entryIn(plan, fromPharmacy)),
      keysWithEditRemoved: ImportPlan.keysWithEditRemoved({ before: edited, after: plan }),
    }).toEqual({ wasEdited: true, isEdited: false, keysWithEditRemoved: [keyOf(fromPharmacy)] })
  })

  it.each([
    {
      refused: 'a record with itself',
      otherConstituent: fromPharmacy,
      terminal: fromPharmacy,
      named: fromPharmacy,
    },
    {
      refused: 'a record with one of another type',
      otherConstituent: labResult,
      terminal: fromLab,
      named: labResult,
    },
    {
      refused: 'a record the plan does not hold',
      otherConstituent: fromClinic,
      terminal: fromLab,
      named: fromClinic,
    },
    {
      refused: 'a record with one the plan does not hold',
      otherConstituent: fromLab,
      terminal: fromClinic,
      named: fromClinic,
    },
  ])(
    'should refuse to combine $refused, as undefined for its constituents, naming the record',
    ({ otherConstituent, terminal, named }) => {
      // Arrange
      const plan = planOf([fromLab, fromPharmacy, labResult, pharmacyResult])

      // Act
      const combinedPlan = combineIncomingRecords(plan, {
        otherConstituents: [keyOf(otherConstituent)],
        terminal: keyOf(terminal),
        editOfTerminal: Option.none(),
      })

      // Assert
      expect(combinedPlan).toEqual(
        Either.left(CombineRefusal.UndefinedForConstituents({ record: keyOf(named) }))
      )
    }
  )

  it('should refuse to combine a record with an identity match on the server that may be its own, which goes to that server record', () => {
    // Arrange — the server holds the pharmacy's Tyra
    const plan = planOf(
      [fromLab, fromPharmacy],
      serverHolding([[keyOf(fromPharmacy), exactMatches(storedTyra)]])
    )

    // Act
    const combinedPlan = combineIncomingRecords(plan, {
      otherConstituents: [keyOf(fromPharmacy)],
      terminal: keyOf(fromLab),
      editOfTerminal: Option.none(),
    })

    // Assert
    expect(combinedPlan).toEqual(
      Either.left(CombineRefusal.GoesToExistingRecord({ record: keyOf(fromPharmacy) }))
    )
  })
})

describe('combineIncomingRecords and combineCandidatesOfType, who can be combined', () => {
  /** A fourth Tyra, from a hospital, keyed by `hospital-tyra` in a system of its own. */
  const fromHospital = fileSetRecordOf(
    detached(tyraWire('hospital-tyra', {}, 'https://hospital.example/id')),
    'tyra',
    'hospital.har'
  )
  /** The lab's and clinic's Tyras free, the pharmacy's held by the server, the hospital's combined into the lab's. */
  const planOfFour = (): ImportPlan.Type =>
    withCombination(
      planOf(
        [fromLab, fromPharmacy, fromClinic, fromHospital],
        serverHolding([[keyOf(fromPharmacy), exactMatches(storedTyra)]])
      ),
      fromHospital,
      fromLab
    )

  it('should refuse every pair of records the list does not let be ticked together, for the reason the list gives, and combine every other', () => {
    // Arrange
    const plan = planOfFour()
    const keys = [fromLab, fromPharmacy, fromClinic, fromHospital].map(keyOf)
    const candidates = combineCandidatesOfType(plan, 'Patient')
    /** Why the list does not let the record under `key` be ticked: its line's reason, or that it is combined and so not listed. */
    const refusalByList = (key: RecordKey.Type): Option.Option<CombineRefusal> =>
      Arr.findFirst(candidates, ({ entry }) => RecordKeyed.sameKey(entry, key)).pipe(
        Option.match({
          onNone: () => Option.some(CombineRefusal.RecordIsNotTerminal({ record: key })),
          onSome: ({ refusal }) => refusal,
        })
      )
    const pairs = keys.flatMap((terminal) =>
      keys
        .filter((otherConstituent) => otherConstituent !== terminal)
        .map((otherConstituent) => ({ terminal, otherConstituent }))
    )

    // Act
    const refusals = pairs.map(({ terminal, otherConstituent }) =>
      Either.getLeft(
        combineIncomingRecords(plan, {
          terminal,
          otherConstituents: [otherConstituent],
          editOfTerminal: Option.none(),
        })
      )
    )

    // Assert — the terminal record is looked at first
    expect(refusals).toEqual(
      pairs.map(({ terminal, otherConstituent }) =>
        Option.orElse(refusalByList(terminal), () => refusalByList(otherConstituent))
      )
    )
    expect(refusals.filter(Option.isNone)).toHaveLength(2)
  })

  it('should refuse a record with an identity match on the server that may be its own as the terminal one', () => {
    const combinedPlan = combineIncomingRecords(planOfFour(), {
      otherConstituents: [keyOf(fromClinic)],
      terminal: keyOf(fromPharmacy),
      editOfTerminal: Option.none(),
    })

    expect(combinedPlan).toEqual(
      Either.left(CombineRefusal.GoesToExistingRecord({ record: keyOf(fromPharmacy) }))
    )
  })

  it('should refuse a record already combined into another as one to combine, naming it', () => {
    const combinedPlan = combineIncomingRecords(planOfFour(), {
      otherConstituents: [keyOf(fromHospital)],
      terminal: keyOf(fromClinic),
      editOfTerminal: Option.none(),
    })

    expect(combinedPlan).toEqual(
      Either.left(CombineRefusal.RecordIsNotTerminal({ record: keyOf(fromHospital) }))
    )
  })
})

describe('combineIncomingRecords, an implied record that is terminal or on a chain', () => {
  /** Tyra as the lab only implies her: nothing of the import names her. */
  const impliedByLab = fileSetRecordOf(fromLab.resource, 'tyra#placeholder', 'lifelabs.pdf', {
    isImplied: true,
  })

  /** A Patient implied by the clinic keyed by `ghost`, which nothing names. */
  const impliedGhost = fileSetRecordOf(
    detached(tyraWire('ghost')),
    'ghost#placeholder',
    'clinic.har',
    { isImplied: true }
  )

  it('should write the server record an implied terminal record goes into, with its identifier, the combined record’s and its edit', () => {
    // Arrange — the implied Tyra merged into her stored record, then the pharmacy's combined into her, with an edit stating her gender and phone
    const edit = detached(tyraWire('lab-tyra', { gender: 'female', telecom: PHONE }))
    const plan = withCombination(
      ImportPlan.choose(
        planOf([impliedByLab, fromPharmacy]),
        [keyOf(impliedByLab)],
        RecordChoice.mergeTakingNoField(storedTyra)
      ),
      fromPharmacy,
      impliedByLab,
      Option.some(edit)
    )

    // Act
    const patients = patientsWrittenBy(plan)

    // Assert
    expect({
      labels: labelsOf(plan, [impliedByLab, fromPharmacy]),
      patients: patients.map(({ id, gender, telecom, identifier }) => ({
        id,
        gender,
        phones: telecom.map(({ value }) => value),
        identifiers: identifier
          .map(({ value }) => value)
          .toSorted((left, right) => String(left).localeCompare(String(right))),
      })),
    }).toEqual({
      labels: ['Update', 'Update'],
      patients: [
        {
          id: 'p-1',
          gender: 'female',
          phones: ['555-0100'],
          identifiers: ['lab-tyra', 'rx-tyra', 'stored-tyra'],
        },
      ],
    })
  })

  it('should keep an implied record in the middle of a chain a decoded record is on, its identifier written', () => {
    // Arrange — the pharmacy's Tyra combined into the implied ghost, and the ghost into the clinic's Tyra
    const plan = withCombination(
      withCombination(planOf([fromPharmacy, impliedGhost, fromClinic]), fromPharmacy, impliedGhost),
      impliedGhost,
      fromClinic
    )

    // Act
    const patients = patientsWrittenBy(plan)

    // Assert
    expect({
      labels: labelsOf(plan, [fromPharmacy, impliedGhost, fromClinic]),
      identifiers: patients.map(({ id, identifier }) => [
        id,
        identifier
          .map(({ value }) => value)
          .toSorted((left, right) => String(left).localeCompare(String(right))),
      ]),
    }).toEqual({
      labels: ['CombinedIntoNewRecord', 'CombinedIntoNewRecord', 'Create'],
      identifiers: [[fromClinic.provisionalId.id, ['clinic-tyra', 'ghost', 'rx-tyra']]],
    })
  })

  it('should keep every implied record on a chain from a decoded record to an implied one, their identifiers written under the last', () => {
    // Arrange — the pharmacy's Tyra combined into the implied ghost, and the ghost into the implied Tyra of the lab
    const plan = withCombination(
      withCombination(
        planOf([fromPharmacy, impliedGhost, impliedByLab]),
        fromPharmacy,
        impliedGhost
      ),
      impliedGhost,
      impliedByLab
    )

    // Act
    const patients = patientsWrittenBy(plan)

    // Assert
    expect({
      labels: labelsOf(plan, [fromPharmacy, impliedGhost, impliedByLab]),
      identifiers: patients.map(({ id, identifier }) => [
        id,
        identifier
          .map(({ value }) => value)
          .toSorted((left, right) => String(left).localeCompare(String(right))),
      ]),
    }).toEqual({
      labels: ['CombinedIntoNewRecord', 'CombinedIntoNewRecord', 'Create'],
      identifiers: [[impliedByLab.provisionalId.id, ['ghost', 'lab-tyra', 'rx-tyra']]],
    })
  })

  it('should leave out an implied record combined into another that no kept record names or is combined with', () => {
    // Arrange — the implied ghost combined into the implied Tyra, beside the pharmacy's Tyra kept separate
    const plan = withCombination(
      planWith(
        [impliedByLab, impliedGhost, fromPharmacy],
        [[fromPharmacy, RecordChoice.SaveAsNewRecord()]]
      ),
      impliedGhost,
      impliedByLab
    )

    // Act
    const labels = labelsOf(plan, [impliedByLab, impliedGhost, fromPharmacy])

    // Assert
    expect({
      labels,
      identifiers: patientsWrittenBy(plan).map(({ identifier }) =>
        identifier.map(({ value }) => value)
      ),
    }).toEqual({ labels: ['Unneeded', 'Unneeded', 'Create'], identifiers: [['rx-tyra']] })
  })

  it('should count a left-out record combined into a new record unneeded with it, though it would add no identifier', () => {
    // Arrange — two implied Patients nothing names: one carrying two identifiers, one keyed by the second of them, combined into the first
    const impliedWithCard = fileSetRecordOf(
      detached({
        ...tyraWire('rx-tyra', {}, OTHER_SOURCE),
        identifier: [
          { system: OTHER_SOURCE, value: 'rx-tyra' },
          { system: OTHER_SOURCE, value: 'rx-card' },
        ],
      }),
      'tyra#placeholder',
      'rexall.har',
      { isImplied: true }
    )
    const impliedCard = fileSetRecordOf(
      detached(tyraWire('rx-card', {}, OTHER_SOURCE)),
      'rx-card#placeholder',
      'clinic.har',
      { isImplied: true }
    )
    const plan = withCombination(
      planOf([impliedWithCard, impliedCard]),
      impliedCard,
      impliedWithCard
    )

    // Act
    const labels = labelsOf(plan, [impliedWithCard, impliedCard])

    // Assert
    expect(labels).toEqual(['Unneeded', 'Unneeded'])
  })
})

describe('combineCandidatesOfType', () => {
  it('should offer every record of the type combined into no other, a person once, in merge order', () => {
    // Arrange — the pharmacy's Tyra combined into the lab's
    const plan = withCombination(
      planOf([fromLab, fromPharmacy, fromClinic, labResult]),
      fromPharmacy,
      fromLab
    )

    // Act
    const offered = combineCandidatesOfType(plan, 'Patient').map(({ entry }) => keyOf(entry))

    // Assert
    expect(offered).toEqual([keyOf(fromLab), keyOf(fromClinic)])
  })

  it('should offer a record with an identity match on the server that may be its own, but not to be combined', () => {
    // Arrange — the server holds the pharmacy's Tyra
    const plan = planOf(
      [fromLab, fromPharmacy],
      serverHolding([[keyOf(fromPharmacy), exactMatches(storedTyra)]])
    )

    // Act
    const candidates = combineCandidatesOfType(plan, 'Patient').map(({ entry, refusal }) => [
      keyOf(entry),
      refusal,
    ])

    // Assert
    expect(candidates).toEqual([
      [keyOf(fromLab), Option.none()],
      [
        keyOf(fromPharmacy),
        Option.some(CombineRefusal.GoesToExistingRecord({ record: keyOf(fromPharmacy) })),
      ],
    ])
  })

  it('should let a record be combined whose identifier is evidently a stranger’s on the server', () => {
    // Arrange — the server holds the pharmacy's number for a Patient born another day
    const storedStranger = stored({
      ...tyraWire('rx-tyra', { birthDate: '1950-01-01' }, OTHER_SOURCE),
      id: 'stranger',
    })
    const plan = planWith(
      [fromLab, fromPharmacy],
      [[fromLab, RecordChoice.SaveAsNewRecord()]],
      serverHolding([[keyOf(fromPharmacy), exactMatches(storedStranger)]])
    )

    // Act
    const combined = withCombination(plan, fromPharmacy, fromLab)

    // Assert
    expect({
      refusals: combineCandidatesOfType(plan, 'Patient').map(({ refusal }) => refusal),
      combinedInto: Option.map(
        ImportPlan.terminalEntryOf(combined, entryIn(combined, fromPharmacy)),
        keyOf
      ),
      askedAboutOnServer: ImportPlan.keysToDecide(combined),
    }).toEqual({
      refusals: [Option.none(), Option.none()],
      combinedInto: Option.some(keyOf(fromLab)),
      askedAboutOnServer: [keyOf(fromLab)],
    })
  })

  it('should not let a record be combined that has an identity match while which patient it names is only unknown', () => {
    // Arrange — two Patients of the import carry the card number both results name theirs by, and the server holds the first result
    const CARD = { system: OTHER_SOURCE, value: 'shared-card' }
    const withCard = (value: string): FileSetRecord.Type =>
      fileSetRecordOf(
        detached(tyraWire(value, { identifier: [{ system: SOURCE, value }, CARD] })),
        value,
        `${value}.har`
      )
    const firstResult = resultOf('first-result', CARD.system, CARD.value)
    const secondResult = resultOf('second-result', CARD.system, CARD.value)
    const plan = planOf(
      [withCard('lab-tyra'), withCard('clinic-tyra'), firstResult, secondResult],
      serverHolding([
        [
          keyOf(firstResult),
          exactMatches(
            stored({
              ...observationWire,
              id: 'o-1',
              identifier: [{ system: SOURCE, value: 'first-result' }],
            })
          ),
        ],
      ])
    )

    // Act
    const candidates = combineCandidatesOfType(plan, 'Observation').map(({ entry, refusal }) => [
      keyOf(entry),
      refusal,
    ])

    // Assert
    expect(candidates).toEqual([
      [
        keyOf(firstResult),
        Option.some(CombineRefusal.GoesToExistingRecord({ record: keyOf(firstResult) })),
      ],
      [keyOf(secondResult), Option.none()],
    ])
  })
})

describe('recordsToCombineOf', () => {
  it('should make the first in merge order terminal, a decoded record before an implied one, whatever order the keys come in', () => {
    const impliedByLab = fileSetRecordOf(fromLab.resource, 'tyra#placeholder', 'lifelabs.pdf', {
      isImplied: true,
    })
    const plan = planOf([impliedByLab, fromPharmacy, fromClinic])

    expect(
      recordsToCombineOf(plan, [keyOf(fromClinic), keyOf(impliedByLab), keyOf(fromPharmacy)])
    ).toEqual(
      Option.some({
        terminal: keyOf(fromPharmacy),
        otherConstituents: [keyOf(fromClinic), keyOf(impliedByLab)],
      })
    )
  })

  it('should give none for fewer than two records of the plan', () => {
    const plan = planOf([fromLab, fromPharmacy])

    expect([
      recordsToCombineOf(plan, [keyOf(fromLab)]),
      recordsToCombineOf(plan, [keyOf(fromLab), keyOf(fromClinic)]),
    ]).toEqual([Option.none(), Option.none()])
  })
})

describe('combineIncomingRecords, implied records', () => {
  it('should write an implied record nothing names once a decoded record is combined into it', () => {
    // Arrange — the lab only implies Tyra, no record of the import names her, and she is kept separate at first
    const impliedByLab = fileSetRecordOf(fromLab.resource, 'tyra#placeholder', 'lifelabs.pdf', {
      isImplied: true,
    })
    const keptSeparate = planWith(
      [impliedByLab, fromPharmacy],
      [
        [impliedByLab, RecordChoice.SaveAsNewRecord()],
        [fromPharmacy, RecordChoice.SaveAsNewRecord()],
      ]
    )

    // Act
    const plan = withCombination(keptSeparate, fromPharmacy, impliedByLab)

    // Assert
    expect({
      before: labelsOf(keptSeparate, [impliedByLab, fromPharmacy]),
      after: labelsOf(plan, [impliedByLab, fromPharmacy]),
    }).toEqual({
      before: ['Unneeded', 'Create'],
      after: ['Create', 'CombinedIntoNewRecord'],
    })
  })

  it('should add the identifiers of an implied record combined into a new record once a record kept names it', () => {
    // Arrange — the lab implies a Patient keyed by `ghost`, its result names her by it, and she is combined into the pharmacy's Tyra
    const impliedGhost = fileSetRecordOf(
      detached(tyraWire('ghost')),
      'ghost#placeholder',
      'lifelabs.pdf',
      { isImplied: true }
    )
    const ghostResult = resultOf('ghost-result', SOURCE, 'ghost')
    const plan = withCombination(
      planOf([fromPharmacy, impliedGhost, ghostResult]),
      impliedGhost,
      fromPharmacy
    )

    // Act
    const patients = patientsWrittenBy(plan)

    // Assert
    expect({
      labels: labelsOf(plan, [fromPharmacy, impliedGhost]),
      identifiers: patients.map(({ id, identifier }) => [id, identifier.map(({ value }) => value)]),
      subjects: subjectsWrittenBy(plan),
    }).toMatchObject({
      labels: ['Create', 'CombinedIntoNewRecord'],
      identifiers: [[fromPharmacy.provisionalId.id, ['rx-tyra', 'ghost']]],
      subjects: [{ reference: `Patient/${fromPharmacy.provisionalId.id}` }],
    })
  })

  it('should keep an implied record combined with a kept record though nothing names it, its identifier added', () => {
    // Arrange — two implied Patients nothing names: one keyed by `ghost`, one by an identifier the pharmacy's Tyra carries as well
    const impliedGhost = fileSetRecordOf(
      detached(tyraWire('ghost')),
      'ghost#placeholder',
      'lifelabs.pdf',
      { isImplied: true }
    )
    const impliedRx = fileSetRecordOf(
      detached(tyraWire('rx-card', {}, OTHER_SOURCE)),
      'rx-card#placeholder',
      'clinic.har',
      { isImplied: true }
    )
    const pharmacyWithCard = fileSetRecordOf(
      detached({
        ...tyraWire('rx-tyra', {}, OTHER_SOURCE),
        identifier: [
          { system: OTHER_SOURCE, value: 'rx-tyra' },
          { system: OTHER_SOURCE, value: 'rx-card' },
        ],
      }),
      'tyra',
      'rexall.har'
    )
    const plan = withCombination(
      withCombination(
        planOf([pharmacyWithCard, impliedGhost, impliedRx]),
        impliedGhost,
        pharmacyWithCard
      ),
      impliedRx,
      pharmacyWithCard
    )

    // Act
    const labels = labelsOf(plan, [pharmacyWithCard, impliedGhost, impliedRx])

    // Assert
    expect({
      labels,
      identifiers: patientsWrittenBy(plan).map(({ identifier }) =>
        identifier.map(({ value }) => value)
      ),
    }).toEqual({
      labels: ['Create', 'CombinedIntoNewRecord', 'CombinedIntoNewRecord'],
      identifiers: [['rx-tyra', 'rx-card', 'ghost']],
    })
  })

  it('should leave out an implied record only the combined record’s own resource names, while the combination makes no edit', () => {
    // Arrange — the pharmacy's Tyra names Dr. Brown, whom the pharmacy only implies, and the lab's names no one
    const NAMES = 'https://pharmacy.example/practitioner-name'
    const drBrown = fileSetRecordOf(
      detached({
        resourceType: 'Practitioner',
        identifier: [{ system: NAMES, value: 'Dr. Brown' }],
        name: [{ text: 'Dr. Brown' }],
      }),
      'dr-brown#placeholder',
      'rexall.har',
      { isImplied: true }
    )
    const pharmacyNamingBrown = fileSetRecordOf(
      detached(
        tyraWire(
          'rx-tyra',
          {
            generalPractitioner: [
              { type: 'Practitioner', identifier: { system: NAMES, value: 'Dr. Brown' } },
            ],
          },
          OTHER_SOURCE
        )
      ),
      'tyra',
      'rexall.har'
    )
    const keptSeparate = planWith(
      [fromLab, pharmacyNamingBrown, drBrown],
      [
        [fromLab, RecordChoice.SaveAsNewRecord()],
        [pharmacyNamingBrown, RecordChoice.SaveAsNewRecord()],
      ]
    )

    // Act
    const plan = withCombination(keptSeparate, pharmacyNamingBrown, fromLab)

    // Assert
    expect([keptSeparate, plan].map((asChosen) => labelsOf(asChosen, [drBrown]))).toEqual([
      ['Create'],
      ['Unneeded'],
    ])
  })

  it('should write an implied record the combined record names once the synthesis moves that reference into the edit of the terminal record', () => {
    // Arrange — as above: only the pharmacy's Tyra names Dr. Brown
    const NAMES = 'https://pharmacy.example/practitioner-name'
    const drBrown = fileSetRecordOf(
      detached({
        resourceType: 'Practitioner',
        identifier: [{ system: NAMES, value: 'Dr. Brown' }],
        name: [{ text: 'Dr. Brown' }],
      }),
      'dr-brown#placeholder',
      'rexall.har',
      { isImplied: true }
    )
    const generalPractitioner = [
      { type: 'Practitioner', identifier: { system: NAMES, value: 'Dr. Brown' } },
    ]
    const pharmacyNamingBrown = fileSetRecordOf(
      detached(tyraWire('rx-tyra', { generalPractitioner }, OTHER_SOURCE)),
      'tyra',
      'rexall.har'
    )
    const suggested = planOf([fromLab, pharmacyNamingBrown, drBrown])
    const recordsToCombine = {
      terminal: keyOf(fromLab),
      otherConstituents: [keyOf(pharmacyNamingBrown)],
    }

    // Act — combined with the synthesized record as the edit
    const { synthesized } = Either.getOrThrow(synthesizedCombinationOf(suggested, recordsToCombine))
    const plan = Either.getOrThrow(
      combineIncomingRecords(suggested, {
        ...recordsToCombine,
        editOfTerminal: Option.some(synthesized),
      })
    )

    // Assert — the lab's Tyra is written naming him, so he is written too
    expect({
      drBrown: labelsOf(plan, [drBrown]),
      namedByTyra: patientsWrittenBy(plan).map((patient) => patient.generalPractitioner.length),
    }).toEqual({ drBrown: ['Create'], namedByTyra: [1] })
  })

  it('should keep an implied record the assigner of a combined record’s identifier names, which the new record’s write names', () => {
    // Arrange — the pharmacy's identifier names its assigner, the pharmacy, which it only implies
    const ORGS = 'https://registry.example/org'
    const rexall = fileSetRecordOf(
      detached({
        resourceType: 'Organization',
        identifier: [{ system: ORGS, value: 'rexall' }],
        name: 'Rexall',
      }),
      'rexall#placeholder',
      'rexall.har',
      { isImplied: true }
    )
    const assignedByRexall = fileSetRecordOf(
      detached({
        ...tyraWire('rx-tyra', {}, OTHER_SOURCE),
        identifier: [
          {
            system: OTHER_SOURCE,
            value: 'rx-tyra',
            assigner: { type: 'Organization', identifier: { system: ORGS, value: 'rexall' } },
          },
        ],
      }),
      'tyra',
      'rexall.har'
    )
    const suggested = planOf([fromLab, assignedByRexall, rexall])

    // Act
    const plan = withCombination(suggested, assignedByRexall, fromLab)

    // Assert
    expect({
      labels: labelsOf(plan, [fromLab, assignedByRexall, rexall]),
      identifiers: patientsWrittenBy(plan).flatMap(({ identifier }) =>
        (identifier ?? []).map(({ value, assigner }) => [value, assigner?.reference ?? 'none'])
      ),
    }).toEqual({
      labels: ['Create', 'CombinedIntoNewRecord', 'Create'],
      identifiers: [
        ['lab-tyra', 'none'],
        ['rx-tyra', `Organization/${rexall.provisionalId.id}`],
      ],
    })
  })
})

/** Every qualified identifier `resources` carry, as one text each. */
const identifierTextsOf = (resources: readonly FhirResource[]): readonly string[] =>
  resources
    .flatMap(MatchQuery.qualifiedIdentifiersOf)
    .map(({ system, value }) => `${system.href}|${value}`)

/**
 * `plan` with the first record a decision is waited on
 * (`ImportPlan.keysToDecide`) saved as new or not added by turns, so the
 * records combined into it are decided with it, until none is waited on.
 */
const withEveryRecordDecided = (plan: ImportPlan.Type, turn = 0): ImportPlan.Type => {
  const [key] = ImportPlan.keysToDecide(plan)
  return key === undefined
    ? plan
    : withEveryRecordDecided(
        ImportPlan.choose(
          plan,
          [key],
          turn % 2 === 0 ? RecordChoice.SaveAsNewRecord() : RecordChoice.DontAdd()
        ),
        turn + 1
      )
}

/** The plan of `generated` after `steps`, and that plan with every record decided ({@link withEveryRecordDecided}). */
const plansAfter = (
  generated: GeneratedImport,
  steps: readonly PlanStep[]
): { readonly plan: ImportPlan.Type; readonly decided: ImportPlan.Type } => {
  const plan = steps.reduce(afterPlanStep, generatedPlanOf(generated))
  return { plan, decided: withEveryRecordDecided(plan) }
}

/**
 * The resource `resolved`'s record is written or linked as in `plan`: the
 * one `written` holds under the id it is added under, else, for a link,
 * the server record the choice that decides it merges into.
 */
const resourceWrittenOrLinkedFor = (
  plan: ImportPlan.Type,
  written: readonly FhirResourceWithId[],
  resolved: PlanResolution.ResolvedRecord
): Option.Option<FhirResource> =>
  Option.flatMap(PlanResolution.idIfWrittenOrLinked(resolved), (id) => {
    const literal = IncomingResource.literalReferenceUnder(resolved, id)
    return Option.orElse(
      Option.fromNullable(written.find((resource) => literalReferenceOf(resource) === literal)),
      () =>
        Option.flatMap(ImportPlan.terminalChoiceOf(plan, resolved.entry), (choice) =>
          choice._tag === 'MergeIntoExistingRecord' ? Option.some(choice.existing) : Option.none()
        )
    )
  })

/** The labels of the records that are added, written or linked. */
const ADDED_LABELS: readonly PlanResolution.Label[] = [
  'Create',
  'Update',
  'CombinedIntoNewRecord',
  'LinkToExisting',
]

/**
 * The top-level fields `edit` changes from `resource`, the record's own,
 * beside their values as edited. Left out is what Resolve rewrites: the
 * id, the identifiers, each field that holds a reference, and `meta` when
 * it names the source file (`MetaSource.sourceOf`).
 */
const fieldsEditChanges = (
  resource: FhirResource,
  edit: FhirResource
): Readonly<Record<string, unknown>> => {
  const withReferences = new Set(
    [resource, edit].flatMap((held) => [
      ...ResourceReferences.collect(held).map(({ path }) => path.split(/[.[]/)[0]),
      ...(Option.isSome(MetaSource.sourceOf(held)) ? ['meta'] : []),
    ])
  )
  const own = new Map<string, unknown>(Object.entries(resource))
  return Object.fromEntries(
    Object.entries(edit).filter(
      ([field, value]) =>
        !['id', 'identifier'].includes(field) &&
        !withReferences.has(field) &&
        !isDeepStrictEqual(value, own.get(field))
    )
  )
}

/** The reviewer's steps, and steps that mostly combine incoming records, two or three at once. */
const STEP_ARBITRARIES = [
  { steps: 'the reviewer’s steps', stepArbitrary: planStepArbitrary },
  {
    steps: 'steps that mostly combine incoming records, two or three at once',
    stepArbitrary: combineHeavyPlanStepArbitrary,
  },
]

describe('An import with combinations of incoming records, whatever the reviewer’s steps', () => {
  it.each(STEP_ARBITRARIES)(
    'should never hold an edit of a record combined into another, and block the write exactly on the records nothing is decided for, while a decision is waited on, over $steps',
    ({ stepArbitrary }) => {
      fc.assert(
        fc.property(
          generatedImportArbitrary,
          fc.array(stepArbitrary, { maxLength: 12 }),
          (generated, steps) => {
            // Act
            const { plan } = plansAfter(generated, steps)

            // Assert
            const isBlocked = ImportWrite.of(resolutionOf(plan))._tag === 'Blocked'
            expect({
              combinedAndEdited: plan.entries
                .filter(
                  (entry) =>
                    RecordReviewed.isCombinedIntoIncoming(entry) && RecordReviewed.isEdited(entry)
                )
                .map(keyOf),
              blockedBy: blockedBy(plan),
              isBlocked,
            }).toEqual({
              combinedAndEdited: [],
              blockedBy: plan.entries
                .filter((entry) => ImportPlan.isUndecided(plan, entry))
                .map(keyOf),
              isBlocked: ImportPlan.keysToDecide(plan).length > 0,
            })
          }
        ),
        { numRuns: numRunsFor({ base: 40, minimum: 10 }) }
      )
    }
  )

  it.each(STEP_ARBITRARIES)(
    'should write one resource per literal, every record due, naming no record of the import that is not written, each added record’s identifiers on what it is written or linked as, and an edit of a record saved as new as made, over $steps',
    ({ stepArbitrary }) => {
      fc.assert(
        fc.property(
          generatedImportArbitrary,
          fc.array(stepArbitrary, { maxLength: 12 }),
          (generated, steps) => {
            // Arrange
            const { decided } = plansAfter(generated, steps)

            // Act
            const resolution = resolutionOf(decided)
            const written = writtenBy(decided)

            // Assert
            const literals = written.map(literalReferenceOf)
            const resolvedInPlanOrder = OnePerRecord.inOrder(resolution)
            // The literals that name a record of the import. A capture can name one it did not bring, as `obs-ghost` can.
            const ofTheImport = new Set(
              decided.entries.flatMap((entry) => [
                ...entry.record.provisionalLiterals,
                IncomingResource.literalReferenceUnder(entry, PlanEntry.idIfSavedAsNew(entry)),
              ])
            )
            const named = written.flatMap((resource) =>
              ResourceReferences.collect(resource).flatMap(({ reference }) =>
                Option.toArray(Option.fromNullable(reference.reference))
              )
            )
            const identifiersLost = resolvedInPlanOrder
              .filter((resolved) => ADDED_LABELS.includes(PlanResolution.labelOf(resolved)))
              .flatMap((resolved) => {
                const carried = identifierTextsOf(
                  Option.toArray(resourceWrittenOrLinkedFor(decided, written, resolved))
                )
                return identifierTextsOf([RecordReviewed.reviewedResourceOf(resolved)])
                  .filter((identifier) => !carried.includes(identifier))
                  .map((identifier) => `${resolved.entry.record.designation}: ${identifier}`)
              })
            const editsNotWritten = resolvedInPlanOrder.flatMap((resolved) =>
              Option.match(
                Option.all([
                  RecordReviewed.editIfAny(resolved),
                  PlanResolution.createdOf(resolved),
                ]),
                {
                  onNone: () => [],
                  onSome: ([edit, created]) => {
                    const asEdited = fieldsEditChanges(IncomingResource.resourceOf(resolved), edit)
                    const writtenFields = new Map<string, unknown>(Object.entries(created))
                    const asWritten = Object.fromEntries(
                      Object.keys(asEdited).map((field) => [field, writtenFields.get(field)])
                    )
                    return isDeepStrictEqual(asEdited, asWritten)
                      ? []
                      : [resolved.entry.record.designation]
                  },
                }
              )
            )
            expect({
              isBlocked: blockedBy(decided).length > 0,
              repeated: literals.filter((literal, index) => literals.indexOf(literal) !== index),
              dueNotWritten: resolvedInPlanOrder.flatMap((resolved) =>
                Option.toArray(PlanResolution.writtenOf(resolved))
                  .map(literalReferenceOf)
                  .filter((literal) => !literals.includes(literal))
              ),
              namedNotWritten: named.filter(
                (literal) => ofTheImport.has(literal) && !literals.includes(literal)
              ),
              identifiersLost,
              editsNotWritten,
            }).toEqual({
              isBlocked: false,
              repeated: [],
              dueNotWritten: [],
              namedNotWritten: [],
              identifiersLost: [],
              editsNotWritten: [],
            })
          }
        ),
        { numRuns: numRunsFor({ base: 40, minimum: 10 }) }
      )
    }
  )
})
