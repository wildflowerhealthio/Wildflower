// oxlint-disable import/max-dependencies -- the test follows a merge from the choice, through every step of resolving, to the write
import { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResource,
  type FhirResourceWithId,
  literalReferenceOf,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, HashMap, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  ContributionsMemo,
  DifferencesMemo,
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
  detached,
  drBrown,
  exactMatches,
  fileSetRecordOf,
  fuzzyMatches,
  mergeTakingNoField,
  NAMES,
  observationWire,
  OTHER_SOURCE,
  recordsWithMatchesOf,
  serverHolding,
  SOURCE,
  stored,
  tyraWire,
} from '../testing/import-plan.test-helpers.ts'
import { plannedBatchOf } from '../testing/planned-batch.test-helpers.ts'
import { NOW, planOf, resolutionOf, resolvedOf } from '../testing/resolve-plan.test-helpers.ts'
import { chooseIncoming } from './choose-existing.ts'
import * as IncomingMerges from './incoming-merges.ts'
import { keepChoices } from './keep-choices.ts'
import {
  possibleMergesOf,
  possibleMergesOfRecord,
  resourceEditStartsFrom,
} from './possible-merges.ts'
import { countTotals } from './resolve/count-totals.ts'
import {
  afterPlanStep,
  type GeneratedImport,
  generatedImportArbitrary,
  generatedPlanOf,
  type PlanStep,
  planStepArbitrary,
} from './resolve/generated-import.test-helpers.ts'
import * as ImportWrite from './resolve/import-write.ts'
import * as PlanResolution from './resolve/plan-resolution.ts'
import * as ResolutionMemo from './resolve/resolution-memo.ts'
import { resolvePlanThrough } from './resolve/resolve-plan.ts'
import * as ReviewMachine from './review-machine.ts'

/**
 * Covers one incoming record merged into another of its import, from the
 * choice to the write: which records can be picked, what is written and
 * where references land, what a change to the record merged into does, and
 * what holds whatever the reviewer's steps.
 */

const PHONE = [{ system: 'phone', value: '555-0100' }]

/** Tyra from the lab, who states her gender. */
const fromLab = fileSetRecordOf(
  detached(tyraWire('lab-tyra', { gender: 'female' })),
  'tyra',
  'lifelabs.pdf'
)
/** Tyra from the pharmacy, keyed by its own identifier, with a phone number and no gender. */
const fromPharmacy = fileSetRecordOf(
  detached(tyraWire('rx-tyra', { telecom: PHONE }, OTHER_SOURCE)),
  'tyra',
  'rexall.har'
)
/** Tyra from a clinic, under a third identifier. */
const fromClinic = fileSetRecordOf(
  detached(tyraWire('clinic-tyra', { maritalStatus: { text: 'Married' } })),
  'tyra',
  'clinic.har'
)
/** An Observation of the patient keyed by `value` in `system`. */
const resultOf = (name: string, system: string, value: string): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      ...observationWire,
      identifier: [{ system: SOURCE, value: name }],
      subject: { type: 'Patient', identifier: { system, value } },
    }),
    name,
    `${name}.har`
  )
const labResult = resultOf('lab-result', SOURCE, 'lab-tyra')
const pharmacyResult = resultOf('pharmacy-result', OTHER_SOURCE, 'rx-tyra')

const keyOf = RecordKeyed.keyOf
const storedTyra = stored({ ...tyraWire('stored-tyra'), id: 'p-1' })

/** `plan` with the record of `from` merged into that of `into`, which the test expects it can be. */
const merged = (
  plan: ImportPlan.Type,
  from: FileSetRecord.Type,
  into: FileSetRecord.Type
): ImportPlan.Type => Option.getOrThrow(chooseIncoming(plan, keyOf(from), keyOf(into)))

/** The pharmacy's Tyra merged into the lab's, each with a result of hers, on an empty server. */
const pharmacyIntoLab = (): ImportPlan.Type =>
  merged(planOf([fromLab, fromPharmacy, labResult, pharmacyResult]), fromPharmacy, fromLab)

/** The entry of `fileSetRecord`'s record in `plan`. */
const entryIn = (plan: ImportPlan.Type, fileSetRecord: FileSetRecord.Type): PlanEntry.Type =>
  Option.getOrThrow(ImportPlan.get(plan, keyOf(fileSetRecord)))

/** The label of each of `fileSetRecords`' records in `plan` once resolved. */
const labelsOf = (
  plan: ImportPlan.Type,
  fileSetRecords: readonly FileSetRecord.Type[]
): readonly PlanResolution.Label[] => {
  const resolution = resolutionOf(plan)
  return fileSetRecords.map((fileSetRecord) =>
    PlanResolution.labelOf(resolvedOf(resolution, fileSetRecord))
  )
}

/** The resources `plan` writes; none while it is blocked. */
const writtenBy = (plan: ImportPlan.Type): readonly FhirResourceWithId[] =>
  ImportWrite.match(ImportWrite.of(resolutionOf(plan)), {
    Ready: ({ resources }) => resources,
    Blocked: () => [],
  })

/** The keys of the records that block `plan`'s write. */
const blockedBy = (plan: ImportPlan.Type): readonly RecordKey.Type[] =>
  ImportWrite.match(ImportWrite.of(resolutionOf(plan)), {
    Ready: () => [],
    Blocked: ({ undecided }) => undecided,
  })

/** The `into` of each possible merge of `fileSetRecord`'s record in `plan`, by literal, beside the record it stands in for. */
const offeredTo = (plan: ImportPlan.Type, fileSetRecord: FileSetRecord.Type): readonly unknown[] =>
  possibleMergesOfRecord(possibleMergesOf(plan), keyOf(fileSetRecord)).map(
    ({ into, insteadOf }) => ({
      into: literalReferenceOf(into),
      insteadOf: Option.map(insteadOf, RecordKeyed.keyOf),
    })
  )

describe('chooseIncoming', () => {
  it('should write one Patient from the two, under the id of the one merged into, with both identifiers and its gap filled, and every reference to either landing on it', () => {
    // Arrange
    const plan = pharmacyIntoLab()
    const { id } = fromLab.provisionalId

    // Act
    const written = writtenBy(plan)

    // Assert
    expect({
      labels: labelsOf(plan, [fromLab, fromPharmacy]),
      patients: written.filter(({ resourceType }) => resourceType === 'Patient'),
      subjects: written.flatMap((resource) =>
        resource.resourceType === 'Observation' ? [resource.subject?.reference] : []
      ),
    }).toEqual({
      labels: ['Create', 'MergedIntoNewRecord'],
      patients: [
        stored({
          ...tyraWire('lab-tyra', { gender: 'female', telecom: PHONE }),
          id,
          identifier: [
            { system: SOURCE, value: 'lab-tyra' },
            { system: OTHER_SOURCE, value: 'rx-tyra' },
          ],
        }),
      ],
      subjects: [`Patient/${id}`, `Patient/${id}`],
    })
  })

  it('should offer a record only those saved as new: not one already merged, whose record it can go into instead', () => {
    // Arrange
    const plan = merged(planOf([fromLab, fromPharmacy, fromClinic]), fromPharmacy, fromLab)

    // Act
    const offered = IncomingMerges.entriesToMergeInto(plan, entryIn(plan, fromClinic))

    // Assert
    expect({
      offered: offered.map(RecordKeyed.keyOf),
      intoMerged: chooseIncoming(plan, keyOf(fromClinic), keyOf(fromPharmacy)),
      intoItself: chooseIncoming(plan, keyOf(fromClinic), keyOf(fromClinic)),
    }).toEqual({
      offered: [keyOf(fromLab)],
      intoMerged: Option.none(),
      intoItself: Option.none(),
    })
  })

  it('should not merge a record with an identity match on the server into another', () => {
    // Arrange — the server holds the pharmacy's Tyra
    const plan = planOf(
      [fromLab, fromPharmacy],
      serverHolding([[keyOf(fromPharmacy), exactMatches(storedTyra)]])
    )

    // Act
    const picked = chooseIncoming(plan, keyOf(fromPharmacy), keyOf(fromLab))

    // Assert
    expect(picked).toEqual(Option.none())
  })

  it('should merge a record whose identifier is evidently a stranger’s on the server into another', () => {
    // Arrange — the server holds the pharmacy's number for a Patient born another day
    const storedStranger = stored({
      ...tyraWire('rx-tyra', { birthDate: '1950-01-01' }, OTHER_SOURCE),
      id: 'stranger',
    })
    const plan = planOf(
      [fromLab, fromPharmacy],
      serverHolding([[keyOf(fromPharmacy), exactMatches(storedStranger)]])
    )

    // Act
    const picked = chooseIncoming(plan, keyOf(fromPharmacy), keyOf(fromLab))

    // Assert
    expect(
      Option.map(picked, (chosen) => ImportPlan.idIfAdded(chosen, entryIn(chosen, fromPharmacy)))
    ).toEqual(Option.some(Option.some(fromLab.provisionalId.id)))
  })

  it('should not merge a record with an identity match into another while which patient it names is only unknown', () => {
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
    const picked = chooseIncoming(plan, keyOf(firstResult), keyOf(secondResult))

    // Assert
    expect(picked).toEqual(Option.none())
  })

  it('should not merge a record into one of another type', () => {
    // Arrange
    const plan = planOf([fromLab, labResult])

    // Act
    const picked = chooseIncoming(plan, keyOf(labResult), keyOf(fromLab))

    // Assert
    expect(picked).toEqual(Option.none())
  })

  it('should take a field the record already merged in does not fill, and not offer again one it does', () => {
    // Arrange — the clinic's Tyra states the pharmacy's phone number too
    const clinicWithPhone = fileSetRecordOf(
      detached(tyraWire('clinic-tyra', { telecom: PHONE, maritalStatus: { text: 'Married' } })),
      'tyra',
      'clinic.har'
    )
    const plan = merged(planOf([fromLab, fromPharmacy, clinicWithPhone]), fromPharmacy, fromLab)

    // Act
    const both = merged(plan, clinicWithPhone, fromLab)

    // Assert
    expect(RecordReviewed.effectiveChoiceOf(entryIn(both, clinicWithPhone))).toEqual(
      Option.some(
        RecordChoice.MergeIntoIncomingRecord({
          into: keyOf(fromLab),
          fieldsTaken: HashSet.make('maritalStatus'),
        })
      )
    )
  })

  it('should write an implied record nothing names once a decoded one merges into it', () => {
    // Arrange — the lab only names Tyra, and no record of the import references her
    const impliedByLab = fileSetRecordOf(fromLab.resource, 'tyra#placeholder', 'lifelabs.pdf', {
      isImplied: true,
    })
    const suggested = planOf([impliedByLab, fromPharmacy])

    // Act
    const plan = merged(suggested, fromPharmacy, impliedByLab)

    // Assert
    expect({
      before: labelsOf(suggested, [impliedByLab, fromPharmacy]),
      after: labelsOf(plan, [impliedByLab, fromPharmacy]),
    }).toEqual({
      before: ['Unneeded', 'Create'],
      after: ['Create', 'MergedIntoNewRecord'],
    })
  })
})

/** The lab's Tyra as the reviewer edited her, from where an edit of her starts in `plan`, with `phone` typed over what it holds. */
const labEditTyping = (plan: ImportPlan.Type, phone: string): FhirResource => {
  const start = resourceEditStartsFrom(
    { plan, possibleMerges: possibleMergesOf(plan) },
    entryIn(plan, fromLab)
  )
  const typed = detached(tyraWire('lab-tyra', { telecom: [{ system: 'phone', value: phone }] }))
  return start.resourceType === 'Patient' && typed.resourceType === 'Patient'
    ? { ...start, telecom: typed.telecom }
    : start
}

/** Each Patient `plan` writes: her phone numbers and her identifiers' values. */
const patientsWrittenBy = (plan: ImportPlan.Type): readonly unknown[] =>
  writtenBy(plan).flatMap((resource) =>
    resource.resourceType === 'Patient'
      ? [
          {
            phones: resource.telecom.map(({ value }) => value),
            identifiers: resource.identifier.map(({ value }) => value),
          },
        ]
      : []
  )

describe('An edit of the record others merged into', () => {
  const bothIdentifiers = ['lab-tyra', 'rx-tyra']

  it('should start from what is written, with no id: the fields and identifiers of the record merged in included', () => {
    // Arrange
    const plan = pharmacyIntoLab()

    // Act
    const start = resourceEditStartsFrom(
      { plan, possibleMerges: possibleMergesOf(plan) },
      entryIn(plan, fromLab)
    )

    // Assert
    const [patient] = writtenBy(plan).filter(({ resourceType }) => resourceType === 'Patient')
    expect(start).toEqual({ ...patient, id: null })
  })

  it('should be written as typed over what the record merged in fills, which brings its identifiers alone, until the edit is removed and its ticks count again', () => {
    // Arrange
    const plan = pharmacyIntoLab()

    // Act
    const edited = ImportPlan.setEdit(
      plan,
      keyOf(fromLab),
      Option.some(labEditTyping(plan, '555-0199'))
    )
    const editRemoved = ImportPlan.setEdit(edited, keyOf(fromLab), Option.none())

    // Assert
    const [intoEdited] = possibleMergesOfRecord(possibleMergesOf(edited), keyOf(fromPharmacy))
    expect({
      written: [plan, edited, editRemoved].map(patientsWrittenBy),
      chosenWhileEdited: entryIn(edited, fromPharmacy).chosen,
      differencesWhileEdited: intoEdited?.differences,
    }).toEqual({
      written: [
        [{ phones: ['555-0100'], identifiers: bothIdentifiers }],
        [{ phones: ['555-0199'], identifiers: bothIdentifiers }],
        [{ phones: ['555-0100'], identifiers: bothIdentifiers }],
      ],
      chosenWhileEdited: entryIn(plan, fromPharmacy).chosen,
      differencesWhileEdited: [],
    })
  })

  it.each([
    {
      change: 'a record merges into it',
      changedFrom: (plan: ImportPlan.Type) => merged(plan, fromClinic, fromLab),
    },
    {
      change: 'the record merged in is merged there no longer',
      changedFrom: (plan: ImportPlan.Type) => ImportPlan.reset(plan, [keyOf(fromPharmacy)]),
    },
    {
      change: 'the record merged in takes other fields',
      changedFrom: (plan: ImportPlan.Type) =>
        ImportPlan.choose(
          plan,
          [keyOf(fromPharmacy)],
          RecordChoice.MergeIntoIncomingRecord({
            into: keyOf(fromLab),
            fieldsTaken: HashSet.empty(),
          })
        ),
    },
    {
      change: 'the record merged in is edited',
      changedFrom: (plan: ImportPlan.Type) =>
        ImportPlan.setEdit(plan, keyOf(fromPharmacy), Option.some(fromLab.resource)),
    },
    {
      change: 'it is not added, so the merge into it is no longer in force',
      changedFrom: (plan: ImportPlan.Type) =>
        ImportPlan.choose(plan, [keyOf(fromLab)], RecordChoice.DontAdd()),
    },
  ])('should be removed once $change', ({ changedFrom }) => {
    // Arrange
    const plan = merged(planOf([fromLab, fromPharmacy, fromClinic]), fromPharmacy, fromLab)
    const before = ImportPlan.setEdit(
      plan,
      keyOf(fromLab),
      Option.some(labEditTyping(plan, '555-0199'))
    )

    // Act
    const after = changedFrom(before)

    // Assert
    expect(ImportPlan.keysWithEditRemoved({ before, after })).toEqual([keyOf(fromLab)])
  })

  it('should be kept by a choice for a record not merged into it', () => {
    // Arrange
    const plan = merged(planOf([fromLab, fromPharmacy, fromClinic]), fromPharmacy, fromLab)
    const before = ImportPlan.setEdit(
      plan,
      keyOf(fromLab),
      Option.some(labEditTyping(plan, '555-0199'))
    )

    // Act
    const after = ImportPlan.choose(before, [keyOf(fromClinic)], RecordChoice.DontAdd())

    // Assert
    expect(ImportPlan.keysWithEditRemoved({ before, after })).toEqual([])
  })

  it('should fill the gaps of the record without its edit when one is merged into it, since the merge removes the edit', () => {
    // Arrange — the edit types the phone number the pharmacy's Tyra would fill
    const suggested = planOf([fromLab, fromPharmacy])
    const plan = ImportPlan.setEdit(
      suggested,
      keyOf(fromLab),
      Option.some(labEditTyping(suggested, '555-0199'))
    )

    // Act
    const picked = merged(plan, fromPharmacy, fromLab)

    // Assert
    expect(patientsWrittenBy(picked)).toEqual([
      { phones: ['555-0100'], identifiers: bothIdentifiers },
    ])
  })
})

describe('An implied record only an overwritten field named', () => {
  it('should be left out once a record merged in overwrites the reference to it', () => {
    // Arrange — the lab's Tyra names Dr. Brown, whom the lab only implies, and the pharmacy's names no one's record
    const labNamingBrown = fileSetRecordOf(
      detached(
        tyraWire('lab-tyra', {
          generalPractitioner: [
            { type: 'Practitioner', identifier: { system: NAMES, value: 'Dr. Brown' } },
          ],
        })
      ),
      'tyra',
      'lifelabs.pdf'
    )
    const pharmacyNamingAnother = fileSetRecordOf(
      detached(
        tyraWire('rx-tyra', { generalPractitioner: [{ display: 'Dr. Green' }] }, OTHER_SOURCE)
      ),
      'tyra',
      'rexall.har'
    )
    const plan = merged(
      planOf([labNamingBrown, pharmacyNamingAnother, drBrown]),
      pharmacyNamingAnother,
      labNamingBrown
    )

    // Act
    const taking = ImportPlan.choose(
      plan,
      [keyOf(pharmacyNamingAnother)],
      RecordChoice.MergeIntoIncomingRecord({
        into: keyOf(labNamingBrown),
        fieldsTaken: HashSet.make('generalPractitioner'),
      })
    )

    // Assert
    expect([plan, taking].map((asChosen) => labelsOf(asChosen, [drBrown]))).toEqual([
      ['Create'],
      ['Unneeded'],
    ])
  })
})

describe('A change to the record others merged into', () => {
  it.each([
    { change: 'it is not added', choice: RecordChoice.DontAdd(), offered: [] },
    {
      change: 'it merges into a server record, which is then offered in its place',
      choice: mergeTakingNoField(storedTyra),
      offered: [{ into: 'Patient/p-1', insteadOf: Option.some(keyOf(fromLab)) }],
    },
  ])('should leave them undecided and block the write once $change', ({ choice, offered }) => {
    // Act
    const plan = ImportPlan.choose(pharmacyIntoLab(), [keyOf(fromLab)], choice)

    // Assert
    expect({
      isUndecided: ImportPlan.isUndecided(plan, entryIn(plan, fromPharmacy)),
      label: labelsOf(plan, [fromPharmacy]),
      blockedBy: blockedBy(plan),
      needsDecision: countTotals(resolutionOf(plan)).overall.needsDecision,
      offered: offeredTo(plan, fromPharmacy),
    }).toEqual({
      isUndecided: true,
      needsDecision: 1,
      label: ['Open'],
      blockedBy: [keyOf(fromPharmacy)],
      offered,
    })
  })

  it('should offer the new record it merged into in its place, so no merge goes through another', () => {
    // Act — the lab's Tyra, with the pharmacy's in it, merges into the clinic's
    const plan = merged(
      merged(planOf([fromLab, fromPharmacy, fromClinic]), fromPharmacy, fromLab),
      fromLab,
      fromClinic
    )

    // Assert
    expect({
      labels: labelsOf(plan, [fromLab, fromPharmacy, fromClinic]),
      offered: offeredTo(plan, fromPharmacy),
    }).toEqual({
      labels: ['MergedIntoNewRecord', 'Open', 'Create'],
      offered: [
        {
          into: `Patient/${fromClinic.provisionalId.id}`,
          insteadOf: Option.some(keyOf(fromLab)),
        },
      ],
    })
  })

  it('should say of each the record it was merged into only while that one is not saved as new', () => {
    // Arrange
    const plan = pharmacyIntoLab()
    const notAdded = ImportPlan.choose(plan, [keyOf(fromLab)], RecordChoice.DontAdd())
    const elsewhere = ImportPlan.choose(notAdded, [keyOf(fromPharmacy)], RecordChoice.DontAdd())

    // Act
    const saidOfPharmacy = [plan, notAdded, elsewhere].map((over) =>
      Option.map(
        ImportPlan.entryMergedIntoIfNotSavedAsNew(over, entryIn(over, fromPharmacy)),
        RecordKeyed.keyOf
      )
    )

    // Assert
    expect(saidOfPharmacy).toEqual([Option.none(), Option.some(keyOf(fromLab)), Option.none()])
  })

  it('should leave the edit made of each meanwhile to a choice that does not merge it, and remove it once the merge is back', () => {
    // Arrange — the pharmacy's Tyra edited while the lab's, which it merges into, is not added
    const notAdded = ImportPlan.choose(pharmacyIntoLab(), [keyOf(fromLab)], RecordChoice.DontAdd())
    const edited = ImportPlan.setEdit(
      notAdded,
      keyOf(fromPharmacy),
      Option.some(detached(tyraWire('rx-tyra', { gender: 'other' }, OTHER_SOURCE)))
    )
    const pharmacy = [keyOf(fromPharmacy)]

    // Act
    const plans = [
      ImportPlan.choose(edited, pharmacy, RecordChoice.SaveAsNewRecord()),
      ImportPlan.choose(edited, pharmacy, RecordChoice.DontAdd()),
      ImportPlan.reset(edited, pharmacy),
      ImportPlan.choose(edited, pharmacy, mergeTakingNoField(storedTyra)),
      ImportPlan.choose(edited, [keyOf(fromLab)], RecordChoice.SaveAsNewRecord()),
    ]

    // Assert
    expect(plans.map((plan) => RecordReviewed.isEdited(entryIn(plan, fromPharmacy)))).toEqual([
      true,
      true,
      true,
      false,
      false,
    ])
  })

  it('should put each merge back, and what is written, once it is saved as new again', () => {
    // Arrange
    const plan = pharmacyIntoLab()

    // Act
    const putBack = ImportPlan.reset(
      ImportPlan.choose(plan, [keyOf(fromLab)], RecordChoice.DontAdd()),
      [keyOf(fromLab)]
    )

    // Assert
    expect(writtenBy(putBack)).toEqual(writtenBy(plan))
    expect(writtenBy(plan)).toHaveLength(3)
  })

  it('should keep them merged when it is edited, writing the edit whole, and remove their own edits', () => {
    // Arrange
    const pharmacyEdit: FhirResource = stored({
      ...tyraWire('lab-tyra', { gender: 'other' }),
      id: fromLab.provisionalId.id,
    })
    const plan = ImportPlan.setEdit(
      pharmacyIntoLab(),
      keyOf(fromPharmacy),
      Option.some(pharmacyEdit)
    )
    const labEdit = detached(tyraWire('lab-tyra', { gender: 'male' }))

    // Act
    const edited = ImportPlan.setEdit(plan, keyOf(fromLab), Option.some(labEdit))

    // Assert
    expect({
      wasEdited: RecordReviewed.isEdited(entryIn(plan, fromPharmacy)),
      isEdited: RecordReviewed.isEdited(entryIn(edited, fromPharmacy)),
      labels: labelsOf(edited, [fromLab, fromPharmacy]),
      patients: writtenBy(edited).flatMap((resource) =>
        resource.resourceType === 'Patient' ? [[resource.gender, resource.telecom.length]] : []
      ),
    }).toEqual({
      wasEdited: true,
      isEdited: false,
      labels: ['Create', 'MergedIntoNewRecord'],
      patients: [['male', 0]],
    })
  })

  it('should compare a later record into it with it as edited, the records ahead applied', () => {
    // Arrange — the pharmacy's Tyra merged in ahead of the clinic's, their possible merges read once
    const plan = merged(
      merged(planOf([fromLab, fromPharmacy, fromClinic]), fromPharmacy, fromLab),
      fromClinic,
      fromLab
    )
    possibleMergesOf(plan)

    // Act
    const edited = ImportPlan.setEdit(
      plan,
      keyOf(fromLab),
      Option.some(detached(tyraWire('lab-tyra', { gender: 'male' })))
    )

    // Assert
    const [intoLab] = possibleMergesOfRecord(possibleMergesOf(edited), keyOf(fromClinic))
    expect(intoLab?.intoWithContributionsApplied).toMatchObject({
      gender: 'male',
      telecom: [],
      identifier: [{ value: 'lab-tyra' }, { value: 'rx-tyra' }],
    })
  })

  it('should resolve every record it does not concern as the same object, and the rest as a new memo does', () => {
    // Arrange
    const plan = pharmacyIntoLab()
    const memo = ResolutionMemo.of(NOW, plan)
    const labEdit = detached(tyraWire('lab-tyra', { gender: 'male' }))
    const edited = ImportPlan.setEdit(plan, keyOf(fromLab), Option.some(labEdit))
    const before = resolvePlanThrough(memo, plan)

    // Act
    const after = resolvePlanThrough(memo, edited)

    // Assert
    expect(after).toEqual(resolutionOf(edited))
    expect(
      [fromLab, fromPharmacy, labResult, pharmacyResult].map(
        (fileSetRecord) => resolvedOf(after, fileSetRecord) === resolvedOf(before, fileSetRecord)
      )
    ).toEqual([false, false, true, true])
  })

  it('should land the references to it and to them afresh, through the memo of the plan before, once it is not added, so they stay by identifier', () => {
    // Arrange — the plan before resolved through the memo
    const plan = merged(
      planOf([fromLab, fromPharmacy, fromClinic, labResult, pharmacyResult]),
      fromPharmacy,
      fromLab
    )
    const memo = ResolutionMemo.of(NOW, plan)
    resolvePlanThrough(memo, plan)

    // Act
    const resolution = resolvePlanThrough(
      memo,
      ImportPlan.choose(plan, [keyOf(fromLab)], RecordChoice.DontAdd())
    )

    // Assert
    const subjectOf = (fileSetRecord: FileSetRecord.Type): string | null | undefined =>
      resolvedOf(resolution, fileSetRecord).resolvedReferences.find(
        ({ path }) => path === 'subject'
      )?.reference.reference
    expect({
      ofItsOwn: subjectOf(labResult) ?? undefined,
      ofMerged: subjectOf(pharmacyResult) ?? undefined,
    }).toEqual({ ofItsOwn: undefined, ofMerged: undefined })
  })

  it('should remove the edit of a record merged into it once its choice no longer saves it as new', () => {
    // Arrange
    const plan = ImportPlan.setEdit(
      pharmacyIntoLab(),
      keyOf(fromPharmacy),
      Option.some(fromLab.resource)
    )

    // Act
    const changed = ImportPlan.choose(plan, [keyOf(fromLab)], RecordChoice.DontAdd())

    // Assert
    expect(
      [plan, changed].map((asChosen) => RecordReviewed.isEdited(entryIn(asChosen, fromPharmacy)))
    ).toEqual([true, false])
  })

  it('should count the references of the records merged into it among those a choice lands elsewhere', () => {
    // Arrange
    const state = ReviewMachine.startReviewing(plannedBatchOf(pharmacyIntoLab()))

    // Act
    const retargeted = ReviewMachine.referrersRetargetedBy({
      state,
      event: ReviewMachine.Event.ChoiceMade({
        keys: [keyOf(fromLab)],
        choice: RecordChoice.DontAdd(),
      }),
    })

    // Assert
    expect(retargeted).toEqual(HashSet.make(keyOf(labResult), keyOf(pharmacyResult)))
  })
})

describe('ReviewMachine.apply of an incoming record picked', () => {
  it('should merge the record into the one picked, and change nothing for one it cannot merge into', () => {
    // Arrange
    const state = ReviewMachine.startReviewing(plannedBatchOf(planOf([fromLab, fromPharmacy])))
    const pickedFor = (into: FileSetRecord.Type): ReturnType<typeof ReviewMachine.apply> =>
      ReviewMachine.apply({
        state,
        event: ReviewMachine.Event.IncomingRecordPicked({
          key: keyOf(fromPharmacy),
          into: keyOf(into),
        }),
      })

    // Act
    const [picked, pickedItself] = [fromLab, fromPharmacy].map(pickedFor)

    // Assert
    expect({
      chosen:
        picked?._tag === 'Continues'
          ? entryIn(picked.destination.review.plan, fromPharmacy).chosen
          : Option.none(),
      pickedItself: pickedItself?._tag,
    }).toEqual({
      chosen: Option.some(
        RecordChoice.MergeIntoIncomingRecord({
          into: keyOf(fromLab),
          fieldsTaken: HashSet.make('telecom'),
        })
      ),
      pickedItself: 'Unchanged',
    })
  })
})

describe('keepChoices of a merge into an incoming record', () => {
  it.each([
    { read: 'as it was', onto: planOf([fromLab, fromPharmacy]), isKept: true, isUndecided: false },
    {
      read: 'with the other record now on the server',
      onto: planOf(
        [fromLab, fromPharmacy],
        serverHolding([[keyOf(fromLab), exactMatches(storedTyra)]])
      ),
      isKept: true,
      isUndecided: true,
    },
    {
      read: 'with its own record now on the server',
      onto: planOf(
        [fromLab, fromPharmacy],
        serverHolding([[keyOf(fromPharmacy), exactMatches(storedTyra)]])
      ),
      isKept: false,
      isUndecided: false,
    },
    {
      read: 'with a match by name it was never offered',
      onto: planOf(
        [fromLab, fromPharmacy],
        serverHolding([[keyOf(fromPharmacy), fuzzyMatches([storedTyra, 'probable'])]])
      ),
      isKept: false,
      isUndecided: false,
    },
    {
      read: 'without the other record',
      onto: planOf([fromPharmacy]),
      isKept: false,
      isUndecided: false,
    },
  ])(
    'should keep it, or name it not kept, for a batch read again $read',
    ({ onto, isKept, isUndecided }) => {
      // Arrange
      const from = merged(planOf([fromLab, fromPharmacy]), fromPharmacy, fromLab)

      // Act
      const { plan, keysOfChoicesNotKept } = keepChoices({ from, onto })

      // Assert
      expect({
        chosen: entryIn(plan, fromPharmacy).chosen,
        isUndecided: ImportPlan.isUndecided(plan, entryIn(plan, fromPharmacy)),
        keysOfChoicesNotKept,
      }).toEqual({
        chosen: isKept ? entryIn(from, fromPharmacy).chosen : Option.none(),
        isUndecided,
        keysOfChoicesNotKept: isKept ? [] : [keyOf(fromPharmacy)],
      })
    }
  )
})

/** Every qualified identifier `resources` carry, as one text each. */
const identifierTextsOf = (resources: readonly FhirResource[]): readonly string[] =>
  resources
    .flatMap(MatchQuery.qualifiedIdentifiersOf)
    .map(({ system, value }) => `${system.href}|${value}`)

/** The plan of `generated` after `steps`, and after them every record left without a choice in force saved as new or not added by turns. */
const plansAfter = (
  generated: GeneratedImport,
  steps: readonly PlanStep[]
): { readonly plan: ImportPlan.Type; readonly decided: ImportPlan.Type } => {
  const plan = steps.reduce(afterPlanStep, generatedPlanOf(generated))
  const undecided = plan.entries.filter((entry) => ImportPlan.isUndecided(plan, entry))
  const decided = undecided.reduce(
    (decidedSoFar, entry, index) =>
      ImportPlan.choose(
        decidedSoFar,
        [RecordKeyed.keyOf(entry)],
        index % 2 === 0 ? RecordChoice.SaveAsNewRecord() : RecordChoice.DontAdd()
      ),
    plan
  )
  return { plan, decided }
}

/** Whether `entry` has no choice, or merges into a record of `plan` whose own choice is not to save it as new. */
const hasNoChoiceInForce = (plan: ImportPlan.Type, entry: PlanEntry.Type): boolean =>
  Option.match(RecordReviewed.effectiveChoiceOf(entry), {
    onNone: () => true,
    onSome: (choice) =>
      choice._tag === 'MergeIntoIncomingRecord' &&
      !plan.entries.some(
        (other) =>
          RecordKeyed.sameKey(other, choice.into) &&
          Option.exists(
            RecordReviewed.effectiveChoiceOf(other),
            ({ _tag }) => _tag === 'SaveAsNewRecord'
          )
      ),
  })

describe('An import with merges into incoming records, whatever the reviewer’s steps', () => {
  it('should never hold an edit of a record beside one of a record merged into it, so removing an edit removes no other', () => {
    fc.assert(
      fc.property(
        generatedImportArbitrary,
        fc.array(planStepArbitrary, { maxLength: 12 }),
        (generated, steps) => {
          // Act
          const { plan } = plansAfter(generated, steps)

          // Assert
          const edited = plan.entries.filter(RecordReviewed.isEdited)
          expect(
            edited.filter((entry) =>
              Option.exists(ImportPlan.entryMergedIntoOf(plan, entry), RecordReviewed.isEdited)
            )
          ).toEqual([])
          expect(
            edited.flatMap((entry) =>
              ImportPlan.keysWithEditRemoved({
                before: plan,
                after: ImportPlan.setEdit(plan, RecordKeyed.keyOf(entry), Option.none()),
              }).filter((removed) => !RecordKeyed.sameKey(entry, removed))
            )
          ).toEqual([])
        }
      ),
      { numRuns: numRunsFor({ base: 60, minimum: 10 }) }
    )
  })

  it('should give every plan of a review the possible merges new memos give, though each shares the memos of the plan before', () => {
    fc.assert(
      fc.property(
        generatedImportArbitrary,
        fc.array(planStepArbitrary, { minLength: 1, maxLength: 12 }),
        (generated, steps) => {
          // Arrange
          const plans = Arr.scan(steps, generatedPlanOf(generated), afterPlanStep)

          // Act
          const throughSharedMemos = plans.map((plan) => possibleMergesOf(plan))

          // Assert
          const throughNewMemos = plans.map((plan) =>
            possibleMergesOf({
              ...plan,
              differencesMemo: DifferencesMemo.make(recordsWithMatchesOf(plan.entries)),
              contributionsMemo: ContributionsMemo.make(),
            })
          )
          expect(throughSharedMemos.map(HashMap.toEntries)).toEqual(
            throughNewMemos.map(HashMap.toEntries)
          )
        }
      ),
      { numRuns: numRunsFor({ base: 40, minimum: 10 }) }
    )
  })

  it('should block the write exactly on the records with no choice in force', () => {
    fc.assert(
      fc.property(
        generatedImportArbitrary,
        fc.array(planStepArbitrary, { maxLength: 12 }),
        (generated, steps) => {
          // Arrange
          const { plan } = plansAfter(generated, steps)

          // Act
          const blocked = blockedBy(plan)

          // Assert
          expect(blocked).toEqual(
            plan.entries.filter((entry) => hasNoChoiceInForce(plan, entry)).map(RecordKeyed.keyOf)
          )
        }
      ),
      { numRuns: numRunsFor({ base: 40, minimum: 10 }) }
    )
  })

  it('should write one resource per literal, name no record of the import that is not written, and carry on the record merged into every identifier merged in', () => {
    fc.assert(
      fc.property(
        generatedImportArbitrary,
        fc.array(planStepArbitrary, { maxLength: 12 }),
        (generated, steps) => {
          // Arrange
          const { decided } = plansAfter(generated, steps)

          // Act
          const resolution = resolutionOf(decided)
          const written = writtenBy(decided)

          // Assert
          const literals = written.map(literalReferenceOf)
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
          const identifiersLost = OnePerRecord.inOrder(resolution).flatMap((resolved) => {
            if (PlanResolution.labelOf(resolved) !== 'MergedIntoNewRecord') return []
            const writtenAs = Option.getOrThrow(
              Option.map(PlanResolution.idIfWrittenOrLinked(resolved), (id) =>
                IncomingResource.literalReferenceUnder(resolved, id)
              )
            )
            const carried = identifierTextsOf(
              written.filter((resource) => literalReferenceOf(resource) === writtenAs)
            )
            return identifierTextsOf([RecordReviewed.reviewedResourceOf(resolved)]).filter(
              (identifier) => !carried.includes(identifier)
            )
          })
          expect({
            repeated: literals.filter((literal, index) => literals.indexOf(literal) !== index),
            namedNotWritten: named.filter(
              (literal) => ofTheImport.has(literal) && !literals.includes(literal)
            ),
            identifiersLost,
          }).toEqual({ repeated: [], namedNotWritten: [], identifiersLost: [] })
        }
      ),
      { numRuns: numRunsFor({ base: 40, minimum: 10 }) }
    )
  })
})
