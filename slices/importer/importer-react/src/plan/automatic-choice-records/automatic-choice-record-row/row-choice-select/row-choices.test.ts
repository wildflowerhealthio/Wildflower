import { MatchBasis, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { HumanNameAgreement } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithId, sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import {
  Difference,
  PlanEntry,
  RecordChoice,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import {
  type PossibleMerge,
  possibleMergesOfRecord,
} from '@wildflowerhealthio/importer-core/review'
import {
  reasonHoldingMatchesOf,
  recordWithMatches,
} from '@wildflowerhealthio/importer-core/testing'
import { Array as Arr, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  automaticChoiceRowsOf,
  incomingRecordOf,
  planOfEntries,
  tyraWire,
  reviewedPlanOf,
  storedOf,
} from '../../../plan.test-helpers.ts'
import type * as AutomaticChoiceRecordRows from '../automatic-choice-record-rows.ts'
import * as RowChoices from './row-choices.ts'

/** Tyra as `a.har` brings her, giving her a gender and a phone number. */
const tyra = incomingRecordOf(
  tyraWire({ gender: 'female', telecom: [{ system: 'phone', value: '555-0199' }] }),
  'Patient/pat-7'
)

/** A stored Tyra with another phone number and no gender: the import fills one gap and overwrites one field. */
const withPhone = storedOf({
  ...tyraWire({ telecom: [{ system: 'phone', value: '555-0100' }] }),
  id: 's-1',
})

/** A stored Tyra that differs from the import on no field. */
const same = storedOf({
  ...tyraWire({ gender: 'female', telecom: [{ system: 'phone', value: '555-0199' }] }),
  id: 's-2',
})

/** A stored Tyra no search found. */
const elsewhere = storedOf({ ...tyraWire(), id: 's-3' })

/** Tyra's entry, matched for certain to `same`, stored under her derived id, and by name to `withPhone`, suggested to link to `same`, with `chosen` made. */
const tyraEntryWithChosen = (chosen: Option.Option<RecordChoice.Type>): PlanEntry.Type => {
  const found = recordWithMatches({
    record: tyra,
    searchResult: ResourceMatch.FuzzyMatches({
      matchesByNameOnly: [
        {
          resource: withPhone,
          basis: MatchBasis.ByNameOnly({
            nameAgreement: HumanNameAgreement.FamilyAndGiven(),
            isBirthDateMissing: false,
          }),
        },
      ],
    }),
    serverRecordUnderDerivedId: Option.some(same),
  })
  const suggested = PlanEntry.make(
    found.record,
    Suggestion.make(
      Option.some(RecordChoice.mergeTakingNoField(same)),
      reasonHoldingMatchesOf(found)
    )
  )
  return Option.match(chosen, {
    onNone: () => suggested,
    onSome: (choice) => PlanEntry.withChoice(suggested, choice),
  })
}

/** The row of `entry`, alone in its plan. */
const rowOf = (entry: PlanEntry.Type): AutomaticChoiceRecordRows.Row =>
  Option.getOrThrow(Arr.head(automaticChoiceRowsOf(reviewedPlanOf(planOfEntries([entry])))))

/** The possible merges of `entry`, alone in its plan. */
const possibleMergesAloneInPlan = (entry: PlanEntry.Type): readonly PossibleMerge[] =>
  possibleMergesOfRecord(reviewedPlanOf(planOfEntries([entry])).possibleMerges, tyra.key)

describe('RowChoices.selectedIndexOf', () => {
  it('finds the choice of every effective choice, and none for a merge into no possible merge', () => {
    const effectiveChoices: readonly Option.Option<RecordChoice.Type>[] = [
      Option.none(),
      Option.some(RecordChoice.mergeTakingEveryField(withPhone, [])),
      Option.some(RecordChoice.SaveAsNewRecord()),
      Option.some(RecordChoice.DontAdd()),
    ]
    const mergeCount = possibleMergesAloneInPlan(tyraEntryWithChosen(Option.none())).length
    expect(
      effectiveChoices.map((chosen) => {
        const entry = tyraEntryWithChosen(chosen)
        return RowChoices.selectedIndexOf(entry, RowChoices.choicesOf(rowOf(entry)))
      })
    ).toEqual([
      Option.some(0),
      Option.some(1),
      Option.some(mergeCount),
      Option.some(mergeCount + 1),
    ])
    const toElsewhere = tyraEntryWithChosen(Option.some(RecordChoice.mergeTakingNoField(elsewhere)))
    const choicesWithoutElsewhere = RowChoices.choicesOf(rowOf(toElsewhere)).filter(
      ({ choice }) =>
        !(
          RecordChoice.is('MergeIntoExistingRecord')(choice) &&
          sameStoredResource(choice.existing, elsewhere)
        )
    )
    expect(RowChoices.selectedIndexOf(toElsewhere, choicesWithoutElsewhere)).toEqual(Option.none())
  })
})

describe('RowChoices.choicesOf', () => {
  /** Each choice's label, tone, and whether picking it makes the merge filling `existing`'s gaps. */
  const choicesReadOf = (
    entry: PlanEntry.Type,
    existing: FhirResourceWithId
  ): readonly {
    readonly label: string
    readonly tone: string
    readonly fillsGaps: boolean
  }[] => {
    const differences =
      possibleMergesAloneInPlan(entry).find((possibleMerge) =>
        sameStoredResource(possibleMerge.existing, existing)
      )?.differences ?? []
    return RowChoices.choicesOf(rowOf(entry)).map(({ label, tone, choice }) => ({
      label,
      tone,
      fillsGaps: RecordChoice.equivalence(
        choice,
        RecordChoice.mergeFillingGaps(existing, differences)
      ),
    }))
  }

  it('says updated of a choice exactly when the merge it stands for takes a current difference', () => {
    // The suggestion links to `same`; picking `withPhone` would fill its gender gap
    expect(choicesReadOf(tyraEntryWithChosen(Option.none()), withPhone).slice(0, 2)).toEqual([
      { label: 'Use Tyra Banks', tone: 'neutral', fillsGaps: false },
      { label: 'Use Tyra Banks, updated', tone: 'success', fillsGaps: true },
    ])
    // Merged into `withPhone` taking no field: its choice says so though a field would fill a gap
    expect(
      choicesReadOf(
        tyraEntryWithChosen(Option.some(RecordChoice.mergeTakingNoField(withPhone))),
        withPhone
      )
        .slice(1, 2)
        .map(({ label, tone }) => [label, tone])
    ).toEqual([['Use Tyra Banks', 'neutral']])
    // Merged into `withPhone` taking only the overwrite: still a current difference taken
    expect(
      choicesReadOf(
        tyraEntryWithChosen(
          Option.some(
            RecordChoice.mergeTakingEveryField(withPhone, [
              Difference.Overwrites({ field: 'telecom' }),
            ])
          )
        ),
        withPhone
      )
        .slice(1, 2)
        .map(({ label, tone }) => [label, tone])
    ).toEqual([['Use Tyra Banks, updated', 'success']])
  })

  it('offers save as new, then don’t add, after the existing records', () => {
    expect(
      RowChoices.choicesOf(rowOf(tyraEntryWithChosen(Option.none())))
        .slice(2)
        .map(({ label, tone, choice }) => [label, tone, choice._tag])
    ).toEqual([
      ['Save as a new record', 'accent', 'SaveAsNewRecord'],
      ["Don't add", 'muted', 'DontAdd'],
    ])
  })
})
