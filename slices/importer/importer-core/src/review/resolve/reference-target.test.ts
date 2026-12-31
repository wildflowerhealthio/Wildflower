import { DecodedResource } from '@wildflowerhealthio/importer-fundamentals'
import { DateTime, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { type FileSetRecord, ImportPlan, RecordChoice, RecordKeyed } from '../../domain/index.ts'
import {
  entryIn,
  fromLab,
  fromPharmacy,
  labResult,
  pharmacyIntoLab,
  storedTyra as storedLabTyra,
  withCombination,
} from '../../testing/combined-records.test-helpers.ts'
import {
  drBrown,
  fuzzyMatches,
  prescription,
  serverHolding,
  storedBrown,
  storedTyra,
  tyraA as tyra,
} from '../../testing/import-plan.test-helpers.ts'
import { planOf, planWith } from '../../testing/resolve-plan.test-helpers.ts'
import * as ReferenceTarget from './reference-target.ts'

/**
 * Covers a record's target: the case each choice gives, and when two
 * targets say the same thing.
 */

/** The instant a stub's name for a person is judged at. */
const NOW = DateTime.unsafeMake('2026-01-01T00:00:00Z')

/** The target of `fileSetRecord`'s record in `plan`, at {@link NOW}. */
const targetIn = (plan: ImportPlan.Type, fileSetRecord: FileSetRecord.Type): ReferenceTarget.Type =>
  ReferenceTarget.of(
    NOW,
    plan,
    Option.getOrThrow(ImportPlan.get(plan, RecordKeyed.keyOf(fileSetRecord)))
  )

describe('ReferenceTarget.of', () => {
  it('should be a literal to the record under its own id when it is saved as new', () => {
    // Arrange
    const plan = planWith([tyra], [[tyra, RecordChoice.SaveAsNewRecord()]])

    // Act
    const target = targetIn(plan, tyra)

    // Assert
    expect(target).toEqual(
      ReferenceTarget.Literal({ literalReference: `Patient/${tyra.provisionalId.id}` })
    )
  })

  it('should be a literal to the server record the record merges into', () => {
    // Arrange
    const mergeIntoStoredTyra = RecordChoice.MergeIntoExistingRecord({
      existing: storedTyra,
      fieldsTaken: HashSet.empty(),
    })
    const plan = planWith([tyra], [[tyra, mergeIntoStoredTyra]])

    // Act
    const target = targetIn(plan, tyra)

    // Assert
    expect(target).toEqual(ReferenceTarget.Literal({ literalReference: 'Patient/p-1' }))
  })

  it('should be a stub by the record’s type, key identifier and name when it is not added', () => {
    // Arrange
    const plan = planWith([tyra], [[tyra, RecordChoice.DontAdd()]])

    // Act
    const target = targetIn(plan, tyra)

    // Assert
    expect(target).toEqual(
      ReferenceTarget.Stub({
        resourceType: 'Patient',
        keyIdentifier: DecodedResource.keyIdentifierOf(tyra.resource),
        display: Option.some('Tyra Ashford'),
      })
    )
  })

  it('should leave a reference as it is when the record has no choice', () => {
    // Arrange
    const twoLookAlikes = serverHolding([
      [
        RecordKeyed.keyOf(drBrown),
        fuzzyMatches([storedBrown, 'probable'], [{ ...storedBrown, id: 'pr-2' }, 'probable']),
      ],
    ])
    const plan = planWith([prescription, drBrown], [], twoLookAlikes)

    // Act
    const target = targetIn(plan, drBrown)

    // Assert
    expect(target).toEqual(ReferenceTarget.AsIs())
  })
})

describe('ReferenceTarget.of, a record combined into an incoming record', () => {
  it.each([
    {
      terminal: 'is saved as new',
      choice: RecordChoice.SaveAsNewRecord(),
      target: () =>
        ReferenceTarget.Literal({ literalReference: `Patient/${fromLab.provisionalId.id}` }),
    },
    {
      terminal: 'merges into a server record',
      choice: RecordChoice.mergeTakingNoField(storedLabTyra),
      target: () => ReferenceTarget.Literal({ literalReference: 'Patient/p-1' }),
    },
    {
      terminal: 'is not added, on its own stub',
      choice: RecordChoice.DontAdd(),
      target: () => ReferenceTarget.stubOf(NOW, entryIn(pharmacyIntoLab(), fromPharmacy)),
    },
  ])(
    'should land where the terminal record lands when that one $terminal',
    ({ choice, target }) => {
      // Arrange
      const plan = ImportPlan.choose(pharmacyIntoLab(), [RecordKeyed.keyOf(fromLab)], choice)

      // Act
      const landsOn = targetIn(plan, fromPharmacy)

      // Assert
      expect(landsOn).toEqual(target())
    }
  )

  it('should leave a reference as it is while nothing is decided for the terminal record', () => {
    // Arrange — the lab's Tyra asked of the reviewer
    const plan = withCombination(
      planOf(
        [fromLab, fromPharmacy],
        serverHolding([[RecordKeyed.keyOf(fromLab), fuzzyMatches([storedLabTyra, 'possible'])]])
      ),
      fromPharmacy,
      fromLab
    )

    // Act
    const landsOn = targetIn(plan, fromPharmacy)

    // Assert
    expect(landsOn).toEqual(ReferenceTarget.AsIs())
  })
})

describe('ReferenceTarget.landsElsewhere', () => {
  /** Whether a reference to `fileSetRecord`'s record lands elsewhere from `before` to `after`. */
  const landsElsewhereFor = (
    fileSetRecord: FileSetRecord.Type,
    before: ImportPlan.Type,
    after: ImportPlan.Type
  ): boolean =>
    ReferenceTarget.landsElsewhere({
      now: NOW,
      before: { plan: before, entry: entryIn(before, fileSetRecord) },
      after: { plan: after, entry: entryIn(after, fileSetRecord) },
    })

  it('should land a record combined in elsewhere when the terminal record does, its own entry the same object', () => {
    // Arrange
    const before = pharmacyIntoLab()
    const after = ImportPlan.choose(before, [RecordKeyed.keyOf(fromLab)], RecordChoice.DontAdd())

    // Act
    const elsewhere = [fromLab, fromPharmacy, labResult].map((fileSetRecord) =>
      landsElsewhereFor(fileSetRecord, before, after)
    )

    // Assert
    expect({
      elsewhere,
      isSameEntry: entryIn(before, fromPharmacy) === entryIn(after, fromPharmacy),
    }).toEqual({ elsewhere: [true, true, false], isSameEntry: true })
  })

  it('should land a record elsewhere once it is combined into another, and not when the terminal record is only edited', () => {
    // Arrange
    const suggested = planOf([fromLab, fromPharmacy])
    const combined = withCombination(suggested, fromPharmacy, fromLab)
    const edited = ImportPlan.setEdit(
      combined,
      RecordKeyed.keyOf(fromLab),
      Option.some(fromLab.resource)
    )

    // Act
    const elsewhere = [
      landsElsewhereFor(fromPharmacy, suggested, combined),
      landsElsewhereFor(fromPharmacy, combined, edited),
      landsElsewhereFor(fromLab, combined, edited),
    ]

    // Assert
    expect(elsewhere).toEqual([true, false, false])
  })
})

describe('ReferenceTarget.stubOf', () => {
  it('should be the stub a record lands on once it is not added, whatever its choice now', () => {
    // Arrange
    const notAdded = planWith([tyra], [[tyra, RecordChoice.DontAdd()]])
    const savedAsNew = planWith([tyra], [[tyra, RecordChoice.SaveAsNewRecord()]])

    // Act
    const stub = ReferenceTarget.stubOf(
      NOW,
      Option.getOrThrow(ImportPlan.get(savedAsNew, RecordKeyed.keyOf(tyra)))
    )

    // Assert
    expect(stub).toEqual(targetIn(notAdded, tyra))
  })
})

describe('ReferenceTarget.equivalence', () => {
  it('should hold two targets one when they say the same thing: a literal by its text, a stub by every part, as it is by its case', () => {
    // Arrange
    const keyIdentifier = DecodedResource.keyIdentifierOf(tyra.resource)
    const tyraStub = (display: string): ReferenceTarget.Type =>
      ReferenceTarget.Stub({
        resourceType: 'Patient',
        keyIdentifier,
        display: Option.some(display),
      })
    const pairs: readonly (readonly [ReferenceTarget.Type, ReferenceTarget.Type])[] = [
      [
        ReferenceTarget.Literal({ literalReference: 'Patient/p-1' }),
        ReferenceTarget.Literal({ literalReference: 'Patient/p-1' }),
      ],
      [
        ReferenceTarget.Literal({ literalReference: 'Patient/p-1' }),
        ReferenceTarget.Literal({ literalReference: 'Practitioner/p-1' }),
      ],
      [tyraStub('Tyra Ashford'), tyraStub('Tyra Ashford')],
      [tyraStub('Tyra Ashford'), tyraStub('T. Ashford')],
      [
        tyraStub('Tyra Ashford'),
        ReferenceTarget.Stub({
          resourceType: 'Practitioner',
          keyIdentifier,
          display: Option.some('Tyra Ashford'),
        }),
      ],
      [ReferenceTarget.Literal({ literalReference: 'Patient/p-1' }), tyraStub('Tyra Ashford')],
      [ReferenceTarget.AsIs(), ReferenceTarget.AsIs()],
      [ReferenceTarget.AsIs(), tyraStub('Tyra Ashford')],
    ]

    // Act
    const areOne = pairs.map(([left, right]) => ReferenceTarget.equivalence(left, right))

    // Assert
    expect(areOne).toEqual([true, false, true, false, false, false, true, false])
  })
})
