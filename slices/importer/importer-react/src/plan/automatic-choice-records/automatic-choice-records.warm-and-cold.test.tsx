import { act, cleanup, fireEvent } from '@testing-library/react'
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResource,
  FhirResourceSchema,
  type FhirResourceWithId,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  IncomingResource,
  RecordChoice,
  RecordKeyed,
} from '@wildflowerhealthio/importer-core/domain'
import {
  newRecordsToMergeInto,
  possibleMergesOfRecord,
  type Review,
  ReviewMachine,
} from '@wildflowerhealthio/importer-core/review'
import { mergeTakingNoField } from '@wildflowerhealthio/importer-core/testing'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, Option, Schema } from 'effect'
import type { JSX } from 'react'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { generatedBatchOf } from '../generated-batch.test-helpers.ts'
import { ManualInspectionRecords } from '../manual-inspection-records/manual-inspection-records.tsx'
import { renderInPlanContexts } from '../plan-contexts.test-helpers.tsx'
import { AutomaticChoiceRecordsAsOnPage } from './automatic-choice-records.test-helpers.tsx'

/**
 * Covers that no row or card the page leaves alone after a step shows
 * anything stale, the rows folded away as same as existing included: the page rendered through a sequence of steps ("warm")
 * shows, after every step, exactly what a page rendered once from a review
 * of the same plan through a new memo ("cold") shows.
 */

afterEach(cleanup)

/** The two lists of the plan page for `review`. */
const pageOf = (review: Review): JSX.Element => (
  <div>
    <ManualInspectionRecords review={review} />
    <AutomaticChoiceRecordsAsOnPage review={review} />
  </div>
)

/** How many prescriptions the generated batch holds. */
const PRESCRIPTIONS = 6

/**
 * One step: a choice for the `entry`th record (save as new, don't add, a
 * merge taking no field, or one filling its gaps), its choice reset, an
 * existing record the reviewer picked for it (the `existing`th any record
 * is matched to, or a copy of it: another object of the same server
 * record), the `pick`th merge of one record of the import into another, an edit of it (a person renamed `family`, any other record as it
 * came) or its edit removed, or a read again under another name suffix.
 */
type Step =
  | { readonly _tag: 'Choice'; readonly entry: number; readonly choice: number }
  | { readonly _tag: 'Reset'; readonly entry: number }
  | {
      readonly _tag: 'ExistingPicked'
      readonly entry: number
      readonly existing: number
      readonly isCopy: boolean
    }
  | { readonly _tag: 'IncomingPicked'; readonly entry: number; readonly pick: number }
  | { readonly _tag: 'Edited'; readonly entry: number; readonly family: Option.Option<string> }
  | { readonly _tag: 'ReadAgain'; readonly nameSuffix: string }

const stepArbitrary: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ _tag: fc.constant('Choice' as const), entry: fc.nat(), choice: fc.nat({ max: 3 }) }),
  fc.record({ _tag: fc.constant('Reset' as const), entry: fc.nat() }),
  fc.record({
    _tag: fc.constant('ExistingPicked' as const),
    entry: fc.nat(),
    existing: fc.nat(),
    isCopy: fc.boolean(),
  }),
  fc.record({
    _tag: fc.constant('IncomingPicked' as const),
    entry: fc.nat(),
    pick: fc.nat(),
  }),
  fc.record({
    _tag: fc.constant('Edited' as const),
    entry: fc.nat(),
    family: fc.constantFrom(Option.none(), Option.some('Edited'), Option.some('Renamed')),
  }),
  fc.record({ _tag: fc.constant('ReadAgain' as const), nameSuffix: fc.constantFrom('', ' Jr') })
)

/** `resource` edited, as the record sheet decodes an edit: renamed `family` when it is a person, else as it came. */
const editedOf = (resource: FhirResource, family: string): FhirResource => {
  const wire = Schema.encodeSync(FhirResourceSchema)(resource)
  return Schema.decodeUnknownSync(FhirResourceSchema)(
    resource.resourceType === 'Patient' || resource.resourceType === 'Practitioner'
      ? { ...wire, name: [{ family, given: ['Edith'] }] }
      : wire
  )
}

/** The server resources `searchResult` found, as exact or fuzzy matches, in its order. */
const resourcesFoundBy = (
  searchResult: ResourceMatch.SearchResult
): readonly FhirResourceWithId[] => [
  ...ResourceMatch.resourcesFoundExactlyByIdentifierOf(searchResult),
  ...ResourceMatch.fuzzyMatchesOf(searchResult).map(({ resource }) => resource),
]

/** `review` after `step`, as the Review machine gives it. */
const afterStep = (review: Review, step: Step): Review => {
  const entries = review.plan.entries
  const event = (): ReviewMachine.Event => {
    if (step._tag === 'ReadAgain') throw new Error('A read again is no reviewer event')
    const entry = entries[step.entry % entries.length]
    if (entry === undefined) throw new Error('The plan has entries')
    if (step._tag === 'Reset')
      return ReviewMachine.Event.ChoicesReset({ keys: [RecordKeyed.keyOf(entry)] })
    if (step._tag === 'ExistingPicked') {
      const resourcesFound = entries.flatMap(({ searchResult }) => resourcesFoundBy(searchResult))
      const found = resourcesFound[step.existing % resourcesFound.length]
      if (found === undefined) throw new Error('The plan has records with candidates')
      return ReviewMachine.Event.ExistingRecordPicked({
        key: RecordKeyed.keyOf(entry),
        existing: step.isCopy
          ? Schema.decodeSync(StoredResourceSchema)(Schema.encodeSync(StoredResourceSchema)(found))
          : found,
      })
    }
    if (step._tag === 'IncomingPicked') {
      const picks = entries.flatMap((merging) =>
        newRecordsToMergeInto(review.plan, merging).flatMap(({ knownBy }) =>
          knownBy._tag === 'SavedAsNewByThisImport' ? [{ merging, into: knownBy.savedAsNew }] : []
        )
      )
      const { merging, into } = picks[step.pick % picks.length] ?? { merging: entry, into: entry }
      return ReviewMachine.Event.IncomingRecordPicked({
        key: RecordKeyed.keyOf(merging),
        into: RecordKeyed.keyOf(into),
      })
    }
    if (step._tag === 'Edited')
      return ReviewMachine.Event.RecordEditSet({
        key: RecordKeyed.keyOf(entry),
        edit: Option.map(step.family, (family) =>
          editedOf(IncomingResource.resourceOf(entry), family)
        ),
      })
    const choices: readonly RecordChoice.Type[] = [
      RecordChoice.SaveAsNewRecord(),
      RecordChoice.DontAdd(),
      ...Option.toArray(
        Option.map(Arr.head(resourcesFoundBy(entry.searchResult)), (resource) =>
          mergeTakingNoField(resource)
        )
      ),
      ...Option.toArray(
        Option.map(
          Arr.head(possibleMergesOfRecord(review.possibleMerges, RecordKeyed.keyOf(entry))),
          ({ into: existing, differences }) => RecordChoice.mergeFillingGaps(existing, differences)
        )
      ),
    ]
    const choice = choices[step.choice % choices.length] ?? RecordChoice.DontAdd()
    return ReviewMachine.Event.ChoiceMade({ keys: [RecordKeyed.keyOf(entry)], choice })
  }
  if (step._tag === 'ReadAgain') {
    return ReviewMachine.applyReadAgainFinished({
      state: { review, choicesNotKept: [], editsNotKept: [] },
      plannedBatch: generatedBatchOf(PRESCRIPTIONS, step.nameSuffix),
    }).review
  }
  const outcome = ReviewMachine.apply({
    state: { review, choicesNotKept: [], editsNotKept: [] },
    event: event(),
  })
  return outcome._tag === 'Continues' ? outcome.destination.review : review
}

/**
 * `html` with each id React's `useId` made (`_r_1t_`) renamed by the order
 * it first comes in: `useId` counts across every mount, so two renders of one
 * page differ in their ids alone.
 */
const withIdsInOrder = (html: string): string => {
  const renamed = new Map<string, string>()
  return html.replaceAll(/_r_[0-9a-z]+_/gu, (id) => {
    const inOrder = renamed.get(id) ?? `id-${renamed.size}`
    renamed.set(id, inOrder)
    return inOrder
  })
}

/** Open every fold of `container`'s groups, so the rows folded away are shown and compared too. */
const unfoldEvery = (container: HTMLElement): void => {
  const folds = [
    ...container.querySelectorAll<HTMLButtonElement>('button[aria-expanded="false"]'),
  ].filter(({ textContent }) => textContent.includes('same as existing'))
  for (const fold of folds) {
    act(() => {
      fireEvent.click(fold)
    })
  }
}

/**
 * What `container` shows, as HTML: each radio's and checkbox's `checked`
 * and each option's `selected` written as attributes from the controls' own
 * state, which React sets as attributes only when it mounts them, and the
 * ids in order ({@link withIdsInOrder}).
 */
const shownHtmlOf = (container: HTMLElement): string => {
  const controls = [
    ...[...container.querySelectorAll('input')].map((input) => ({
      element: input,
      attribute: 'checked',
      isOn: input.checked,
    })),
    ...[...container.querySelectorAll('option')].map((option) => ({
      element: option,
      attribute: 'selected',
      isOn: option.selected,
    })),
  ]
  for (const { element, attribute, isOn } of controls) {
    element.removeAttribute(attribute)
    if (isOn) element.setAttribute(attribute, '')
  }
  return withIdsInOrder(container.innerHTML)
}

/** The page as it shows a review of `review`'s plan made through a new memo, rendered once. */
const coldHtmlOf = (review: Review): string => {
  const cold = ReviewMachine.startReviewing({
    fileSets: review.fileSets,
    unreadableFiles: review.unreadableFiles,
    unrecognizedFiles: review.unrecognizedFiles,
    duplicateFiles: review.duplicateFiles,
    readAt: review.readAt,
    plan: review.plan,
  }).review
  const { container, unmount } = renderInPlanContexts(pageOf(cold))
  unfoldEvery(container)
  const html = shownHtmlOf(container)
  unmount()
  return html
}

describe('the plan page through a sequence of steps', () => {
  it('should show after every step what a page rendered once from a new review shows', () => {
    fc.assert(
      fc.property(fc.array(stepArbitrary, { maxLength: 8 }), (steps) => {
        let review = ReviewMachine.startReviewing(generatedBatchOf(PRESCRIPTIONS)).review
        const warm = renderInPlanContexts(pageOf(review))
        try {
          for (const step of steps) {
            review = afterStep(review, step)
            act(() => {
              warm.rerender(pageOf(review))
            })
            unfoldEvery(warm.container)
            expect(shownHtmlOf(warm.container)).toBe(coldHtmlOf(review))
          }
        } finally {
          warm.unmount()
        }
      }),
      { numRuns: numRunsFor({ base: 20 }) }
    )
  }, 120_000)
})
