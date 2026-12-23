import { FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import {
  IncomingResource,
  RecordChoice,
  RecordKeyed,
  OnePerRecord,
} from '@wildflowerhealthio/importer-core/domain'
import {
  possibleMergesOfRecord,
  type Review,
  ReviewMachine,
} from '@wildflowerhealthio/importer-core/review'
import { mergeTakingNoField } from '@wildflowerhealthio/importer-core/testing'
import { Array as Arr, Equal, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type { Row } from './automatic-choice-records/automatic-choice-record-row/automatic-choice-record-rows.ts'
import * as AutomaticChoiceSections from './automatic-choice-records/automatic-choice-sections.ts'
import * as ResourceTypeRows from './automatic-choice-records/resource-type-group/resource-type-rows.ts'
import { generatedBatchOf } from './generated-batch.test-helpers.ts'
import * as PlanPageMemo from './plan-page-memo.ts'

/**
 * Covers that the page makes again, after a choice, only the rows of the
 * records the choice resolved again or whose possible merges it made again
 * (a merge into an existing record other records contribute to is made
 * again on every review): every other row is the object the memo held, and every
 * row equals the one a new memo makes. And that a choice on a record that
 * leaves its title and whether it is added as they were leaves the rows
 * that show its title held. That the rows a memo holds are never
 * stale over any sequence of steps is covered by
 * `automatic-choice-records.warm-and-cold.test.tsx`.
 */

/** The review of the generated batch of six prescriptions, as read. */
const reviewAsRead: Review = ReviewMachine.startReviewing(generatedBatchOf(6)).review

/** Every row of `review`'s sections, made through `planPageMemo`, in the order the sections list them. */
const rowsOf = (planPageMemo: PlanPageMemo.Type, review: Review): readonly Row[] =>
  AutomaticChoiceSections.rowsByResourceTypeOf(
    AutomaticChoiceSections.sectionsFromReview(
      planPageMemo,
      review,
      PlanPageMemo.referencedRecordsOf(planPageMemo, review.resolution)
    )
  ).flatMap(ResourceTypeRows.everyRowOf)

/** `review` after `event`. */
const afterEvent = (review: Review, event: ReviewMachine.Event): Review => {
  const outcome = ReviewMachine.apply({
    state: { review, choicesNotKept: [], editsNotKept: [] },
    event,
  })
  if (outcome._tag !== 'Continues') throw new Error('A choice or an edit continues the review')
  return outcome.destination.review
}

/** `review` with the record `row` shows not added. */
const withDontAddFor = (review: Review, row: Row): Review =>
  afterEvent(
    review,
    ReviewMachine.Event.ChoiceMade({
      keys: [RecordKeyed.keyOf(row)],
      choice: RecordChoice.DontAdd(),
    })
  )

describe('PlanPageMemo.rowOf', () => {
  it('gives back, after a choice, the row it held for every record whose resolved record and possible merges the choice left alone', () => {
    // Arrange — the rows as read, held by the memo
    const planPageMemo = PlanPageMemo.emptyWithReadAt(reviewAsRead.readAt)
    const rowsAsRead = rowsOf(planPageMemo, reviewAsRead)
    const prescriptionRow = Option.getOrThrow(
      Arr.findFirst(
        rowsAsRead,
        (row) => IncomingResource.resourceTypeOf(row) === 'MedicationRequest'
      )
    )
    const reviewAfter = withDontAddFor(reviewAsRead, prescriptionRow)

    // Act
    const rowsAfter = rowsOf(planPageMemo, reviewAfter)

    // Assert
    const heldAsRead = new Set(rowsAsRead)
    const resolvedAsRead = new Set(OnePerRecord.inOrder(reviewAsRead.resolution))
    const resolvedAfter = OnePerRecord.inOrder(reviewAfter.resolution)
    const resolvedAgain = resolvedAfter.filter((resolved) => !resolvedAsRead.has(resolved))
    const mergedIntoAgain = resolvedAfter.filter((resolved) => {
      const key = RecordKeyed.keyOf(resolved)
      const appliedAsRead = possibleMergesOfRecord(reviewAsRead.possibleMerges, key).map(
        ({ intoWithContributionsApplied }) => intoWithContributionsApplied
      )
      return possibleMergesOfRecord(reviewAfter.possibleMerges, key).some(
        ({ intoWithContributionsApplied }, index) =>
          intoWithContributionsApplied !== appliedAsRead[index]
      )
    })
    const rowsMadeAnew = rowsOf(PlanPageMemo.emptyWithReadAt(reviewAfter.readAt), reviewAfter)
    expect({
      remade: new Set(rowsAfter.filter((row) => !heldAsRead.has(row)).map(RecordKeyed.keyOf)),
      equalToMadeAnew:
        rowsAfter.length === rowsMadeAnew.length &&
        Arr.zip(rowsAfter, rowsMadeAnew).every(([held, madeAnew]) => Equal.equals(held, madeAnew)),
      choiceResolvedAgain: resolvedAgain.some(
        (resolved) => RecordKeyed.keyOf(resolved) === RecordKeyed.keyOf(prescriptionRow)
      ),
    }).toEqual({
      remade: new Set([...resolvedAgain, ...mergedIntoAgain].map(RecordKeyed.keyOf)),
      equalToMadeAnew: true,
      choiceResolvedAgain: true,
    })
  })

  it('holds the rows that show a record’s title after a choice on the record that leaves its title and whether it is added as they were', () => {
    // Arrange — the rows as read, held by the memo; Tyra's merge, suggested taking her gender, takes no field
    const planPageMemo = PlanPageMemo.emptyWithReadAt(reviewAsRead.readAt)
    const rowsAsRead = rowsOf(planPageMemo, reviewAsRead)
    const tyraRow = Option.getOrThrow(
      Arr.findFirst(rowsAsRead, (row) => IncomingResource.resourceTypeOf(row) === 'Patient')
    )
    const { into: existing } = Option.getOrThrow(Arr.head(tyraRow.possibleMerges)).possibleMerge
    const reviewAfter = afterEvent(
      reviewAsRead,
      ReviewMachine.Event.ChoiceMade({
        keys: [RecordKeyed.keyOf(tyraRow)],
        choice: mergeTakingNoField(existing),
      })
    )

    // Act
    const rowsAfter = rowsOf(planPageMemo, reviewAfter)

    // Assert
    const heldAsRead = new Set(rowsAsRead)
    const keysNamingTyra = rowsAsRead
      .filter((row) => row.detail._tag === 'Text' && row.detail.text.includes(tyraRow.title))
      .map(RecordKeyed.keyOf)
    const tyraRowAfter = Option.getOrThrow(
      Arr.findFirst(rowsAfter, (row) => RecordKeyed.keyOf(row) === RecordKeyed.keyOf(tyraRow))
    )
    const remade = rowsAfter.filter((row) => !heldAsRead.has(row)).map(RecordKeyed.keyOf)
    expect({
      rowsNamingTyra: keysNamingTyra.length,
      tyraCounted: [tyraRow.label, tyraRowAfter.label],
      remadeNamingTyra: keysNamingTyra.filter((key) => remade.includes(key)),
    }).toEqual({
      rowsNamingTyra: 6,
      tyraCounted: ['Update', 'LinkToExisting'],
      remadeNamingTyra: [],
    })
  })

  it('makes again the row of a record merged into another of the import once a third merges there too, which the row’s possible merge holds', () => {
    // Arrange — three new Practitioners, the second merged into the first, its row held by the memo
    const asRead = ReviewMachine.startReviewing(generatedBatchOf(1, '', [], 3)).review
    const planPageMemo = PlanPageMemo.emptyWithReadAt(asRead.readAt)
    const [first, second, third] = rowsOf(planPageMemo, asRead).filter(({ title }) =>
      title.includes('Other')
    )
    if (first === undefined || second === undefined || third === undefined)
      throw new Error('The batch brings three more Practitioners')
    const withMergedIntoFirst = (review: Review, row: Row): Review =>
      afterEvent(
        review,
        ReviewMachine.Event.IncomingRecordPicked({
          key: RecordKeyed.keyOf(row),
          into: RecordKeyed.keyOf(first),
        })
      )
    const secondMerged = withMergedIntoFirst(asRead, second)
    rowsOf(planPageMemo, secondMerged)
    const bothMerged = withMergedIntoFirst(secondMerged, third)

    // Act
    const rows = rowsOf(planPageMemo, bothMerged)

    // Assert
    const rowsMadeAnew = rowsOf(PlanPageMemo.emptyWithReadAt(bothMerged.readAt), bothMerged)
    expect(rows).toHaveLength(rowsMadeAnew.length)
    expect(
      Arr.zip(rows, rowsMadeAnew).every(([held, madeAnew]) => Equal.equals(held, madeAnew))
    ).toBe(true)
  })

  it('makes again the row of a record merged into one no longer saved as new once that one, which it names, is renamed', () => {
    // Arrange — two new Practitioners, the second merged into the first, which is then not added
    const asRead = ReviewMachine.startReviewing(generatedBatchOf(1, '', [], 2)).review
    const planPageMemo = PlanPageMemo.emptyWithReadAt(asRead.readAt)
    const [first, second] = rowsOf(planPageMemo, asRead).filter(({ title }) =>
      title.includes('Other')
    )
    if (first === undefined || second === undefined)
      throw new Error('The batch brings two more Practitioners')
    const key = RecordKeyed.keyOf(first)
    const notInForce = withDontAddFor(
      afterEvent(
        asRead,
        ReviewMachine.Event.IncomingRecordPicked({ key: RecordKeyed.keyOf(second), into: key })
      ),
      first
    )
    const reasonLineOfSecond = (review: Review): string | undefined =>
      rowsOf(planPageMemo, review).find((row) => RecordKeyed.sameKey(row, second))?.reasonLine

    // Act
    const before = reasonLineOfSecond(notInForce)
    const after = reasonLineOfSecond(
      afterEvent(
        notInForce,
        ReviewMachine.Event.RecordEditSet({
          key,
          edit: Option.some(
            Schema.decodeUnknownSync(FhirResourceSchema)({
              resourceType: 'Practitioner',
              name: [{ text: 'Dr. Renamed' }],
            })
          ),
        })
      )
    )

    // Assert
    expect(before).toContain(`Was merged into ${first.title}, which is no longer saved as new`)
    expect(after).toContain('Was merged into Dr. Renamed, which is no longer saved as new')
  })
})
