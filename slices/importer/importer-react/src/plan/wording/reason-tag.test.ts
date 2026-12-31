import {
  MatchBasis,
  MatchQuery,
  type ResourceMatch,
  EvidenceOfDifferentEntities,
} from '@wildflowerhealthio/fhir-r4/clients'
import { HumanNameAgreement } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  Difference,
  ImportPlan,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  type RecordWithMatches,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { recordReviewOf } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  exactMatches,
  incomingRecordOf,
  reviewedPlanOf,
  storedOf,
  suggestedPlanOf,
  tyraWire,
} from '../plan.test-helpers.ts'
import { asRead, resolvedOf, SYSTEM } from '../record-sheet/record-sheet.test-helpers.ts'
import { DecisionReason } from './plan-text.ts'
import * as ReasonTag from './reason-tag.ts'

/** A stored Tyra. */
const storedTyra = storedOf({ ...tyraWire(), id: 's-1' })

/** A record's matches: {@link storedTyra} by her one identifier. */
const tyraByIdentifier: Arr.NonEmptyReadonlyArray<ResourceMatch.Type> = [
  {
    resource: storedTyra,
    basis: MatchBasis.ByIdentifier({
      recordsWithIdentifier: 1,
      nameAgreement: Option.none(),
      evidenceOfDifferentEntities: Option.none(),
      gradeOfPatientMatch: Option.none(),
    }),
  },
]

/** A record's matches: {@link storedTyra} by family name alone. */
const tyraByName: Arr.NonEmptyReadonlyArray<ResourceMatch.Type> = [
  {
    resource: storedTyra,
    basis: MatchBasis.ByNameOnly({
      nameAgreement: HumanNameAgreement.FamilyOnly(),
    }),
  },
]

/** A record's match with another of the import: Tyra from another file, by family name alone. */
const tyraFromAnotherFile: Arr.NonEmptyReadonlyArray<RecordWithMatches.MatchWithIncomingRecord> = [
  {
    incomingRecord: RecordKeyed.keyOf(incomingRecordOf(tyraWire(), 'Tyra')),
    basis: MatchBasis.ByNameOnly({ nameAgreement: HumanNameAgreement.FamilyOnly() }),
  },
]

/** Every reason a suggestion can give. */
const REASONS: readonly Suggestion.Reason[] = [
  Suggestion.reasonForMatches(tyraByName, () => ({ differences: [], identifiersAdded: [] })),
  Suggestion.reasonForMatches(tyraByIdentifier, () => ({ differences: [], identifiersAdded: [] })),
  Suggestion.MatchesIncomingRecords({ matchesWithIncomingRecords: tyraFromAnotherFile }),
  Suggestion.NamesNoPatient(),
  Suggestion.NoMatch(),
]

describe('ReasonTag.isDecided', () => {
  it('keeps exactly the reasons of a record that does not need a decision', () => {
    expect(
      REASONS.map((reason) => [
        reason._tag,
        ReasonTag.isDecided(reason),
        Suggestion.isAskedOfReviewer(reason),
      ])
    ).toEqual([
      ['MatchNotCertain', false, true],
      ['MatchCertain', true, false],
      ['MatchesIncomingRecords', false, true],
      ['NamesNoPatient', false, true],
      ['NoMatch', true, false],
    ])
  })
})

describe('ReasonTag.isAskedEntry', () => {
  it('holds of exactly the entries of the plan that ReasonTag.isDecidedEntry does not', () => {
    const { plan } = asRead()
    expect(
      plan.entries.map((entry) => [
        entry.suggestion.reason._tag,
        ReasonTag.isAskedEntry(entry),
        ReasonTag.isDecidedEntry(entry),
      ])
    ).toEqual(
      plan.entries.map((entry) => [
        entry.suggestion.reason._tag,
        Suggestion.isAskedOfReviewer(entry.suggestion.reason),
        !Suggestion.isAskedOfReviewer(entry.suggestion.reason),
      ])
    )
  })
})

describe('ReasonTag.reasonTagOf', () => {
  it('tags each reason of a record decided automatically, an identity match by what its suggested merge changes', () => {
    const gap = Difference.FillsGap({ field: 'gender' })
    const overwrite = Difference.Overwrites({ field: 'telecom' })
    const chart = Option.getOrThrow(
      Arr.head(
        MatchQuery.qualifiedIdentifiersOf(
          storedOf({
            resourceType: 'Patient',
            id: 's-chart',
            identifier: [{ system: SYSTEM, value: 'chart' }],
          })
        )
      )
    )
    const identityMatch = (
      differences: readonly Difference.Type[],
      identifiersAdded: readonly (typeof chart)[]
    ): ReasonTag.DecidedAutomaticallyReason => {
      const reason = Suggestion.reasonForMatches(tyraByIdentifier, () => ({
        differences,
        identifiersAdded,
      }))
      if (!ReasonTag.isDecided(reason))
        throw new Error('One certain match is decided automatically')
      return reason
    }
    expect(
      [
        identityMatch([], []),
        identityMatch([], [chart]),
        identityMatch([gap], [chart]),
        identityMatch([gap, overwrite], []),
        Suggestion.NoMatch(),
      ].map(ReasonTag.reasonTagOf)
    ).toEqual([
      'Identifier match · same as existing',
      'Identifier match · adds an identifier',
      'Identifier match · 1 field differs',
      'Identifier match · 2 fields differ',
      'New · no match',
    ])
  })
})

describe('ReasonTag.decisionReasonOf', () => {
  /** Why Tyra, whose one match is {@link storedTyra} by identifier with `parts` over a certain match's, needs a decision. */
  const reasonOfOneIdentityMatch = (
    parts: Partial<Extract<MatchBasis.Type, { readonly _tag: 'ByIdentifier' }>>
  ): DecisionReason => {
    const entry = PlanEntry.make(
      incomingRecordOf(tyraWire(), 'Tyra'),
      Suggestion.make(
        Option.none(),
        Suggestion.reasonForMatches(
          [
            {
              resource: storedTyra,
              basis: MatchBasis.ByIdentifier({
                recordsWithIdentifier: 1,
                nameAgreement: Option.none(),
                evidenceOfDifferentEntities: Option.none(),
                gradeOfPatientMatch: Option.none(),
                ...parts,
              }),
            },
          ],
          () => ({ differences: [], identifiersAdded: [] })
        )
      )
    )
    if (!ReasonTag.isAskedEntry(entry))
      throw new Error('A record with no certain match is asked about')
    return ReasonTag.decisionReasonOf(entry, [], [])
  }

  it('says of a record’s one identity match the evidence that it is another entity’s, else that its patient is not a certain match', () => {
    expect([
      reasonOfOneIdentityMatch({
        evidenceOfDifferentEntities: Option.some(EvidenceOfDifferentEntities.PatientsAtOdds()),
      }),
      reasonOfOneIdentityMatch({ gradeOfPatientMatch: Option.some('probable') }),
    ]).toEqual([
      DecisionReason.IdentityMatchOfDifferentEntity({
        evidence: EvidenceOfDifferentEntities.PatientsAtOdds(),
        matchesByNameOnly: 0,
      }),
      DecisionReason.IdentityMatchOfPatientNotCertain(),
    ])
  })

  it('counts the records that match a Patient by name only beside her one identity match, born another day', () => {
    // Arrange — her number is a stranger's on the server, where her own record is found by name
    const stranger = {
      resource: storedTyra,
      basis: MatchBasis.ByIdentifier({
        recordsWithIdentifier: 1,
        nameAgreement: Option.none(),
        evidenceOfDifferentEntities: Option.some(EvidenceOfDifferentEntities.BirthDatesAtOdds()),
        gradeOfPatientMatch: Option.none(),
      }),
    }
    const herOwnByName = {
      resource: { ...storedTyra, id: 'p-by-name' },
      basis: MatchBasis.ByNameOnly({
        nameAgreement: HumanNameAgreement.FamilyAndGiven(),
      }),
    }
    const entry = PlanEntry.make(
      incomingRecordOf(tyraWire(), 'Tyra'),
      Suggestion.make(
        Option.none(),
        Suggestion.reasonForMatches([herOwnByName, stranger], () => ({
          differences: [],
          identifiersAdded: [],
        }))
      )
    )
    if (!ReasonTag.isAskedEntry(entry))
      throw new Error('A record with no certain match is asked about')

    // Act
    const reason = ReasonTag.decisionReasonOf(entry, [], [])

    // Assert
    expect(reason).toEqual(
      DecisionReason.IdentityMatchOfDifferentEntity({
        evidence: EvidenceOfDifferentEntities.BirthDatesAtOdds(),
        matchesByNameOnly: 1,
      })
    )
  })
})

describe('ReasonTag.decisionReasonOf a record that matches others of the import', () => {
  it('counts them', () => {
    // Arrange
    const entry = PlanEntry.make(
      incomingRecordOf(tyraWire(), 'Tyra'),
      Suggestion.make(
        Option.none(),
        Suggestion.MatchesIncomingRecords({ matchesWithIncomingRecords: tyraFromAnotherFile })
      )
    )
    if (!ReasonTag.isAskedEntry(entry)) throw new Error('Tyra needs a decision')

    // Act & Assert
    expect(ReasonTag.decisionReasonOf(entry, [], [])).toEqual(
      DecisionReason.MatchesIncomingRecords({ count: 1 })
    )
  })

  it('names those combined into it that the server may hold, in place of counting', () => {
    // Arrange
    const entry = PlanEntry.make(
      incomingRecordOf(tyraWire(), 'Tyra'),
      Suggestion.make(
        Option.none(),
        Suggestion.MatchesIncomingRecords({ matchesWithIncomingRecords: tyraFromAnotherFile })
      )
    )
    if (!ReasonTag.isAskedEntry(entry)) throw new Error('Tyra needs a decision')

    // Act & Assert
    expect(ReasonTag.decisionReasonOf(entry, [], ['Tyra Banks from clinic.har'])).toEqual(
      DecisionReason.CombinedMayBeOnServer({ records: ['Tyra Banks from clinic.har'] })
    )
  })
})

describe('ReasonTag.suggestionReasonOf', () => {
  it('says what a card counts for a record that needs a decision, and a row’s tag for one decided automatically', () => {
    const review = asRead()
    const reasonOf = (title: string): string =>
      ReasonTag.suggestionReasonOf(
        review.readAt,
        review,
        recordReviewOf(review, resolvedOf(review, title))
      )

    expect([reasonOf('U0'), reasonOf('Dr Bell')]).toEqual([
      '2 name matches · referenced by 1 record · same birthDate',
      'New · no match',
    ])
  })
})

describe('ReasonTag.suggestionReasonOf of a record decided automatically', () => {
  /**
   * Tyra, found by her identifier `tyra` as the server record stating
   * `stored`, the import stating `fields` over her wire.
   */
  const tyraPlanOf = (stored: object, fields: object): ImportPlan.Type =>
    suggestedPlanOf([
      [
        incomingRecordOf(
          tyraWire({ identifier: [{ system: SYSTEM, value: 'tyra' }], ...fields }),
          'Tyra'
        ),
        exactMatches(
          storedOf(
            tyraWire({ id: 's-tyra', identifier: [{ system: SYSTEM, value: 'tyra' }], ...stored })
          )
        ),
      ],
    ])

  /** The reason of `plan`'s Tyra, as her row tags it, in the plan's review. */
  const tyraTagIn = (plan: ImportPlan.Type): string => {
    const review = reviewedPlanOf(plan)
    return ReasonTag.suggestionReasonOf(
      review.readAt,
      review,
      recordReviewOf(review, resolvedOf(review, 'Tyra'))
    )
  }

  /** The key of `plan`'s one record. */
  const keyIn = (plan: ImportPlan.Type): RecordKey.Type =>
    RecordKeyed.keyOf(Option.getOrThrow(Arr.head(plan.entries)))

  it('says a merge that adds only an identifier adds one, whatever the reviewer chooses', () => {
    // Arrange — the import carries `tyra-chart`, which the server record lacks
    const plan = tyraPlanOf(
      {},
      {
        identifier: [
          { system: SYSTEM, value: 'tyra' },
          { system: SYSTEM, value: 'tyra-chart' },
        ],
      }
    )

    // Act
    const tags = [
      plan,
      ImportPlan.choose(plan, [keyIn(plan)], RecordChoice.DontAdd()),
      ImportPlan.choose(plan, [keyIn(plan)], RecordChoice.SaveAsNewRecord()),
    ].map(tyraTagIn)

    // Assert
    expect(tags).toEqual([
      'Identifier match · adds an identifier',
      'Identifier match · adds an identifier',
      'Identifier match · adds an identifier',
    ])
  })

  it('counts the fields the suggested merge differs on, whatever the reviewer edits', () => {
    // Arrange — the import states a gender the server record lacks
    const plan = tyraPlanOf({}, { gender: 'female' })
    const edit = tyraWire({
      identifier: [{ system: SYSTEM, value: 'tyra' }],
      gender: 'female',
      telecom: [{ system: 'phone', value: '555-0100' }],
    })

    // Act
    const tags = [
      plan,
      ImportPlan.setEdit(plan, keyIn(plan), Option.some(storedOf({ ...edit, id: 's-tyra' }))),
    ].map(tyraTagIn)

    // Assert
    expect(tags).toEqual([
      'Identifier match · 1 field differs',
      'Identifier match · 1 field differs',
    ])
  })
})
