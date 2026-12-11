import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, HashSet, Option } from 'effect'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import {
  RecordWithCandidates,
  ImportPlan,
  PlanEntry,
  RecordChoice,
  IncomingRecord,
  PlacedResource,
} from '../domain/index.ts'
import { RecordsWithCandidates } from '../planning/index.ts'
import {
  candidate,
  copyOf,
  countingMinter,
  detached,
  drBrown,
  serverHolding,
  OTHER_SOURCE,
  prescription,
  prescriptionWire,
  NAMES,
  SOURCE,
  stored,
  storedBrown,
  tyraWire,
} from '../testing/import-plan.test-helpers.ts'
import { planOf, resolutionOf, resolvedOf } from '../testing/resolve-plan.test-helpers.ts'
import { keepChoices } from './keep-choices.ts'
import { possibleMergeIntoPicked } from './possible-merges.ts'

/**
 * Covers the reviewer's choices on one plan of a batch kept on a plan of the
 * same batch read again: only choices are kept, by record key, a merge
 * keeping only the fields that still differ, in merge order.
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
const first = copyOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra', 'a.har')
/** {@link first} read again stating no gender. */
const firstWithoutGender = copyOf(detached(tyraWire('tyra')), 'tyra', 'a.har')

/**
 * The placeholder Tyra a reference in `a.har` names, keyed in the third
 * source and stating her gender as {@link first} does; first in plan
 * order, last in merge order.
 */
const placeholderTyra = copyOf(
  detached(tyraWire('tyra-at-third', { gender: 'female' }, THIRD_SOURCE)),
  'tyra#placeholder',
  'a.har',
  { isPlaceholder: true }
)

/** Tyra from `b.pdf`, keyed in the other source and stating her gender as male. */
const second = copyOf(
  detached(tyraWire('tyra-at-other', { gender: 'male' }, OTHER_SOURCE)),
  'tyra',
  'b.pdf'
)
/** {@link second} read again stating her gender as female. */
const secondAsFemale = copyOf(
  detached(tyraWire('tyra-at-other', { gender: 'female' }, OTHER_SOURCE)),
  'tyra',
  'b.pdf'
)

/** {@link prescription} read again, stopped. */
const stoppedPrescription = copyOf(
  detached({
    ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
    status: 'stopped',
  }),
  'rx-1',
  'a.har'
)

/** Each copy of the batch beside the copy a read under other settings may give for it instead. */
const COPIES_AND_READ_AGAIN: readonly (readonly [PlacedResource.Type, PlacedResource.Type])[] = [
  [placeholderTyra, placeholderTyra],
  [first, firstWithoutGender],
  [prescription, stoppedPrescription],
  [second, secondAsFemale],
  [drBrown, drBrown],
]

/** What the server holds of the batch: each Tyra by identifier as the shared Tyra, Dr. Brown by name. */
const SERVER = serverHolding([
  ...[placeholderTyra, first, second].map(
    (copy) =>
      [PlacedResource.recordKeyOf(copy), [candidate(sharedTyra, 'certain', 'identifier')]] as const
  ),
  [PlacedResource.recordKeyOf(drBrown), [candidate(storedBrown, 'probable', 'name')]],
])

/** The plan of `copies` as `planImport` suggests it against {@link SERVER}. */
const planOfCopies = (copies: readonly PlacedResource.Type[]): ImportPlan.Type =>
  planOf(copies, SERVER)

/** A choice as text a test can compare whole: its tag, a merge's existing record and its fields in order. */
const choiceText = (choice: RecordChoice.Type): string =>
  RecordChoice.is('MergeIntoExistingRecord')(choice)
    ? `Merge into ${choice.existing.id} taking [${[...choice.fieldsTaken].toSorted().join(', ')}]`
    : choice._tag

/** Each record of `plan` by its first copy's importer-assigned key beside the reviewer's choice as text, `null` for none. */
const reviewerChoicesOf = (plan: ImportPlan.Type): readonly (readonly [string, string | null])[] =>
  plan.entries.map(({ record, chosen }) => [
    Arr.headNonEmpty(record.importerAssignedKeys),
    Option.getOrNull(Option.map(chosen, choiceText)),
  ])

/** The entry of `copy`'s record in `plan`. */
const entryOfCopy = (plan: ImportPlan.Type, copy: PlacedResource.Type): PlanEntry.Type =>
  Option.getOrThrow(ImportPlan.get(plan, PlacedResource.recordKeyOf(copy)))

/** The fields `entry`, an entry of `plan`, differs from `existing` on there. */
const differingFieldsOf = (
  plan: ImportPlan.Type,
  entry: PlanEntry.Type,
  existing: FhirResourceWithId
): HashSet.HashSet<string> =>
  HashSet.fromIterable(
    Option.getOrThrow(possibleMergeIntoPicked(plan, entry.record.key, existing)).differences.map(
      ({ field }) => field
    )
  )

const FIELDS = ['gender', 'birthDate', 'name', 'status'] as const

/** A choice a reviewer can make of any record, with any fields taken. */
const anyChoiceArbitrary: fc.Arbitrary<RecordChoice.Type> = fc.oneof(
  fc.constant(RecordChoice.SaveAsNewRecord()),
  fc.constant(RecordChoice.DontAdd()),
  fc
    .record({
      existing: fc.constantFrom(sharedTyra, storedBrown),
      fieldsTaken: fc.subarray([...FIELDS]),
    })
    .map(({ existing, fieldsTaken }) =>
      RecordChoice.MergeIntoExistingRecord({
        existing,
        fieldsTaken: HashSet.fromIterable(fieldsTaken),
      })
    )
)

/** The copies of a batch read again: each copy left out, kept, or read as its other copy. */
const readAgainCopiesArbitrary: fc.Arbitrary<readonly PlacedResource.Type[]> = fc
  .tuple(
    ...COPIES_AND_READ_AGAIN.map(([asRead, asReadAgain]) =>
      fc.constantFrom<readonly PlacedResource.Type[]>([], [asRead], [asReadAgain])
    )
  )
  .map((copies) => copies.flat())

/** The batch's plan with the reviewer's choices, `null` for none, laid on its entries in plan order. */
const reviewedPlanArbitrary: fc.Arbitrary<ImportPlan.Type> = fc
  .array(fc.option(anyChoiceArbitrary, { nil: null }), {
    minLength: COPIES_AND_READ_AGAIN.length,
    maxLength: COPIES_AND_READ_AGAIN.length,
  })
  .map((choices) => {
    const suggested = planOfCopies(COPIES_AND_READ_AGAIN.map(([asRead]) => asRead))
    return suggested.entries.reduce(
      (reviewed, { record }, index) =>
        Option.match(Option.fromNullable(choices[index]), {
          onNone: () => reviewed,
          onSome: (choice) => ImportPlan.choose(reviewed, [record.key], choice),
        }),
      suggested
    )
  })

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
    possibleMergeIntoPicked(plan, entry.record.key, existing)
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
    { minLength: COPIES_AND_READ_AGAIN.length, maxLength: COPIES_AND_READ_AGAIN.length }
  )
  .map((picks) => {
    const suggested = planOfCopies(COPIES_AND_READ_AGAIN.map(([asRead]) => asRead))
    return IncomingRecord.inMergeOrder(suggested.entries, ({ record }) => record).reduce(
      (reviewed, entry, index) => {
        const { pick, existing } = picks[index] ?? { pick: 'None', existing: sharedTyra }
        return Option.match(choiceOfPick(reviewed, entry, existing, pick), {
          onNone: () => reviewed,
          onSome: (choice) => ImportPlan.choose(reviewed, [entry.record.key], choice),
        })
      },
      suggested
    )
  })

/** Whether two entries' suggestions are one: the same reason and an equivalent choice, or none. */
const sameSuggestion = (left: PlanEntry.Type, right: PlanEntry.Type): boolean =>
  left.suggestion.reason._tag === right.suggestion.reason._tag &&
  Option.getEquivalence(RecordChoice.equivalence)(left.suggestion.choice, right.suggestion.choice)

describe('keepChoices', () => {
  it('should keep an entry’s Don’t add and a merge’s fields that still differ', () => {
    // Arrange
    const from = ImportPlan.choose(
      ImportPlan.choose(
        planOfCopies([first, prescription]),
        [PlacedResource.recordKeyOf(prescription)],
        RecordChoice.DontAdd()
      ),
      [PlacedResource.recordKeyOf(first)],
      RecordChoice.MergeIntoExistingRecord({
        existing: sharedTyra,
        fieldsTaken: HashSet.make('gender'),
      })
    )

    // Act
    const { plan: withChoicesKept } = keepChoices({
      from,
      onto: planOfCopies([first, stoppedPrescription]),
    })

    // Assert
    expect(reviewerChoicesOf(withChoicesKept)).toEqual([
      ['a.har/tyra', 'Merge into p-1 taking [gender]'],
      ['a.har/rx-1', 'DontAdd'],
    ])
  })

  it('should drop a merge’s field that no longer differs, so the update becomes a link', () => {
    // Arrange
    const from = ImportPlan.choose(
      planOfCopies([first]),
      [PlacedResource.recordKeyOf(first)],
      RecordChoice.MergeIntoExistingRecord({
        existing: sharedTyra,
        fieldsTaken: HashSet.make('gender'),
      })
    )

    // Act
    const { plan: withChoicesKept } = keepChoices({
      from,
      onto: planOfCopies([firstWithoutGender]),
    })

    // Assert
    expect({
      choices: reviewerChoicesOf(withChoicesKept),
      label: resolvedOf(resolutionOf(withChoicesKept), firstWithoutGender).label,
    }).toEqual({
      choices: [['a.har/tyra', 'Merge into p-1 taking []']],
      label: 'LinkToExisting',
    })
  })

  it('should name the key of a choice whose record is no longer in the plan read again, and keep a new entry’s suggestion', () => {
    // Arrange
    const from = ImportPlan.choose(
      planOfCopies([first, prescription]),
      [PlacedResource.recordKeyOf(prescription)],
      RecordChoice.DontAdd()
    )

    // Act
    const { plan: withChoicesKept, keysNoLongerInPlan } = keepChoices({
      from,
      onto: planOfCopies([first, second]),
    })

    // Assert
    expect({ choices: reviewerChoicesOf(withChoicesKept), keysNoLongerInPlan }).toEqual({
      choices: [
        ['a.har/tyra', null],
        ['b.pdf/tyra', null],
      ],
      keysNoLongerInPlan: [PlacedResource.recordKeyOf(prescription)],
    })
  })

  it('should keep no edit, and name the key of each record edited, in the plan read again or not, in the order of the plan they were made on', () => {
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
        planOfCopies([first, prescription]),
        PlacedResource.recordKeyOf(prescription),
        prescriptionEdited
      ),
      PlacedResource.recordKeyOf(first),
      tyraEdited
    )

    // Act
    const { plan: withChoicesKept, keysOfEditsNotKept } = keepChoices({
      from,
      onto: planOfCopies([first, second]),
    })

    // Assert
    expect({
      edits: withChoicesKept.entries.map(({ edit }) => edit),
      keysOfEditsNotKept,
    }).toEqual({
      edits: [Option.none(), Option.none()],
      keysOfEditsNotKept: [
        PlacedResource.recordKeyOf(first),
        PlacedResource.recordKeyOf(prescription),
      ],
    })
  })

  it('should name a choice whose record’s key changed when read again, as a setting that changes its identifier does', () => {
    // Arrange — Tyra read again under another identifier: another record
    const tyraUnderOtherKey = copyOf(
      detached(tyraWire('tyra-under-another-card', { gender: 'female' })),
      'tyra',
      'a.har'
    )
    const from = ImportPlan.choose(
      planOfCopies([first, prescription]),
      [PlacedResource.recordKeyOf(first), PlacedResource.recordKeyOf(prescription)],
      RecordChoice.DontAdd()
    )

    // Act
    const { plan: withChoicesKept, keysNoLongerInPlan } = keepChoices({
      from,
      onto: planOfCopies([tyraUnderOtherKey, prescription]),
    })

    // Assert
    expect({ choices: reviewerChoicesOf(withChoicesKept), keysNoLongerInPlan }).toEqual({
      choices: [
        ['a.har/tyra', null],
        ['a.har/rx-1', 'DontAdd'],
      ],
      keysNoLongerInPlan: [PlacedResource.recordKeyOf(first)],
    })
  })

  it('should keep the references between the records of the plan read again, not those of the plan the choices came from', () => {
    // Arrange — read again, Tyra carries another identifier, so the prescription's reference to her points outside the import
    const tyraUnderOtherKey = copyOf(detached(tyraWire('tyra-under-another-card')), 'tyra', 'a.har')
    const from = ImportPlan.choose(
      planOfCopies([first, prescription]),
      [PlacedResource.recordKeyOf(prescription)],
      RecordChoice.DontAdd()
    )
    const onto = planOfCopies([tyraUnderOtherKey, prescription])

    // Act
    const { plan: withChoicesKept } = keepChoices({ from, onto })

    // Assert
    expect({
      holdsOntosReferences: withChoicesKept.recordReferences === onto.recordReferences,
      external: withChoicesKept.recordReferences.external.map(
        ({ identifier: [{ value }] }) => value
      ),
    }).toEqual({ holdsOntosReferences: true, external: ['tyra', 'Dr. Brown'] })
  })

  it('should merge into the server record as the plan read again found it, measuring its differences against it', () => {
    // Arrange — the shared Tyra stored again with the gender the import gives
    const sharedTyraNow = stored({ ...sharedTyraWire, gender: 'female' })
    const from = ImportPlan.choose(
      planOfCopies([first]),
      [PlacedResource.recordKeyOf(first)],
      RecordChoice.MergeIntoExistingRecord({
        existing: sharedTyra,
        fieldsTaken: HashSet.make('gender'),
      })
    )
    const onto = planOf(
      [first],
      serverHolding([
        [PlacedResource.recordKeyOf(first), [candidate(sharedTyraNow, 'certain', 'identifier')]],
      ])
    )

    // Act
    const { plan: withChoicesKept } = keepChoices({ from, onto })

    // Assert — the stored resource as read again, its gender no longer a difference
    const chosen = entryOfCopy(withChoicesKept, first).chosen.pipe(
      Option.filter(RecordChoice.is('MergeIntoExistingRecord'))
    )
    expect({
      choice: Option.map(chosen, choiceText),
      isTheResourceReadAgain: Option.exists(chosen, ({ existing }) => existing === sharedTyraNow),
    }).toEqual({ choice: Option.some('Merge into p-1 taking []'), isTheResourceReadAgain: true })
  })

  it('should keep the reviewer’s own server record when the plan read again does not list it', () => {
    // Arrange — a stored Tyra the reviewer picked by hand, no search lists
    const pickedByHand = stored({ ...tyraWire('tyra'), id: 'p-9' })
    const from = ImportPlan.choose(
      planOfCopies([first]),
      [PlacedResource.recordKeyOf(first)],
      RecordChoice.MergeIntoExistingRecord({
        existing: pickedByHand,
        fieldsTaken: HashSet.make('gender'),
      })
    )

    // Act
    const { plan: withChoicesKept } = keepChoices({ from, onto: planOfCopies([first]) })

    // Assert — still hers, a ChosenByReviewer existing record, the gender still a gap it fills
    const entry = entryOfCopy(withChoicesKept, first)
    expect({
      choice: Option.map(entry.chosen, choiceText),
      knownBy: PlanEntry.existingRecordsOf(entry).map(
        ({ resource, knownBy }) => [resource.id, knownBy._tag] as const
      ),
    }).toEqual({
      choice: Option.some('Merge into p-9 taking [gender]'),
      knownBy: [
        ['p-1', 'FoundBySearch'],
        ['p-9', 'ChosenByReviewer'],
      ],
    })
  })

  it('should measure a merge after the choices before it in merge order are kept', () => {
    // Arrange — the placeholder Tyra, ahead of the first in plan order and after
    // it in merge order, takes the gender the first, not added, leaves a gap
    // for; measured before the first's Don't add is kept, the first's
    // suggestion would have filled it with the same value
    const copies = [placeholderTyra, first]
    const from = [
      [first, RecordChoice.DontAdd()] as const,
      [
        placeholderTyra,
        RecordChoice.MergeIntoExistingRecord({
          existing: sharedTyra,
          fieldsTaken: HashSet.make('gender'),
        }),
      ] as const,
    ].reduce(
      (plan, [copy, choice]) => ImportPlan.choose(plan, [PlacedResource.recordKeyOf(copy)], choice),
      planOfCopies(copies)
    )

    // Act
    const { plan: withChoicesKept } = keepChoices({ from, onto: planOfCopies(copies) })

    // Assert
    expect(reviewerChoicesOf(withChoicesKept)).toEqual([
      ['a.har/tyra#placeholder', 'Merge into p-1 taking [gender]'],
      ['a.har/tyra', 'DontAdd'],
    ])
  })
})

describe('keepChoices, the plan read again', () => {
  it('should keep the ids if saved as new and the differences memo of the plan read again', () => {
    // Arrange
    const firstKey = PlacedResource.recordKeyOf(first)
    const from = ImportPlan.choose(
      planOfCopies([first]),
      [firstKey],
      RecordChoice.SaveAsNewRecord()
    )
    const onto = planOf([first], (records, externalReferences) => {
      const recordsWithCandidates = SERVER(records, externalReferences)
      const mintId = countingMinter()
      return RecordsWithCandidates.make({
        ...recordsWithCandidates,
        records: recordsWithCandidates.records.map((recordWithCandidates) =>
          RecordWithCandidates.make(mintId, {
            ...recordWithCandidates,
            serverRecordUnderDerivedId: Option.some(sharedTyra),
          })
        ),
      })
    })

    // Act
    const { plan: withChoicesKept } = keepChoices({ from, onto })

    // Assert
    expect({
      idsIfSavedAsNew: withChoicesKept.entries.map(({ idIfSavedAsNew }) => idIfSavedAsNew),
      differencesMemo: withChoicesKept.differencesMemo === onto.differencesMemo,
    }).toEqual({ idsIfSavedAsNew: ['minted-1'], differencesMemo: true })
  })
})

describe('keepChoices properties', () => {
  it('should change nothing when a plan whose merges take only their differences is kept on itself', () => {
    fc.assert(
      fc.property(consistentPlanArbitrary, (plan) => {
        // Act
        const { plan: withChoicesKept } = keepChoices({ from: plan, onto: plan })

        // Assert
        expect(reviewerChoicesOf(withChoicesKept)).toEqual(reviewerChoicesOf(plan))
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should leave every kept merge taking only fields that differ in the plan returned', () => {
    fc.assert(
      fc.property(reviewedPlanArbitrary, readAgainCopiesArbitrary, (from, copies) => {
        // Act
        const { plan: withChoicesKept } = keepChoices({ from, onto: planOfCopies(copies) })

        // Assert
        const fieldsNotDiffering = Arr.filterMap(withChoicesKept.entries, (entry) =>
          entry.chosen.pipe(
            Option.filter(RecordChoice.is('MergeIntoExistingRecord')),
            Option.map(({ existing, fieldsTaken }) => [
              ...HashSet.difference(
                fieldsTaken,
                differingFieldsOf(withChoicesKept, entry, existing)
              ),
            ])
          )
        ).flat()
        expect(fieldsNotDiffering).toEqual([])
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should keep the entries of the plan read again and their suggestions, keep a choice only where the plan the choices were made on has one, and name the keys no longer in the plan', () => {
    fc.assert(
      fc.property(reviewedPlanArbitrary, readAgainCopiesArbitrary, (from, copies) => {
        // Arrange
        const onto = planOfCopies(copies)

        // Act
        const { plan: withChoicesKept, keysNoLongerInPlan } = keepChoices({ from, onto })

        // Assert
        expect(keysNoLongerInPlan).toEqual(
          from.entries
            .filter(
              ({ record, chosen }) =>
                Option.isSome(chosen) && Option.isNone(ImportPlan.get(onto, record.key))
            )
            .map(({ record }) => record.key)
        )
        const chosenInFrom = (entry: PlanEntry.Type): boolean =>
          Option.exists(ImportPlan.get(from, entry.record.key), ({ chosen }) =>
            Option.isSome(chosen)
          )
        expect({
          entries: withChoicesKept.entries.map(({ record, suggestion }) => ({
            key: record.key,
            suggestion,
          })),
          chosen: withChoicesKept.entries.map((entry) => Option.isSome(entry.chosen)),
        }).toEqual({
          entries: onto.entries.map(({ record, suggestion }) => ({ key: record.key, suggestion })),
          chosen: onto.entries.map(chosenInFrom),
        })
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should keep whether each entry is changed when the choices are kept on the batch read again under the same settings', () => {
    fc.assert(
      fc.property(consistentPlanArbitrary, (plan) => {
        // Act
        const { plan: withChoicesKept } = keepChoices({
          from: plan,
          onto: planOfCopies(COPIES_AND_READ_AGAIN.map(([asRead]) => asRead)),
        })

        // Assert
        expect(withChoicesKept.entries.map(PlanEntry.isChanged)).toEqual(
          plan.entries.map(PlanEntry.isChanged)
        )
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should keep whether an entry is changed when its suggestion did not change and its choice is not a merge', () => {
    fc.assert(
      fc.property(reviewedPlanArbitrary, readAgainCopiesArbitrary, (from, copies) => {
        // Act
        const { plan: withChoicesKept } = keepChoices({ from, onto: planOfCopies(copies) })

        // Assert
        const changedBeforeAndAfter = Arr.filterMap(withChoicesKept.entries, (entry) =>
          ImportPlan.get(from, entry.record.key).pipe(
            Option.filter(
              (before) =>
                sameSuggestion(before, entry) &&
                !Option.exists(before.chosen, RecordChoice.is('MergeIntoExistingRecord'))
            ),
            Option.map((before) => [PlanEntry.isChanged(before), PlanEntry.isChanged(entry)])
          )
        )
        expect(changedBeforeAndAfter.filter(([before, after]) => before !== after)).toEqual([])
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })
})
