import { encodedFieldsOf, IdentifierUnion } from '@wildflowerhealthio/fhir-r4/clients'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type FhirResourceWithId,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, HashSet, Option, Record, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  detached,
  OTHER_SOURCE,
  SOURCE,
  stored,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import * as Contribution from './contribution.ts'
import * as ContributionsMemo from './contributions-memo.ts'
import * as MergeSequence from './merge-sequence.ts'

/**
 * Covers an existing record with the contributions of the import's records
 * applied, in order, an edit among them; and applied one contribution at a
 * time, alone or through a contributions memo, against the whole sequence
 * applied at once.
 */

const storedTyra = stored({ ...tyraWire('tyra'), id: 'p-1' })

/** What `incomingResource` contributes to `existing`, taking `fieldsTaken`. */
const contributionTo = (
  existing: FhirResourceWithId,
  incomingResource: FhirResource,
  fieldsTaken: HashSet.HashSet<string>
): Contribution.Type => Contribution.TakenFields({ existing, incomingResource, fieldsTaken })

describe('MergeSequence.existingWithContributionsApplied', () => {
  it('should be the existing record itself when no contribution is an edit, takes a field or adds an identifier', () => {
    // Arrange — two links, one from a record saying more than the server record does
    const contributionsToTyra = [
      contributionTo(storedTyra, detached(tyraWire('tyra')), HashSet.empty()),
      contributionTo(storedTyra, detached(tyraWire('tyra', { gender: 'female' })), HashSet.empty()),
    ] as const

    // Act
    const applied = MergeSequence.existingWithContributionsApplied(contributionsToTyra)

    // Assert
    expect(applied).toBe(storedTyra)
  })

  it('should lay each contribution’s taken fields over the existing record, later ones winning, and join their identifiers', () => {
    // Arrange
    const first = detached(
      tyraWire('tyra', {
        gender: 'male',
        birthDate: '1991-03-04',
        identifier: [
          { system: SOURCE, value: 'tyra' },
          { system: OTHER_SOURCE, value: 'tyra-at-other' },
        ],
      })
    )
    const second = detached(tyraWire('tyra', { gender: 'female' }))
    const contributionsToTyra = [
      contributionTo(storedTyra, first, HashSet.make('gender')),
      contributionTo(storedTyra, second, HashSet.make('gender')),
    ] as const

    // Act
    const applied = MergeSequence.existingWithContributionsApplied(contributionsToTyra)

    // Assert
    expect(
      applied.resourceType === 'Patient'
        ? {
            id: applied.id,
            gender: applied.gender,
            birthDate: applied.birthDate,
            identifiers: applied.identifier.map(({ value }) => value),
          }
        : null
    ).toEqual({
      id: 'p-1',
      gender: 'female',
      birthDate: '1990-01-02',
      identifiers: ['tyra', 'tyra-at-other'],
    })
  })
})

/** A patient's gender, birth date and identifier values, or `null` for another resource. */
const demographicsOf = (resource: FhirResourceWithId): unknown =>
  resource.resourceType === 'Patient'
    ? {
        id: resource.id,
        gender: resource.gender,
        birthDate: resource.birthDate,
        identifiers: resource.identifier.map(({ value }) => value),
      }
    : null

describe('MergeSequence.existingWithContributionsApplied, an edit among the contributions', () => {
  it('should state a choice element in the form last taken alone, the existing record’s other form and an earlier contribution’s dropped', () => {
    // Arrange
    const existing = stored({ ...tyraWire('tyra'), deceasedBoolean: false, id: 'p-1' })
    const withDate = detached(tyraWire('tyra', { deceasedDateTime: '2020-01-01' }))
    const withBoolean = detached(tyraWire('tyra', { deceasedBoolean: true }))

    // Act
    const [dateTaken, booleanTakenAfter] = [
      [contributionTo(existing, withDate, HashSet.make('deceasedDateTime'))] as const,
      [
        contributionTo(existing, withDate, HashSet.make('deceasedDateTime')),
        contributionTo(existing, withBoolean, HashSet.make('deceasedBoolean')),
      ] as const,
    ].map((mergeSequence) => MergeSequence.existingWithContributionsApplied(mergeSequence))

    // Assert
    expect(
      [dateTaken, booleanTakenAfter].map((applied) =>
        applied?.resourceType === 'Patient'
          ? { boolean: applied.deceasedBoolean, hasDateTime: applied.deceasedDateTime !== null }
          : null
      )
    ).toEqual([
      { boolean: null, hasDateTime: true },
      { boolean: true, hasDateTime: false },
    ])
  })

  it('should state a choice element in one form at most, whichever forms the existing record and each contribution state and take', () => {
    const form = fc.constantFrom({ deceasedBoolean: true }, { deceasedDateTime: '2020-01-01' }, {})
    fc.assert(
      fc.property(
        form,
        fc.array(fc.tuple(form, fc.subarray(['deceasedBoolean', 'deceasedDateTime'])), {
          minLength: 1,
          maxLength: 4,
        }),
        (existingForm, contributions) => {
          // Arrange
          const existing = stored({ ...tyraWire('tyra'), ...existingForm, id: 'p-1' })
          const [first, ...rest] = contributions.map(([incomingForm, fieldsTaken]) =>
            contributionTo(
              existing,
              detached(tyraWire('tyra', incomingForm)),
              HashSet.fromIterable(fieldsTaken)
            )
          )
          if (first === undefined) return

          // Act
          const applied = MergeSequence.existingWithContributionsApplied([first, ...rest])

          // Assert — one form at most, and the existing record's stands while no contribution takes its field or states another
          const isAnyFormTaken = contributions.some(
            ([incomingForm, fieldsTaken]) =>
              fieldsTaken.some((field) => field in incomingForm) ||
              fieldsTaken.some((field) => field in existingForm)
          )
          const formsStated =
            applied.resourceType === 'Patient'
              ? [applied.deceasedBoolean, applied.deceasedDateTime].filter(
                  (stated) => stated !== null
                ).length
              : 0
          expect(formsStated).toBeLessThanOrEqual(1)
          expect(isAnyFormTaken || formsStated === Object.keys(existingForm).length).toBe(true)
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should replace the existing record’s content with the last edit, lay later taken fields over it, and keep every identifier', () => {
    // Arrange
    const storedWithOther = stored({
      ...tyraWire('tyra'),
      id: 'p-1',
      identifier: [
        { system: SOURCE, value: 'tyra' },
        { system: OTHER_SOURCE, value: 'existing-only' },
      ],
    })
    const edit = detached(tyraWire('tyra', { gender: 'other', birthDate: '1991-01-01' }))
    const later = detached(tyraWire('tyra', { gender: 'female' }))
    const contributionsToTyra = [
      Contribution.Rewrite({ existing: storedWithOther, edit }),
      contributionTo(storedWithOther, later, HashSet.make('gender')),
    ] as const

    // Act
    const applied = MergeSequence.existingWithContributionsApplied(contributionsToTyra)

    // Assert
    expect(demographicsOf(applied)).toEqual({
      id: 'p-1',
      gender: 'female',
      birthDate: '1991-01-01',
      identifiers: ['tyra', 'existing-only'],
    })
  })
})

/** `resource`'s top-level fields as its schema encodes them: plain values, compared part for part. */
const encodedOf = (resource: FhirResource): Record.ReadonlyRecord<string, unknown> =>
  Option.getOrThrow(encodedFieldsOf(resource))

const encodeIdentifier = Schema.encodeSync(IdentifierAndReference.IdentifierSchema)
const decodeStored = Schema.decodeUnknownSync(StoredResourceSchema)

/**
 * `mergeSequence` applied whole, with no step held: the fields of the last
 * edit, else the existing record's, with every later contribution's taken
 * fields laid over them in order; the existing record's identifiers joined
 * with every resource brought; the existing record itself when no
 * contribution is an edit, takes a field or adds an identifier.
 */
const appliedWhole = (mergeSequence: MergeSequence.Type): FhirResourceWithId => {
  const existing = MergeSequence.existingOf(mergeSequence)
  const lastRewrite = Arr.findLastIndex(mergeSequence, Contribution.is('Rewrite'))
  const base = Option.match(lastRewrite, {
    onNone: () => existing,
    onSome: (index) => Contribution.resourceOf(Arr.unsafeGet(mergeSequence, index)),
  })
  const fields = mergeSequence
    .slice(Option.match(lastRewrite, { onNone: () => 0, onSome: (index) => index + 1 }))
    .filter(Contribution.is('TakenFields'))
    .reduce(
      (fieldsSoFar, { incomingResource, fieldsTaken }) => ({
        ...fieldsSoFar,
        ...Record.filter(encodedOf(incomingResource), (_, field) =>
          HashSet.has(fieldsTaken, field)
        ),
      }),
      encodedOf(base)
    )
  const own = existing.resourceType === 'Patient' ? existing.identifier : []
  const identifiers = IdentifierUnion.union(own, mergeSequence.map(Contribution.resourceOf))
  const isChanged =
    mergeSequence.some(
      Contribution.match({
        TakenFields: ({ fieldsTaken }) => HashSet.size(fieldsTaken) > 0,
        Rewrite: () => true,
      })
    ) || identifiers.length > own.length
  return isChanged
    ? decodeStored({
        ...fields,
        identifier: identifiers.map((identifier) => encodeIdentifier(identifier)),
        id: existing.id,
      })
    : existing
}

/** Tyra as records of the import bring her: other genders, birth dates and names, under identifiers some shared. */
const incomingTyras: readonly FhirResource[] = [
  detached(tyraWire('tyra', { gender: 'female' })),
  detached(tyraWire('tyra', { gender: 'male', birthDate: '1991-03-04' })),
  detached(tyraWire('tyra-2', { name: [{ family: 'Banks', given: ['Tyra'] }] })),
  detached(
    tyraWire('tyra-3', {
      gender: 'other',
      identifier: [
        { system: OTHER_SOURCE, value: 'tyra-3' },
        { system: SOURCE, value: 'tyra-2' },
      ],
    })
  ),
]

/** Tyra's server record, beside the same record as another object holding other content. */
const storedTyras: readonly FhirResourceWithId[] = [
  storedTyra,
  stored({ ...tyraWire('tyra', { gender: 'unknown' }), id: 'p-1' }),
]

/** What a record brings to Tyra's server record: any of {@link incomingTyras}, taking any fields, or as an edit. */
const contributionArbitrary: fc.Arbitrary<Contribution.Type> = fc.oneof(
  fc
    .record({
      existing: fc.constantFrom(...storedTyras),
      incomingResource: fc.constantFrom(...incomingTyras),
      fieldsTaken: fc.subarray(['gender', 'birthDate', 'name']),
    })
    .map(({ existing, incomingResource, fieldsTaken }) =>
      contributionTo(existing, incomingResource, HashSet.fromIterable(fieldsTaken))
    ),
  fc
    .record({
      existing: fc.constantFrom(...storedTyras),
      edit: fc.constantFrom(...incomingTyras),
    })
    .map((rewrite) => Contribution.Rewrite(rewrite))
)

describe('MergeSequence applied one contribution at a time', () => {
  it('should give what applying the whole sequence gives, alone and through one contributions memo shared by sequences made of the same contributions', () => {
    fc.assert(
      fc.property(
        fc.array(contributionArbitrary, { minLength: 1, maxLength: 4 }).chain((contributions) => {
          const anyOfThem = fc.constantFrom(...contributions)
          return fc.array(
            fc
              .tuple(anyOfThem, fc.array(anyOfThem, { maxLength: 2 }))
              .map(([head, tail]): MergeSequence.Type => [head, ...tail]),
            { minLength: 1, maxLength: 3 }
          )
        }),
        (mergeSequences) => {
          // Arrange — sequences of the same contribution objects, in any order
          const memo = ContributionsMemo.make()

          /** What `applied` holds and whether it is the existing record itself. */
          const shownOf = (
            mergeSequence: MergeSequence.Type,
            applied: FhirResourceWithId
          ): { readonly fields: unknown; readonly isExisting: boolean } => ({
            fields: encodedOf(applied),
            isExisting: applied === MergeSequence.existingOf(mergeSequence),
          })

          // Act
          const appliedEach = mergeSequences.map((mergeSequence) => ({
            alone: shownOf(
              mergeSequence,
              MergeSequence.existingWithContributionsApplied(mergeSequence)
            ),
            throughMemo: shownOf(
              mergeSequence,
              ContributionsMemo.existingWithContributionsApplied(memo, mergeSequence)
            ),
          }))

          // Assert
          expect(appliedEach).toEqual(
            mergeSequences.map((mergeSequence) => {
              const whole = shownOf(mergeSequence, appliedWhole(mergeSequence))
              return { alone: whole, throughMemo: whole }
            })
          )
        }
      ),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })
})
