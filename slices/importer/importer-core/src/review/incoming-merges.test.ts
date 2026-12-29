import { HashMap, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { type ImportPlan, RecordKeyed } from '../domain/index.ts'
import {
  entryIn,
  fromClinic,
  fromLab,
  fromPharmacy,
  labResult,
  withMerge,
} from '../testing/incoming-merges.test-helpers.ts'
import { plannedBatchOf } from '../testing/planned-batch.test-helpers.ts'
import { planOf, resolvedOf } from '../testing/resolve-plan.test-helpers.ts'
import * as IncomingMerges from './incoming-merges.ts'
import { recordReviewOf } from './record-review.ts'
import { reviewOf } from './review.ts'

/**
 * Covers which records of a plan are merged into which, as a page that
 * lists them reads it: by the record that prevails, the records merged into
 * it straight or through another; and what a review says of each.
 */

const keyOf = RecordKeyed.keyOf

/** The three Tyras with a result: the pharmacy's merged into the lab's, then the lab's into the clinic's. */
const pharmacyIntoLabIntoClinic = (): ImportPlan.Type =>
  withMerge(
    withMerge(planOf([fromLab, fromPharmacy, fromClinic, labResult]), fromPharmacy, fromLab),
    fromLab,
    fromClinic
  )

describe('IncomingMerges.of and entriesMergedInto', () => {
  it('should hold under the record that prevails every record merged into it, straight or through another, in plan order', () => {
    // Arrange
    const plan = pharmacyIntoLabIntoClinic()

    // Act
    const incomingMerges = IncomingMerges.of(plan)

    // Assert
    expect({
      keys: [...HashMap.keys(incomingMerges)],
      intoClinic: IncomingMerges.entriesMergedInto(incomingMerges, keyOf(fromClinic)),
    }).toEqual({
      keys: [keyOf(fromClinic)],
      intoClinic: [entryIn(plan, fromLab), entryIn(plan, fromPharmacy)],
    })
  })

  it('should give no entries, one value for every record, for a record nothing is merged into', () => {
    // Arrange
    const incomingMerges = IncomingMerges.of(pharmacyIntoLabIntoClinic())

    // Act
    const [intoLab, intoResult] = [fromLab, labResult].map((fileSetRecord) =>
      IncomingMerges.entriesMergedInto(incomingMerges, keyOf(fileSetRecord))
    )

    // Assert
    expect({ intoLab, isOneValue: intoLab === intoResult }).toEqual({
      intoLab: [],
      isOneValue: true,
    })
  })
})

describe('recordReviewOf, incoming merges', () => {
  it('should list on the record that prevails the records merged into it, and name it on each of them', () => {
    // Arrange
    const plan = pharmacyIntoLabIntoClinic()
    const review = reviewOf(plannedBatchOf(plan))

    // Act
    const said = [fromClinic, fromLab, fromPharmacy, labResult].map((fileSetRecord) => {
      const { entriesMergedIntoIt, prevailingEntryIfMerged } = recordReviewOf(
        review,
        resolvedOf(review.resolution, fileSetRecord)
      )
      return { entriesMergedIntoIt: entriesMergedIntoIt.map(keyOf), prevailingEntryIfMerged }
    })

    // Assert
    const clinicEntry = entryIn(plan, fromClinic)
    expect(said).toEqual([
      {
        entriesMergedIntoIt: [keyOf(fromLab), keyOf(fromPharmacy)],
        prevailingEntryIfMerged: Option.none(),
      },
      { entriesMergedIntoIt: [], prevailingEntryIfMerged: Option.some(clinicEntry) },
      { entriesMergedIntoIt: [], prevailingEntryIfMerged: Option.some(clinicEntry) },
      { entriesMergedIntoIt: [], prevailingEntryIfMerged: Option.none() },
    ])
  })
})
