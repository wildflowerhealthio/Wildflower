import { act, cleanup, render } from '@testing-library/react'
import { PlanEntry, RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import { defaultFormatSettings } from '@wildflowerhealthio/importer-core/formats'
import { type Review, ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import type * as ReactTundraish from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import type { JSX } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ImportActions } from '../use-import-machine.ts'
import { DecidedAutomatically } from './decided-automatically.tsx'
import { generatedBatchOf } from './generated-batch.test-helpers.ts'
import { NeedsADecision } from './needs-a-decision.tsx'
import { NO_RECORD_SHEET } from './plan.test-helpers.ts'

/**
 * Covers which rows and cards the plan page renders again after one step:
 * exactly those whose shown values the step changes. Rows are counted by
 * their select's name, cards by their radio group's name.
 *
 * Dr Dunn merges into the server record Dr Cole merges into ahead of it, so
 * its possible merges are new on every review and its row renders again on
 * every step: never stale, only new.
 */

/** How many times each row and each card has rendered, by its name. */
const renders = vi.hoisted(() => new Map<string, number>())

vi.mock('@wildflowerhealthio/react-tundraish', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactTundraish>()
  const counted = (name: string): void => {
    renders.set(name, (renders.get(name) ?? 0) + 1)
  }
  return {
    ...actual,
    RecordRow: (props: Parameters<typeof actual.RecordRow>[0]): JSX.Element => {
      counted(props.choiceLabel)
      return <actual.RecordRow {...props} />
    },
    RadioCardGroup: (props: Parameters<typeof actual.RadioCardGroup>[0]): JSX.Element => {
      counted(props['aria-label'] ?? '')
      return <actual.RadioCardGroup {...props} />
    },
  }
})

afterEach(() => {
  cleanup()
  renders.clear()
})

/** Actions that do nothing: the tests deliver steps to the Review machine themselves. */
const actions: ImportActions = {
  pickFiles: vi.fn(),
  makeChoice: vi.fn(),
  pickExistingRecord: vi.fn(),
  resetChoices: vi.fn(),
  changeSettings: vi.fn(),
  askToReadAgain: vi.fn(),
  askToImport: vi.fn(),
  startOver: vi.fn(),
}

/** The two lists of the plan page for `review`, the write in flight when `importInFlight`. */
const pageOf = (review: Review, importInFlight = false): JSX.Element => (
  <div>
    <NeedsADecision
      review={review}
      importInFlight={importInFlight}
      makeChoice={actions.makeChoice}
      pickExistingRecord={actions.pickExistingRecord}
    />
    <DecidedAutomatically
      review={review}
      importInFlight={importInFlight}
      settings={defaultFormatSettings}
      actions={actions}
      {...NO_RECORD_SHEET}
    />
  </div>
)

/** `review` with `choice` made for the record titled `title`, as the Review machine makes it. */
const withChoice = (review: Review, title: string, choice: RecordChoice.Type): Review => {
  const entry = Option.getOrThrow(
    Option.fromNullable(review.plan.entries.find(({ record }) => record.title === title))
  )
  const outcome = ReviewMachine.apply({
    state: { review, choicesNotKept: [] },
    event: ReviewMachine.Event.ChoiceMade({ keys: [entry.record.key], choice }),
  })
  if (outcome._tag !== 'Continues') throw new Error('A choice continues the review')
  return outcome.destination.review
}

/** The review of the generated batch of six prescriptions, as read. */
const reviewAsRead = (): Review => ReviewMachine.startReviewing(generatedBatchOf(6)).review

/**
 * The names of the rows and cards rendered while the page renders `after` in
 * place of `before`, sorted; the write in flight before when
 * `importingBefore`, and after when `importingAfter`.
 */
const renderedAgain = (
  before: Review,
  after: Review,
  { importingBefore = false, importingAfter = false } = {}
): readonly string[] => {
  const { rerender } = render(pageOf(before, importingBefore))
  renders.clear()
  act(() => {
    rerender(pageOf(after, importingAfter))
  })
  return [...renders.keys()].toSorted()
}

describe('the plan page after one step', () => {
  it('renders the row chosen for, and no other row or card', () => {
    // Arrange
    const before = reviewAsRead()

    // Act
    const names = renderedAgain(before, withChoice(before, 'Rx 3', RecordChoice.DontAdd()))

    // Assert
    expect(names).toEqual(['On import: Dee Dunn', 'On import: Drug 3 · active'])
  })

  it('renders a row whose detail names a record no longer added', () => {
    // Arrange
    const before = reviewAsRead()

    // Act
    const names = renderedAgain(before, withChoice(before, 'Dr Bell', RecordChoice.DontAdd()))

    // Assert
    expect(names).toEqual([
      'On import: Bo Bell',
      'On import: Dee Dunn',
      'On import: Drug 1 · active',
      'On import: Drug 5 · active',
    ])
  })

  it('renders a row that merges into the same server record after the one chosen for', () => {
    // Arrange
    const before = reviewAsRead()

    // Act
    const names = renderedAgain(before, withChoice(before, 'Dr Cole', RecordChoice.DontAdd()))

    // Assert
    // Dr Dunn's prescription names the server record both merge into, which
    // its detail titles by the first record written under it: Dr Cole, until
    // Dr Cole is not added.
    expect(names).toEqual([
      'On import: Cole Cole',
      'On import: Dee Dunn',
      'On import: Drug 2 · active',
      'On import: Drug 3 · active',
    ])
  })

  it('renders a placeholder whose label changes, as nothing written names it', () => {
    // Arrange
    const before = reviewAsRead()

    // Act
    const names = renderedAgain(before, withChoice(before, 'Rx 0', RecordChoice.DontAdd()))

    // Assert
    expect(names).toEqual([
      'On import: Dee Dunn',
      'On import: Dr Unnamed',
      'On import: Drug 0 · active',
    ])
  })

  it('renders no row that only names a record whose resolution changed but whose name did not', () => {
    // Arrange
    const before = reviewAsRead()

    // Act
    const names = renderedAgain(before, withChoice(before, 'Tyra', RecordChoice.SaveAsNewRecord()))

    // Assert
    expect(names).toEqual(['On import: Dee Dunn', 'On import: Tyra Banks'])
  })

  it('renders the card chosen for, and a card whose possible merges the choice changes', () => {
    // Arrange
    const before = reviewAsRead()
    const sharedPatient = Option.getOrThrow(
      Option.fromNullable(
        before.plan.entries
          .find(({ record }) => record.title === 'U0')
          ?.candidates.find(({ resource }) => resource.id === 's-u-shared')
      )
    ).resource

    // Act
    const names = renderedAgain(
      before,
      withChoice(before, 'U0', RecordChoice.mergeTakingNoField(sharedPatient))
    )

    // Assert
    expect(names).toEqual([
      'On import: Dee Dunn',
      'Select a Patient record for U0 Other from a.har',
      'Select a Patient record for U1 Other from a.har',
    ])
  })

  it('renders every card and no row when the write is sent', () => {
    // Arrange
    const review = reviewAsRead()

    // Act
    const names = renderedAgain(review, review, { importingAfter: true })

    // Assert
    expect(names).toEqual([
      'Select a Patient record for U0 Other from a.har',
      'Select a Patient record for U1 Other from a.har',
      'Select a Patient record for U2 Other from a.har',
    ])
    expect(review.plan.entries.filter(PlanEntry.needsDecision)).toHaveLength(3)
  })

  it('renders every card and no row when a write that failed settles back at the review it was sent from', () => {
    // Arrange — a failed write goes back to the review it was handed on from, as it was
    const review = reviewAsRead()

    // Act
    const names = renderedAgain(review, ReviewMachine.resumeReviewing(review).review, {
      importingBefore: true,
    })

    // Assert
    expect(names).toEqual([
      'Select a Patient record for U0 Other from a.har',
      'Select a Patient record for U1 Other from a.har',
      'Select a Patient record for U2 Other from a.har',
    ])
  })
})
