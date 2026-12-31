// oxlint-disable import/max-dependencies -- renders one card under the page's contexts from a plan built here, narrowed to a record that needs a decision
import { cleanup, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  Difference,
  PlanEntry,
  RecordChoice,
  Suggestion,
  OnePerRecord,
} from '@wildflowerhealthio/importer-core/domain'
import { recordReviewOf } from '@wildflowerhealthio/importer-core/review'
import {
  reasonHoldingMatchesOf,
  recordReviewWithReferrers,
  PATIENT_MATCHED_TO_NONE,
  recordWithMatches,
} from '@wildflowerhealthio/importer-core/testing'
import { Array as Arr, Option } from 'effect'
import type * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ImportActions } from '../../../use-import-machine.ts'
import { renderInPlanContexts } from '../../plan-contexts.test-helpers.tsx'
import {
  batchOf,
  incomingRecordOf,
  planOfEntries,
  needingDecision,
  reviewedPlanOf,
  tyraWire,
  probableMatch,
  READ_AT,
  storedOf,
} from '../../plan.test-helpers.ts'
import { rendersOf } from '../../render-counts.test-helpers.ts'
import * as ReasonTag from '../../wording/reason-tag.ts'
import * as RecordText from '../../wording/record-text.ts'
import {
  ManualInspectionRecordCard,
  type ManualInspectionRecordCardProps,
} from './manual-inspection-record-card.tsx'

vi.mock('react', async (importOriginal) => {
  const { withCountedMemo } = await import('../../render-counts.test-helpers.ts')
  return withCountedMemo(await importOriginal<typeof React>())
})

/** Tyra's Patient as `a.har` brings it, giving her a gender and a phone number. */
const tyra = incomingRecordOf(
  tyraWire({
    identifier: [{ system: 'https://a.example/Patient', value: 'pat-7' }],
    gender: 'female',
    telecom: [{ system: 'phone', value: '555-0199' }],
  }),
  'Patient/pat-7'
)

/** A stored Tyra with another phone number and no gender, last updated on 2026-06-02. */
const withPhone = storedOf({
  ...tyraWire({ telecom: [{ system: 'phone', value: '555-0100' }] }),
  id: 's-1',
  meta: { lastUpdated: '2026-06-02T14:00:00Z' },
})

/** A stored Tyra with nothing but her name and birth date. */
const bare = storedOf({ ...tyraWire(), id: 's-2' })

/** The card of Tyra matched to both stored Tyras, with `choice` made, referenced by two records. */
const renderCard = (
  choice: Option.Option<RecordChoice.Type>
): {
  readonly makeChoice: ReturnType<typeof vi.fn<ImportActions['makeChoice']>>
  readonly props: ManualInspectionRecordCardProps
  readonly renderAgain: (props: ManualInspectionRecordCardProps) => void
} => {
  const suggested = needingDecision(tyra, [probableMatch(withPhone), probableMatch(bare)])
  const entry = Option.match(choice, {
    onNone: () => suggested,
    onSome: (chosen) => PlanEntry.withChoice(suggested, chosen),
  })
  return renderEntry(entry, 2)
}

/**
 * The card of `entry`, which needs a decision, alone in its plan but counted as referenced by
 * `referrers` records, rendered under the page's contexts. It gives the `makeChoice` those
 * hold, its props, and a function that renders it again with `props` under
 * the same contexts.
 */
const renderEntry = (
  entry: PlanEntry.Type,
  referrers: number
): {
  readonly makeChoice: ReturnType<typeof vi.fn<ImportActions['makeChoice']>>
  readonly props: ManualInspectionRecordCardProps
  readonly renderAgain: (props: ManualInspectionRecordCardProps) => void
} => {
  const plan = planOfEntries([entry])
  const review = reviewedPlanOf(plan)
  const makeChoice = vi.fn<ImportActions['makeChoice']>()
  const props: ManualInspectionRecordCardProps = {
    recordReview: Option.getOrThrow(
      Option.liftPredicate(
        recordReviewWithReferrers(
          recordReviewOf(
            review,
            Option.getOrThrow(Arr.head(OnePerRecord.inOrder(review.resolution)))
          ),
          referrers
        ),
        ReasonTag.isAskedRecordReview
      )
    ),
    now: READ_AT,
    fileSets: review.fileSets,
    combinedInto: Option.none(),
    fileTitle: RecordText.fileTitleOf(batchOf(plan), entry),
    domId: 'import-plan-record-0',
    openExistingRecordPicker: vi.fn(),
    fallbackFocus: { current: null },
  }
  const { rerender } = renderInPlanContexts(<ManualInspectionRecordCard {...props} />, {
    actions: { makeChoice },
  })
  const renderAgain = (againProps: ManualInspectionRecordCardProps): void => {
    rerender(<ManualInspectionRecordCard {...againProps} />)
  }
  return { makeChoice, props, renderAgain }
}

/** The card's option whose radio is `radio`. */
const optionOf = (radio: HTMLElement): HTMLElement => {
  const option = radio.closest<HTMLElement>('label')?.parentElement
  if (option === null || option === undefined) throw new Error('The radio is in no option')
  return option
}

afterEach(() => {
  cleanup()
})

describe('ManualInspectionRecordCard', () => {
  it('says nothing is selected, and shows each option with the fields the options differ on', () => {
    // Act
    renderCard(Option.none())

    // Assert
    const card = screen.getByRole('region', {
      name: 'Select a Patient record for Tyra Banks from a.har',
    })
    expect(
      within(card).getByText(
        'Not selected · 2 name matches · referenced by 2 records · same name, birthDate'
      )
    ).toBeDefined()
    const radios = within(card).getAllByRole<HTMLInputElement>('radio')
    expect(radios.map((radio) => radio.checked)).toEqual([false, false, false, false])
    expect(
      radios
        .slice(0, 3)
        .map((radio) =>
          [...optionOf(radio).querySelectorAll('dt, dd')].map((cell) => cell.textContent)
        )
    ).toEqual([
      ['gender', 'female', 'telecom', 'phone 555-0199'],
      ['gender', 'Not recorded', 'telecom', 'phone 555-0100'],
      ['gender', 'Not recorded', 'telecom', 'Not recorded'],
    ])
    expect(within(optionOf(radios[1] as HTMLElement)).getByText('Differences')).toBeDefined()
    expect(within(card).queryByRole('checkbox')).toBeNull()
  })

  it('takes the gap-filling fields when an existing record is used', async () => {
    // Arrange
    const { makeChoice } = renderCard(Option.none())

    // Act
    await userEvent.click(
      screen.getByRole('radio', { name: 'Use this existing record', description: /2026-06-02/u })
    )

    // Assert
    expect(makeChoice.mock.calls).toEqual([
      [
        [tyra.key],
        RecordChoice.mergeTakingEveryField(withPhone, [Difference.FillsGap({ field: 'gender' })]),
      ],
    ])
  })

  it('shows the update checkbox and the outcome of the existing record selected', () => {
    // Act
    renderCard(
      Option.some(
        RecordChoice.mergeTakingEveryField(withPhone, [Difference.FillsGap({ field: 'gender' })])
      )
    )

    // Assert
    const used = screen.getByRole<HTMLInputElement>('radio', {
      name: 'Use this existing record',
      description: /2026-06-02/u,
    })
    expect(used.checked).toBe(true)
    const option = optionOf(used)
    const update = within(option).getByRole<HTMLInputElement>('checkbox')
    expect([update.labels?.[0]?.textContent, update.indeterminate]).toEqual([
      'Update with import details · 1 of 2',
      true,
    ])
    expect(
      within(option).getByText(
        '2 records will reference this record instead, with 1 field updated.'
      )
    ).toBeDefined()
    expect(screen.queryByText(/^Not selected/u)).toBeNull()
  })

  it("says what Don't add leaves when it is selected", () => {
    // Act
    renderCard(Option.some(RecordChoice.DontAdd()))

    // Assert
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /^Don't add/u }).checked).toBe(true)
    expect(
      screen.getByText('· 2 records keep a reference to “Tyra Banks” by identifier only')
    ).toBeDefined()
    expect(screen.queryByText(/will reference/u)).toBeNull()
  })

  it('titles a record and an existing record by their summaries, as their rows do', () => {
    // Arrange — an Observation the plan titles by its literal, matched to a stored one alike but for its id
    const wire = { resourceType: 'Observation', status: 'final', code: { text: 'Weight' } }
    const weight = incomingRecordOf(wire, 'Observation/o-1')
    const storedWeight = storedOf({ ...wire, id: 's-5' })

    // Act
    renderEntry(needingDecision(weight, [probableMatch(storedWeight)]), 0)

    // Assert
    const card = screen.getByRole('region', {
      name: 'Select an Observation record for Weight from a.har',
    })
    const existing = within(card).getByRole('radio', { name: 'Use this existing record' })
    expect(within(optionOf(existing)).getByText('Weight')).toBeDefined()
  })

  it('counts the existing records that carry its identifier, with no fields agreed on, for a record several carry the identifier of', () => {
    // Arrange — two stored Tyras carrying the incoming record's identifier, nothing referencing it
    const carrying = (id: string): ReturnType<typeof storedOf> =>
      storedOf({
        ...tyraWire({ identifier: [{ system: 'https://a.example/Patient', value: 'pat-7' }] }),
        id,
      })
    const found = recordWithMatches({
      record: tyra,
      searchResult: ResourceMatch.ExactMatches({
        candidatesCarryingIdentifier: [carrying('s-3'), carrying('s-4')],
      }),
      serverRecordUnderDerivedId: Option.none(),
    })
    const entry = PlanEntry.make(
      found.record,
      Suggestion.make(Option.none(), reasonHoldingMatchesOf(found))
    )

    // Act
    renderEntry(entry, 0)

    // Assert
    const card = screen.getByRole('region', {
      name: 'Select a Patient record for Tyra Banks from a.har',
    })
    expect(within(card).getByText('Not selected · 2 identifier matches')).toBeDefined()
    expect(
      within(card)
        .getAllByRole('radio', { name: 'Use this existing record' })
        .map((radio) => radio.getAttribute('value'))
    ).toEqual(['Patient/s-3', 'Patient/s-4'])
  })

  it('says which of several existing records that carry its identifier is another patient’s', () => {
    // Arrange
    const wire = {
      resourceType: 'Observation',
      identifier: [{ system: 'https://a.example/result', value: '9534360' }],
      status: 'final',
      code: { text: 'Weight' },
    }
    const hers = storedOf({ ...wire, id: 's-hers', subject: { reference: 'Patient/tyra' } })
    const strangers = storedOf({
      ...wire,
      id: 's-stranger',
      subject: { reference: 'Patient/stranger' },
    })
    const found = recordWithMatches(
      {
        record: incomingRecordOf(
          { ...wire, subject: { reference: 'Patient/tyra' } },
          'Observation/o-1'
        ),
        searchResult: ResourceMatch.ExactMatches({
          candidatesCarryingIdentifier: [hers, strangers],
        }),
        serverRecordUnderDerivedId: Option.none(),
      },
      PATIENT_MATCHED_TO_NONE
    )
    const entry = PlanEntry.make(
      found.record,
      Suggestion.make(Option.none(), reasonHoldingMatchesOf(found))
    )

    // Act
    renderEntry(entry, 0)

    // Assert
    expect(
      screen
        .getAllByRole('radio', { name: 'Use this existing record' })
        .map((radio) => [
          radio.getAttribute('value'),
          within(optionOf(radio)).queryByText(/another patient/u) !== null,
        ])
    ).toEqual([
      ['Observation/s-hers', false],
      ['Observation/s-stranger', true],
    ])
  })

  it('is not rendered again with its parent while its props are unchanged, and is once one changes', () => {
    // Arrange
    const { props, renderAgain } = renderCard(Option.none())
    const before = rendersOf(ManualInspectionRecordCard)

    // Act — its parent renders it again with the same props, then with a new openExistingRecordPicker
    renderAgain({ ...props })
    const afterSameProps = rendersOf(ManualInspectionRecordCard)
    renderAgain({ ...props, openExistingRecordPicker: vi.fn() })

    // Assert
    expect([
      afterSameProps - before,
      rendersOf(ManualInspectionRecordCard) - afterSameProps,
    ]).toEqual([0, 1])
  })
})
