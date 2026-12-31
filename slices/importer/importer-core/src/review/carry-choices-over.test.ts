import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, Equal, FastCheck as fc, HashSet, Option, pipe, type Record } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  ImportPlan,
  IncomingRecord,
  IncomingResource,
  type FileSetRecord,
  PlanEntry,
  RecordChoice,
  RecordReviewed,
  RecordKeyed,
} from '../domain/index.ts'
import {
  entryIn,
  fromLab,
  fromPharmacy,
  storedTyra as storedLabTyra,
  withCombination,
} from '../testing/combined-records.test-helpers.ts'
import {
  exactMatches,
  fuzzyMatches,
  fileSetRecordOf,
  detached,
  drBrown,
  serverHolding,
  OTHER_SOURCE,
  prescription,
  prescriptionWire,
  NAMES,
  observationWire,
  SOURCE,
  stored,
  storedBrown,
  tyraWire,
  storedTyraUnder,
} from '../testing/import-plan.test-helpers.ts'
import { planOf, resolutionOf, resolvedOf } from '../testing/resolve-plan.test-helpers.ts'
import { carryChoicesOver } from './carry-choices-over.ts'
import { possibleMergeIntoPicked } from './possible-merges.ts'
import * as PlanResolution from './resolve/plan-resolution.ts'

/**
 * Covers the reviewer's choices on one plan of a batch carried over onto a
 * plan of the same batch read again: only choices are carried over, by
 * record key, a merge keeping only the fields that still differ, in merge
 * order.
 */

const THIRD_SOURCE = 'https://third.example/id'

/** The wire of one stored Tyra carrying every source's identifier, so a record keyed in any is her. */
const sharedTyraWire = {
  ...tyraWire('tyra'),
  id: 'p-1',
  identifier: [
    { system: SOURCE, value: 'tyra' },
    { system: OTHER_SOURCE, value: 'tyra-at-other' },
    { system: THIRD_SOURCE, value: 'tyra-at-third' },
  ],
}

/** The stored Tyra of {@link sharedTyraWire}. */
const sharedTyra = stored(sharedTyraWire)

/** Tyra from `a.har`, stating her gender as female. */
const first = fileSetRecordOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra', 'a.har')
/** {@link first} read again stating no gender. */
const firstWithoutGender = fileSetRecordOf(detached(tyraWire('tyra')), 'tyra', 'a.har')

/**
 * The implied Tyra a reference in `a.har` names, keyed in the third
 * source and stating her gender as {@link first} does; first in plan
 * order, last in merge order.
 */
const impliedTyra = fileSetRecordOf(
  detached(tyraWire('tyra-at-third', { gender: 'female' }, THIRD_SOURCE)),
  'tyra#placeholder',
  'a.har',
  { isImplied: true }
)

/** Tyra from `b.pdf`, keyed in the other source and stating her gender as male. */
const second = fileSetRecordOf(
  detached(tyraWire('tyra-at-other', { gender: 'male' }, OTHER_SOURCE)),
  'tyra',
  'b.pdf'
)
/** {@link second} read again stating her gender as female. */
const secondAsFemale = fileSetRecordOf(
  detached(tyraWire('tyra-at-other', { gender: 'female' }, OTHER_SOURCE)),
  'tyra',
  'b.pdf'
)

/** {@link prescription} read again, stopped. */
const stoppedPrescription = fileSetRecordOf(
  detached({
    ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
    status: 'stopped',
  }),
  'rx-1',
  'a.har'
)

/** Each file-set record of the batch beside the file-set record a read under other settings may give for it instead. */
const FILE_SET_RECORDS_AND_READ_AGAIN: readonly (readonly [
  FileSetRecord.Type,
  FileSetRecord.Type,
])[] = [
  [impliedTyra, impliedTyra],
  [first, firstWithoutGender],
  [prescription, stoppedPrescription],
  [second, secondAsFemale],
  [drBrown, drBrown],
]

/** What the server holds of the batch: each Tyra by identifier as the shared Tyra, Dr. Brown by name. */
const SERVER = serverHolding([
  ...[impliedTyra, first, second].map(
    (fileSetRecord) => [RecordKeyed.keyOf(fileSetRecord), exactMatches(sharedTyra)] as const
  ),
  [RecordKeyed.keyOf(drBrown), fuzzyMatches([storedBrown, 'probable'])],
])

/** The plan of `fileSetRecords` as `planImport` suggests it against {@link SERVER}. */
const planOfFileSetRecords = (fileSetRecords: readonly FileSetRecord.Type[]): ImportPlan.Type =>
  planOf(fileSetRecords, SERVER)

/** A choice as text a test can compare whole: its tag, a merge's existing record and its fields in order. */
const choiceText = (choice: RecordChoice.Type): string =>
  RecordChoice.is('MergeIntoExistingRecord')(choice)
    ? `Merge into ${choice.existing.id} taking [${[...choice.fieldsTaken].toSorted().join(', ')}]`
    : choice._tag

/** Each record of `plan` by its first file-set record's batch-scoped key beside the reviewer's choice as text, `null` for none. */
const reviewerChoicesOf = (plan: ImportPlan.Type): readonly (readonly [string, string | null])[] =>
  plan.entries.map(({ record, chosen }) => [
    Arr.headNonEmpty(record.batchScopedKeys),
    Option.getOrNull(Option.map(chosen, choiceText)),
  ])

/** The entry of `fileSetRecord`'s record in `plan`. */
const entryOfFileSetRecord = (
  plan: ImportPlan.Type,
  fileSetRecord: FileSetRecord.Type
): PlanEntry.Type => Option.getOrThrow(ImportPlan.get(plan, RecordKeyed.keyOf(fileSetRecord)))

/** The fields `entry`, an entry of `plan`, differs from `existing` on there. */
const differingFieldsOf = (
  plan: ImportPlan.Type,
  entry: PlanEntry.Type,
  existing: FhirResourceWithId
): HashSet.HashSet<string> =>
  HashSet.fromIterable(
    Option.getOrThrow(
      possibleMergeIntoPicked(plan, RecordKeyed.keyOf(entry), existing)
    ).differences.map(({ field }) => field)
  )

const FIELDS = ['gender', 'birthDate', 'name', 'status'] as const

/** {@link prescription} as the server holds it. */
const storedPrescription = stored({
  ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
  id: 'rx-stored',
})

/** The server records a record of each type of the batch can merge into: only those of its own type. */
const SERVER_RECORDS: Record.ReadonlyRecord<string, readonly FhirResourceWithId[]> = {
  Patient: [sharedTyra],
  Practitioner: [storedBrown],
  MedicationRequest: [storedPrescription],
}

/** A choice a reviewer can make of a record of `resourceType`, with any fields taken. */
const choiceArbitraryFor = (resourceType: string): fc.Arbitrary<RecordChoice.Type> =>
  fc.oneof(
    fc.constant(RecordChoice.SaveAsNewRecord()),
    fc.constant(RecordChoice.DontAdd()),
    fc
      .record({
        existing: fc.constantFrom(...(SERVER_RECORDS[resourceType] ?? [])),
        fieldsTaken: fc.subarray([...FIELDS]),
      })
      .map(({ existing, fieldsTaken }) =>
        RecordChoice.MergeIntoExistingRecord({
          existing,
          fieldsTaken: HashSet.fromIterable(fieldsTaken),
        })
      )
  )

/** The file-set records of a batch read again: each file-set record left out, kept, or read as its other file-set record. */
const readAgainFileSetRecordsArbitrary: fc.Arbitrary<readonly FileSetRecord.Type[]> = fc
  .tuple(
    ...FILE_SET_RECORDS_AND_READ_AGAIN.map(([asRead, asReadAgain]) =>
      fc.constantFrom<readonly FileSetRecord.Type[]>([], [asRead], [asReadAgain])
    )
  )
  .map((fileSetRecords) => fileSetRecords.flat())

/** The batch's plan as suggested, before the reviewer chooses. */
const SUGGESTED_PLAN = planOfFileSetRecords(
  FILE_SET_RECORDS_AND_READ_AGAIN.map(([asRead]) => asRead)
)

/** The batch's plan with the reviewer's choices, each for its record's type or none, laid on its entries in plan order. */
const reviewedPlanArbitrary: fc.Arbitrary<ImportPlan.Type> = fc
  .tuple(
    ...SUGGESTED_PLAN.entries.map(({ record }) =>
      fc.option(choiceArbitraryFor(IncomingResource.resourceTypeOf(record)), { nil: null })
    )
  )
  .map((choices) =>
    SUGGESTED_PLAN.entries.reduce(
      (reviewed, { record }, index) =>
        Option.match(Option.fromNullable(choices[index]), {
          onNone: () => reviewed,
          onSome: (choice) => ImportPlan.choose(reviewed, [RecordKeyed.keyOf(record)], choice),
        }),
      SUGGESTED_PLAN
    )
  )

/** How a reviewer picks an entry's choice from its differences: one of the choices a row or a card offers. */
type ConsistentPick = 'None' | 'SaveAsNew' | 'DontAdd' | 'FillGaps' | 'TakeEvery' | 'TakeNone'

/** `pick` made of `entry`, an entry of `plan`, merging into `existing` by its differences there. */
const choiceOfPick = (
  plan: ImportPlan.Type,
  entry: PlanEntry.Type,
  existing: FhirResourceWithId,
  pick: ConsistentPick
): Option.Option<RecordChoice.Type> => {
  const { differences } = Option.getOrThrow(
    possibleMergeIntoPicked(plan, RecordKeyed.keyOf(entry), existing)
  )
  const choices: Record<ConsistentPick, Option.Option<RecordChoice.Type>> = {
    None: Option.none(),
    SaveAsNew: Option.some(RecordChoice.SaveAsNewRecord()),
    DontAdd: Option.some(RecordChoice.DontAdd()),
    FillGaps: Option.some(RecordChoice.mergeFillingGaps(existing, differences)),
    TakeEvery: Option.some(RecordChoice.mergeTakingEveryField(existing, differences)),
    TakeNone: Option.some(RecordChoice.mergeTakingNoField(existing)),
  }
  return choices[pick]
}

/**
 * The batch's plan with choices made as a reviewer makes them, in merge
 * order: each merge taking fields of its differences given the choices before
 * it, so every merge's fields are a subset of its current differences.
 */
const consistentPlanArbitrary: fc.Arbitrary<ImportPlan.Type> = fc
  .array(
    fc.record({
      pick: fc.constantFrom<ConsistentPick>(
        'None',
        'SaveAsNew',
        'DontAdd',
        'FillGaps',
        'TakeEvery',
        'TakeNone'
      ),
      existing: fc.constantFrom(sharedTyra, storedBrown),
    }),
    {
      minLength: FILE_SET_RECORDS_AND_READ_AGAIN.length,
      maxLength: FILE_SET_RECORDS_AND_READ_AGAIN.length,
    }
  )
  .map((picks) => {
    const suggested = planOfFileSetRecords(
      FILE_SET_RECORDS_AND_READ_AGAIN.map(([asRead]) => asRead)
    )
    return IncomingRecord.inMergeOrder(suggested.entries).reduce((reviewed, entry, index) => {
      const { pick, existing } = picks[index] ?? { pick: 'None', existing: sharedTyra }
      return Option.match(choiceOfPick(reviewed, entry, existing, pick), {
        onNone: () => reviewed,
        onSome: (choice) => ImportPlan.choose(reviewed, [RecordKeyed.keyOf(entry)], choice),
      })
    }, suggested)
  })

/** Whether two entries' suggestions are one: the same reason and an equivalent choice, or none. */
const sameSuggestion = (left: PlanEntry.Type, right: PlanEntry.Type): boolean =>
  left.suggestion.reason._tag === right.suggestion.reason._tag &&
  Option.getEquivalence(RecordChoice.equivalence)(left.suggestion.choice, right.suggestion.choice)

describe('carryChoicesOver', () => {
  it('should carry over an entry’s Don’t add and a merge’s fields that still differ', () => {
    // Arrange
    const from = ImportPlan.choose(
      ImportPlan.choose(
        planOfFileSetRecords([first, prescription]),
        [RecordKeyed.keyOf(prescription)],
        RecordChoice.DontAdd()
      ),
      [RecordKeyed.keyOf(first)],
      RecordChoice.MergeIntoExistingRecord({
        existing: sharedTyra,
        fieldsTaken: HashSet.make('gender'),
      })
    )

    // Act
    const { plan: withChoicesCarriedOver } = carryChoicesOver({
      from,
      onto: planOfFileSetRecords([first, stoppedPrescription]),
    })

    // Assert
    expect(reviewerChoicesOf(withChoicesCarriedOver)).toEqual([
      ['a.har/tyra', 'Merge into p-1 taking [gender]'],
      ['a.har/rx-1', 'DontAdd'],
    ])
  })

  it('should drop a merge’s field that no longer differs, so the update becomes a link', () => {
    // Arrange
    const from = ImportPlan.choose(
      planOfFileSetRecords([first]),
      [RecordKeyed.keyOf(first)],
      RecordChoice.MergeIntoExistingRecord({
        existing: sharedTyra,
        fieldsTaken: HashSet.make('gender'),
      })
    )

    // Act
    const { plan: withChoicesCarriedOver } = carryChoicesOver({
      from,
      onto: planOfFileSetRecords([firstWithoutGender]),
    })

    // Assert
    expect({
      choices: reviewerChoicesOf(withChoicesCarriedOver),
      label: PlanResolution.labelOf(
        resolvedOf(resolutionOf(withChoicesCarriedOver), firstWithoutGender)
      ),
    }).toEqual({
      choices: [['a.har/tyra', 'Merge into p-1 taking []']],
      label: 'LinkToExisting',
    })
  })

  it('should name the key of a choice whose record is no longer in the plan read again, and keep a new entry’s suggestion', () => {
    // Arrange
    const from = ImportPlan.choose(
      planOfFileSetRecords([first, prescription]),
      [RecordKeyed.keyOf(prescription)],
      RecordChoice.DontAdd()
    )

    // Act
    const { plan: withChoicesCarriedOver, keysOfChoicesNotCarriedOver } = carryChoicesOver({
      from,
      onto: planOfFileSetRecords([first, second]),
    })

    // Assert
    expect({
      choices: reviewerChoicesOf(withChoicesCarriedOver),
      keysOfChoicesNotCarriedOver,
    }).toEqual({
      choices: [
        ['a.har/tyra', null],
        ['b.pdf/tyra', null],
      ],
      keysOfChoicesNotCarriedOver: [RecordKeyed.keyOf(prescription)],
    })
  })

  it('should carry over no edit, and name the key of each record edited, in the plan read again or not, in the order of the plan they were made on', () => {
    // Arrange — Tyra and her prescription both edited; the plan read again holds only Tyra
    const tyraEdited = Option.some(detached(tyraWire('tyra', { gender: 'other' })))
    const prescriptionEdited = Option.some(
      detached({
        ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
        status: 'stopped',
      })
    )
    const from = ImportPlan.setEdit(
      ImportPlan.setEdit(
        planOfFileSetRecords([first, prescription]),
        RecordKeyed.keyOf(prescription),
        prescriptionEdited
      ),
      RecordKeyed.keyOf(first),
      tyraEdited
    )

    // Act
    const { plan: withChoicesCarriedOver, keysOfEditsNotCarriedOver } = carryChoicesOver({
      from,
      onto: planOfFileSetRecords([first, second]),
    })

    // Assert
    expect({
      edits: withChoicesCarriedOver.entries.map(({ edit }) => edit),
      keysOfEditsNotCarriedOver,
    }).toEqual({
      edits: [Option.none(), Option.none()],
      keysOfEditsNotCarriedOver: [RecordKeyed.keyOf(first), RecordKeyed.keyOf(prescription)],
    })
  })

  it('should name a choice whose record’s key changed when read again, as a setting that changes its identifier does', () => {
    // Arrange — Tyra read again under another identifier: another record
    const tyraUnderOtherKey = fileSetRecordOf(
      detached(tyraWire('tyra-under-another-card', { gender: 'female' })),
      'tyra',
      'a.har'
    )
    const from = ImportPlan.choose(
      planOfFileSetRecords([first, prescription]),
      [RecordKeyed.keyOf(first), RecordKeyed.keyOf(prescription)],
      RecordChoice.DontAdd()
    )

    // Act
    const { plan: withChoicesCarriedOver, keysOfChoicesNotCarriedOver } = carryChoicesOver({
      from,
      onto: planOfFileSetRecords([tyraUnderOtherKey, prescription]),
    })

    // Assert
    expect({
      choices: reviewerChoicesOf(withChoicesCarriedOver),
      keysOfChoicesNotCarriedOver,
    }).toEqual({
      choices: [
        ['a.har/tyra', null],
        ['a.har/rx-1', 'DontAdd'],
      ],
      keysOfChoicesNotCarriedOver: [RecordKeyed.keyOf(first)],
    })
  })

  it('should keep the references between the records of the plan read again, not those of the plan the choices came from', () => {
    // Arrange — read again, Tyra carries another identifier, so the prescription's reference to her points outside the import
    const tyraUnderOtherKey = fileSetRecordOf(
      detached(tyraWire('tyra-under-another-card')),
      'tyra',
      'a.har'
    )
    const from = ImportPlan.choose(
      planOfFileSetRecords([first, prescription]),
      [RecordKeyed.keyOf(prescription)],
      RecordChoice.DontAdd()
    )
    const onto = planOfFileSetRecords([tyraUnderOtherKey, prescription])

    // Act
    const { plan: withChoicesCarriedOver } = carryChoicesOver({ from, onto })

    // Assert
    expect({
      holdsOntosReferences: withChoicesCarriedOver.recordReferences === onto.recordReferences,
      external: withChoicesCarriedOver.recordReferences.external.map(
        ({ identifier: [{ value }] }) => value
      ),
    }).toEqual({ holdsOntosReferences: true, external: ['tyra', 'Dr. Brown'] })
  })

  it('should merge into the server record as the plan read again found it, measuring its differences against it', () => {
    // Arrange — the shared Tyra stored again with the gender the import gives
    const sharedTyraNow = stored({ ...sharedTyraWire, gender: 'female' })
    const from = ImportPlan.choose(
      planOfFileSetRecords([first]),
      [RecordKeyed.keyOf(first)],
      RecordChoice.MergeIntoExistingRecord({
        existing: sharedTyra,
        fieldsTaken: HashSet.make('gender'),
      })
    )
    const onto = planOf(
      [first],
      serverHolding([[RecordKeyed.keyOf(first), exactMatches(sharedTyraNow)]])
    )

    // Act
    const { plan: withChoicesCarriedOver } = carryChoicesOver({ from, onto })

    // Assert — the stored resource as read again, its gender no longer a difference
    const chosen = entryOfFileSetRecord(withChoicesCarriedOver, first).chosen.pipe(
      Option.filter(RecordChoice.is('MergeIntoExistingRecord'))
    )
    expect({
      choice: Option.map(chosen, choiceText),
      isTheResourceReadAgain: Option.exists(chosen, ({ existing }) => existing === sharedTyraNow),
    }).toEqual({ choice: Option.some('Merge into p-1 taking []'), isTheResourceReadAgain: true })
  })

  it('should carry over a merge into the reviewer’s own server record when the plan read again does not list it', () => {
    // Arrange — a stored Tyra the reviewer picked by hand, no search lists
    const pickedByHand = stored({ ...tyraWire('tyra'), id: 'p-9' })
    const from = ImportPlan.choose(
      planOfFileSetRecords([first]),
      [RecordKeyed.keyOf(first)],
      RecordChoice.MergeIntoExistingRecord({
        existing: pickedByHand,
        fieldsTaken: HashSet.make('gender'),
      })
    )

    // Act
    const { plan: withChoicesCarriedOver } = carryChoicesOver({
      from,
      onto: planOfFileSetRecords([first]),
    })

    // Assert — still hers, a ChosenByReviewer existing record, the gender still a gap it fills
    const entry = entryOfFileSetRecord(withChoicesCarriedOver, first)
    expect({
      choice: Option.map(entry.chosen, choiceText),
      knownBy: PlanEntry.existingRecordsToMergeInto(entry).map(
        ({ resource, knownBy }) => [resource.id, knownBy._tag] as const
      ),
    }).toEqual({
      choice: Option.some('Merge into p-9 taking [gender]'),
      knownBy: [
        ['p-1', 'Matched'],
        ['p-9', 'ChosenByReviewer'],
      ],
    })
  })

  it('should measure a merge after the choices before it in merge order are carried over', () => {
    // Arrange — the implied Tyra, ahead of the first in plan order and after
    // it in merge order, takes the gender the first, not added, leaves a gap
    // for; measured before the first's Don't add is carried over, the first's
    // suggestion would have filled it with the same value
    const fileSetRecords = [impliedTyra, first]
    const from = [
      [first, RecordChoice.DontAdd()] as const,
      [
        impliedTyra,
        RecordChoice.MergeIntoExistingRecord({
          existing: sharedTyra,
          fieldsTaken: HashSet.make('gender'),
        }),
      ] as const,
    ].reduce(
      (plan, [fileSetRecord, choice]) =>
        ImportPlan.choose(plan, [RecordKeyed.keyOf(fileSetRecord)], choice),
      planOfFileSetRecords(fileSetRecords)
    )

    // Act
    const { plan: withChoicesCarriedOver } = carryChoicesOver({
      from,
      onto: planOfFileSetRecords(fileSetRecords),
    })

    // Assert
    expect(reviewerChoicesOf(withChoicesCarriedOver)).toEqual([
      ['a.har/tyra#placeholder', 'Merge into p-1 taking [gender]'],
      ['a.har/tyra', 'DontAdd'],
    ])
  })
})

describe('carryChoicesOver, the plan read again', () => {
  it('should keep the ids if saved as new and the differences memo of the plan read again', () => {
    // Arrange
    const firstKey = RecordKeyed.keyOf(first)
    const from = ImportPlan.choose(
      planOfFileSetRecords([first]),
      [firstKey],
      RecordChoice.SaveAsNewRecord()
    )
    const onto = planOf([first], (records) =>
      SERVER(records).map(({ record, searchResult }) => ({
        record,
        searchResult,
        serverRecordUnderDerivedId: Option.some(
          storedTyraUnder(IncomingRecord.provisionalIdOf(record).id)
        ),
      }))
    )

    // Act
    const { plan: withChoicesCarriedOver } = carryChoicesOver({ from, onto })

    // Assert
    expect({
      idsIfSavedAsNew: withChoicesCarriedOver.entries.map(PlanEntry.idIfSavedAsNew),
      areProvisionalIds: withChoicesCarriedOver.entries.map(
        (entry) =>
          PlanEntry.idIfSavedAsNew(entry) === IncomingRecord.provisionalIdOf(entry.record).id
      ),
      differencesMemo: withChoicesCarriedOver.differencesMemo === onto.differencesMemo,
    }).toEqual({
      idsIfSavedAsNew: onto.entries.map(PlanEntry.idIfSavedAsNew),
      areProvisionalIds: [false],
      differencesMemo: true,
    })
  })

  it('should not carry over a Save as new whose record the server now holds under its derived id, and name its key', () => {
    // Arrange — the prescription saved as new; read again, a write that got no answer has landed it
    const prescriptionKey = RecordKeyed.keyOf(prescription)
    const from = ImportPlan.choose(
      planOfFileSetRecords([first, prescription]),
      [RecordKeyed.keyOf(first), prescriptionKey],
      RecordChoice.SaveAsNewRecord()
    )
    const landed = stored({
      ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
      id: 'rx-1',
    })
    const onto = planOf([first, prescription], (records) =>
      SERVER(records).map(({ record, searchResult }) => ({
        record,
        searchResult,
        serverRecordUnderDerivedId: Option.some(
          Equal.equals(RecordKeyed.keyOf(record), prescriptionKey) ? landed : sharedTyra
        ),
      }))
    )

    // Act
    const { plan: withChoicesCarriedOver, keysOfChoicesNotCarriedOver } = carryChoicesOver({
      from,
      onto,
    })

    // Assert — Tyra's Save as new is carried over: the server record under her derived id was already an identity match
    expect({
      choices: reviewerChoicesOf(withChoicesCarriedOver),
      keysOfChoicesNotCarriedOver,
    }).toEqual({
      choices: [
        ['a.har/tyra', 'SaveAsNewRecord'],
        ['a.har/rx-1', null],
      ],
      keysOfChoicesNotCarriedOver: [prescriptionKey],
    })
  })

  it('should not carry over a Save as new whose record read again has a match it lacked, whatever its grade, and carry over one whose matches are those it had', () => {
    // Arrange — Dr. Brown saved as new over his one name match; read again, a second server record matches him, only possibly
    const drBrownKey = RecordKeyed.keyOf(drBrown)
    const from = ImportPlan.choose(
      planOfFileSetRecords([drBrown]),
      [drBrownKey],
      RecordChoice.SaveAsNewRecord()
    )
    const appeared = stored({
      resourceType: 'Practitioner',
      id: 'pr-2',
      name: [{ family: 'Brown' }],
    })
    const ontoWithNewMatch = planOf(
      [drBrown],
      serverHolding([[drBrownKey, fuzzyMatches([storedBrown, 'probable'], [appeared, 'possible'])]])
    )

    // Act
    const kept = {
      sameMatches: carryChoicesOver({ from, onto: planOfFileSetRecords([drBrown]) }),
      newMatch: carryChoicesOver({ from, onto: ontoWithNewMatch }),
    }

    // Assert
    expect({
      sameMatches: kept.sameMatches.keysOfChoicesNotCarriedOver,
      newMatch: kept.newMatch.keysOfChoicesNotCarriedOver,
    }).toEqual({ sameMatches: [], newMatch: [drBrownKey] })
  })

  it('should carry over a merge, and a Save as new, chosen for a record whose identity match is another person’s', () => {
    // Arrange — the server holds a prescription under each number, a stranger's
    const strangersOf = (number: string): FhirResourceWithId =>
      stored({
        ...prescriptionWire(number, { system: NAMES, value: 'Dr. Brown' }),
        id: `${number}-stranger`,
        subject: { type: 'Patient', identifier: { system: SOURCE, value: 'stranger' } },
      })
    const numbers = ['rx-1', 'rx-2']
    const prescriptions = numbers.map((number) =>
      fileSetRecordOf(
        detached(prescriptionWire(number, { system: NAMES, value: 'Dr. Brown' })),
        number
      )
    )
    const [mergedKey, savedAsNewKey] = prescriptions.map(RecordKeyed.keyOf)
    if (mergedKey === undefined || savedAsNewKey === undefined) throw new Error('Two records')
    const onto = planOf(
      prescriptions,
      serverHolding([
        [mergedKey, exactMatches(strangersOf('rx-1'))],
        [savedAsNewKey, exactMatches(strangersOf('rx-2'))],
      ])
    )
    const from = pipe(
      onto,
      (plan) =>
        ImportPlan.choose(plan, [mergedKey], RecordChoice.mergeTakingNoField(strangersOf('rx-1'))),
      (plan) => ImportPlan.choose(plan, [savedAsNewKey], RecordChoice.SaveAsNewRecord())
    )

    // Act
    const { plan, keysOfChoicesNotCarriedOver } = carryChoicesOver({ from, onto })

    // Assert
    expect({
      reasons: onto.entries.map(({ suggestion }) => suggestion.reason._tag),
      choices: reviewerChoicesOf(plan),
      keysOfChoicesNotCarriedOver,
    }).toEqual({
      reasons: ['MatchNotCertain', 'MatchNotCertain'],
      choices: [
        ['a.har/rx-1', 'Merge into rx-1-stranger taking []'],
        ['a.har/rx-2', 'SaveAsNewRecord'],
      ],
      keysOfChoicesNotCarriedOver: [],
    })
  })

  it('should not carry over a Save as new whose record only its edit names a patient of, and carry over one made with no edit or an edit that names none', () => {
    // Arrange — three results that name no patient saved as new: one given Tyra by an edit, one another code, one not edited
    const resultKeyed = (value: string): FileSetRecord.Type =>
      fileSetRecordOf(
        detached({ ...observationWire, identifier: [{ system: SOURCE, value }] }),
        value
      )
    const [givenTyra, recoded, unedited] = [
      resultKeyed('given-tyra'),
      resultKeyed('recoded'),
      resultKeyed('unedited'),
    ]
    const results = [givenTyra, recoded, unedited]
    const givenTyraKey = RecordKeyed.keyOf(givenTyra)
    const recodedKey = RecordKeyed.keyOf(recoded)
    const onTyra = stored({
      ...observationWire,
      id: 'o-1',
      subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
    })
    const withOtherCode = stored({
      ...observationWire,
      id: 'o-2',
      code: { text: 'Hemoglobin A1c' },
    })
    const from = ImportPlan.choose(
      pipe(
        planOf(results),
        (plan) => ImportPlan.setEdit(plan, givenTyraKey, Option.some(onTyra)),
        (plan) => ImportPlan.setEdit(plan, recodedKey, Option.some(withOtherCode))
      ),
      results.map(RecordKeyed.keyOf),
      RecordChoice.SaveAsNewRecord()
    )

    // Act
    const {
      plan: withChoicesCarriedOver,
      keysOfChoicesNotCarriedOver,
      keysOfEditsNotCarriedOver,
    } = carryChoicesOver({ from, onto: planOf(results) })

    // Assert
    expect({
      choices: reviewerChoicesOf(withChoicesCarriedOver),
      keysOfChoicesNotCarriedOver,
      keysOfEditsNotCarriedOver,
    }).toEqual({
      choices: [
        ['a.har/given-tyra', null],
        ['a.har/recoded', 'SaveAsNewRecord'],
        ['a.har/unedited', 'SaveAsNewRecord'],
      ],
      keysOfChoicesNotCarriedOver: [givenTyraKey],
      keysOfEditsNotCarriedOver: [givenTyraKey, recodedKey],
    })
  })
})

describe('carryChoicesOver, a combination into an incoming record', () => {
  it.each([
    { read: 'as it was', onto: () => planOf([fromLab, fromPharmacy]), isCarriedOver: true },
    {
      read: 'with the other record now on the server',
      onto: () =>
        planOf(
          [fromLab, fromPharmacy],
          serverHolding([[RecordKeyed.keyOf(fromLab), exactMatches(storedLabTyra)]])
        ),
      isCarriedOver: true,
    },
    {
      read: 'with its own record now on the server, where it goes',
      onto: () =>
        planOf(
          [fromLab, fromPharmacy],
          serverHolding([[RecordKeyed.keyOf(fromPharmacy), exactMatches(storedLabTyra)]])
        ),
      isCarriedOver: false,
    },
    {
      read: 'with a match by name it was never offered',
      onto: () =>
        planOf(
          [fromLab, fromPharmacy],
          serverHolding([
            [RecordKeyed.keyOf(fromPharmacy), fuzzyMatches([storedLabTyra, 'probable'])],
          ])
        ),
      isCarriedOver: false,
    },
    { read: 'without the other record', onto: () => planOf([fromPharmacy]), isCarriedOver: false },
  ])(
    'should carry it over, or name it not carried over, for a batch read again $read',
    ({ onto, isCarriedOver }) => {
      // Arrange — the pharmacy's Tyra combined into the lab's
      const from = withCombination(planOf([fromLab, fromPharmacy]), fromPharmacy, fromLab)

      // Act
      const { plan, keysOfChoicesNotCarriedOver } = carryChoicesOver({ from, onto: onto() })

      // Assert
      expect({
        chosen: entryIn(plan, fromPharmacy).chosen,
        keysOfChoicesNotCarriedOver,
      }).toEqual({
        chosen: isCarriedOver ? entryIn(from, fromPharmacy).chosen : Option.none(),
        keysOfChoicesNotCarriedOver: isCarriedOver ? [] : [RecordKeyed.keyOf(fromPharmacy)],
      })
    }
  )

  it('should not carry it over for a record whose identity match on the server, once evidently a stranger, may now be its own', () => {
    // Arrange — the server held the pharmacy's number for a Patient born another day, and now holds it for one born on Tyra's
    const strangerUnder = (birthDate: string): ReturnType<typeof stored> =>
      stored({ ...tyraWire('rx-tyra', { birthDate }, OTHER_SOURCE), id: 'stranger' })
    const holding = (birthDate: string): ImportPlan.Type =>
      planOf(
        [fromLab, fromPharmacy],
        serverHolding([[RecordKeyed.keyOf(fromPharmacy), exactMatches(strangerUnder(birthDate))]])
      )
    const from = withCombination(holding('1950-01-01'), fromPharmacy, fromLab)

    // Act
    const { plan, keysOfChoicesNotCarriedOver } = carryChoicesOver({
      from,
      onto: holding('1990-01-02'),
    })

    // Assert
    expect({ chosen: entryIn(plan, fromPharmacy).chosen, keysOfChoicesNotCarriedOver }).toEqual({
      chosen: Option.none(),
      keysOfChoicesNotCarriedOver: [RecordKeyed.keyOf(fromPharmacy)],
    })
  })

  it('should send the record kept combined wherever the other record goes as read again', () => {
    // Arrange — the pharmacy's Tyra combined into the lab's, and the server now holding the lab's
    const from = withCombination(planOf([fromLab, fromPharmacy]), fromPharmacy, fromLab)
    const onto = planOf(
      [fromLab, fromPharmacy],
      serverHolding([[RecordKeyed.keyOf(fromLab), exactMatches(storedLabTyra)]])
    )

    // Act
    const { plan } = carryChoicesOver({ from, onto })

    // Assert
    expect(
      [fromLab, fromPharmacy].map((fileSetRecord) =>
        PlanResolution.labelOf(resolvedOf(resolutionOf(plan), fileSetRecord))
      )
    ).toEqual(['Update', 'Update'])
  })
})

describe('carryChoicesOver properties', () => {
  it('should change nothing when a plan whose merges take only their differences is kept on itself', () => {
    fc.assert(
      fc.property(consistentPlanArbitrary, (plan) => {
        // Act
        const { plan: withChoicesCarriedOver } = carryChoicesOver({ from: plan, onto: plan })

        // Assert
        expect(reviewerChoicesOf(withChoicesCarriedOver)).toEqual(reviewerChoicesOf(plan))
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should leave every kept merge taking only fields that differ in the plan returned', () => {
    fc.assert(
      fc.property(
        reviewedPlanArbitrary,
        readAgainFileSetRecordsArbitrary,
        (from, fileSetRecords) => {
          // Act
          const { plan: withChoicesCarriedOver } = carryChoicesOver({
            from,
            onto: planOfFileSetRecords(fileSetRecords),
          })

          // Assert
          const fieldsNotDiffering = Arr.filterMap(withChoicesCarriedOver.entries, (entry) =>
            entry.chosen.pipe(
              Option.filter(RecordChoice.is('MergeIntoExistingRecord')),
              Option.map(({ existing, fieldsTaken }) => [
                ...HashSet.difference(
                  fieldsTaken,
                  differingFieldsOf(withChoicesCarriedOver, entry, existing)
                ),
              ])
            )
          ).flat()
          expect(fieldsNotDiffering).toEqual([])
        }
      ),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should keep the entries of the plan read again and their suggestions, keep a choice only where the plan the choices were made on has one, and name the keys no longer in the plan', () => {
    fc.assert(
      fc.property(
        reviewedPlanArbitrary,
        readAgainFileSetRecordsArbitrary,
        (from, fileSetRecords) => {
          // Arrange
          const onto = planOfFileSetRecords(fileSetRecords)

          // Act
          const { plan: withChoicesCarriedOver, keysOfChoicesNotCarriedOver } = carryChoicesOver({
            from,
            onto,
          })

          // Assert
          expect(keysOfChoicesNotCarriedOver).toEqual(
            from.entries
              .filter(
                ({ record, chosen }) =>
                  Option.isSome(chosen) &&
                  Option.isNone(ImportPlan.get(onto, RecordKeyed.keyOf(record)))
              )
              .map(RecordKeyed.keyOf)
          )
          const chosenInFrom = (entry: PlanEntry.Type): boolean =>
            Option.exists(ImportPlan.get(from, RecordKeyed.keyOf(entry)), ({ chosen }) =>
              Option.isSome(chosen)
            )
          expect({
            entries: withChoicesCarriedOver.entries.map(({ record, suggestion }) => ({
              key: RecordKeyed.keyOf(record),
              suggestion,
            })),
            chosen: withChoicesCarriedOver.entries.map((entry) => Option.isSome(entry.chosen)),
          }).toEqual({
            entries: onto.entries.map(({ record, suggestion }) => ({
              key: RecordKeyed.keyOf(record),
              suggestion,
            })),
            chosen: onto.entries.map(chosenInFrom),
          })
        }
      ),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should keep whether each entry is changed when the choices are carried over onto the batch read again under the same settings', () => {
    fc.assert(
      fc.property(consistentPlanArbitrary, (plan) => {
        // Act
        const { plan: withChoicesCarriedOver } = carryChoicesOver({
          from: plan,
          onto: planOfFileSetRecords(FILE_SET_RECORDS_AND_READ_AGAIN.map(([asRead]) => asRead)),
        })

        // Assert
        expect(withChoicesCarriedOver.entries.map(RecordReviewed.isChanged)).toEqual(
          plan.entries.map(RecordReviewed.isChanged)
        )
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should keep whether an entry is changed when its suggestion did not change and its choice is not a merge', () => {
    fc.assert(
      fc.property(
        reviewedPlanArbitrary,
        readAgainFileSetRecordsArbitrary,
        (from, fileSetRecords) => {
          // Act
          const { plan: withChoicesCarriedOver } = carryChoicesOver({
            from,
            onto: planOfFileSetRecords(fileSetRecords),
          })

          // Assert
          const changedBeforeAndAfter = Arr.filterMap(withChoicesCarriedOver.entries, (entry) =>
            ImportPlan.get(from, RecordKeyed.keyOf(entry)).pipe(
              Option.filter(
                (before) =>
                  sameSuggestion(before, entry) &&
                  !Option.exists(before.chosen, RecordChoice.is('MergeIntoExistingRecord'))
              ),
              Option.map((before) => [
                RecordReviewed.isChanged(before),
                RecordReviewed.isChanged(entry),
              ])
            )
          )
          expect(changedBeforeAndAfter.filter(([before, after]) => before !== after)).toEqual([])
        }
      ),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })
})
