import {
  MatchedRecord,
  PlanEntry,
  RecordChoice,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Match, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  automaticChoiceSectionsOf,
  countingMinter,
  incomingRecordOf,
  planOfEntries,
  reviewedPlanOf,
  storedOf,
} from '../../plan.test-helpers.ts'
import {
  createAllLabel,
  HIDE_LABEL,
  sameAsExistingLine,
  setEveryLabel,
  SHOW_LABEL,
  showMoreLabel,
} from '../../wording/plan-text.ts'
import * as ResourceTypeGroupContent from './resource-type-group-content.ts'

/**
 * Covers what a resource type group reads: the menu only in a file set's section,
 * and its list in order, the listed rows shown, "Show more" while more are
 * left, the fold line while a row is folded, and the folded rows while it
 * is open.
 */

/** The wire of the `index`th Observation. */
const observationWire = (index: number): object => ({
  resourceType: 'Observation',
  status: 'final',
  code: { text: `Observation ${index}` },
})

/** A new Observation, suggested to be saved as new. */
const newObservation = (index: number): PlanEntry.Type =>
  PlanEntry.make(
    MatchedRecord.unmatched(incomingRecordOf(observationWire(index), `Observation/new-${index}`)),
    Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
  )

/** An Observation the same as the stored one carrying its identifier, suggested to link to it, so folded. */
const storedObservation = (index: number): PlanEntry.Type => {
  const stored = storedOf({ ...observationWire(index), id: `s-${index}` })
  return PlanEntry.make(
    MatchedRecord.make(countingMinter(), {
      record: incomingRecordOf(observationWire(index), `Observation/same-${index}`),
      candidates: [{ resource: stored, grade: 'certain', by: 'identifier' }],
      serverRecordUnderDerivedId: Option.none(),
    }),
    Suggestion.make(
      Option.some(RecordChoice.mergeTakingNoField(stored)),
      Suggestion.OneIdentifierMatch()
    )
  )
}

/** The Observation group of eight new Observations and two folded ones. */
const group = Option.getOrThrow(
  Arr.head(
    automaticChoiceSectionsOf(
      reviewedPlanOf(
        planOfEntries([
          ...Arr.makeBy(8, newObservation),
          ...Arr.makeBy(2, (index) => storedObservation(8 + index)),
        ])
      )
    ).flatMap(({ groups }) => groups)
  )
)

/** How `items` read: a row by its title, anything else by its tag and text. */
const itemsRead = (items: readonly ResourceTypeGroupContent.ListItem[]): readonly string[] =>
  items.map((item) =>
    Match.value(item).pipe(
      Match.tag('Row', ({ row }) => row.title),
      Match.tag('ShowMore', ({ label }) => `ShowMore: ${label}`),
      Match.tag(
        'Fold',
        ({ line, action, isExpanded }) => `Fold: ${line} / ${action} / ${String(isExpanded)}`
      ),
      Match.exhaustive
    )
  )

describe('ResourceTypeGroupContent.of', () => {
  it('lists the first rows, Show more and the fold line, with the menu in a file set', () => {
    const content = ResourceTypeGroupContent.of({
      group,
      sectionTag: 'FileSet',
      shown: ResourceTypeGroupContent.FIRST_PAGE_SIZE,
      isUnfolded: false,
    })

    expect({ menu: content.menu, items: itemsRead(content.items) }).toEqual({
      menu: Option.some({ label: setEveryLabel('Observation'), createAll: createAllLabel(10) }),
      items: [
        ...group.listed
          .slice(0, ResourceTypeGroupContent.FIRST_PAGE_SIZE)
          .map(({ title }) => title),
        `ShowMore: ${showMoreLabel(2)}`,
        `Fold: ${sameAsExistingLine(2)} / ${SHOW_LABEL} / false`,
      ],
    })
  })

  it('lists every row and the folded ones once shown and open, with no menu outside a file set', () => {
    const content = ResourceTypeGroupContent.of({
      group,
      sectionTag: 'People',
      shown: 8,
      isUnfolded: true,
    })

    expect({ menu: content.menu, items: itemsRead(content.items) }).toEqual({
      menu: Option.none(),
      items: [
        ...group.listed.map(({ title }) => title),
        `Fold: ${sameAsExistingLine(2)} / ${HIDE_LABEL} / true`,
        ...group.folded.map(({ title }) => title),
      ],
    })
  })
})
