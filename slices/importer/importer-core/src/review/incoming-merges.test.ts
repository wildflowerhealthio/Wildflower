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
 * Covers the other constituents of each terminal record of a plan, as a
 * page that lists them reads it: merged into it straight or through
 * another; and what a review says of each.
 */

const keyOf = RecordKeyed.keyOf

/** The three Tyras with a result: the pharmacy's merged into the lab's, then the lab's into the clinic's. */
const pharmacyIntoLabIntoClinic = (): ImportPlan.Type =>
  withMerge(
    withMerge(planOf([fromLab, fromPharmacy, fromClinic, labResult]), fromPharmacy, fromLab),
    fromLab,
    fromClinic
  )

describe('IncomingMerges.groupedByTerminalEntry and otherConstituentsOf', () => {
  it('should hold under the terminal record each of its other constituents, straight or through another, in plan order', () => {
    // Arrange
    const plan = pharmacyIntoLabIntoClinic()

    // Act
    const incomingMerges = IncomingMerges.groupedByTerminalEntry(plan)

    // Assert
    expect({
      keys: [...HashMap.keys(incomingMerges)],
      intoClinic: IncomingMerges.otherConstituentsOf(incomingMerges, keyOf(fromClinic)),
    }).toEqual({
      keys: [keyOf(fromClinic)],
      intoClinic: [entryIn(plan, fromLab), entryIn(plan, fromPharmacy)],
    })
  })

  it('should give no entries, one value for every record, for a record nothing is merged into', () => {
    // Arrange
    const incomingMerges = IncomingMerges.groupedByTerminalEntry(pharmacyIntoLabIntoClinic())

    // Act
    const [intoLab, intoResult] = [fromLab, labResult].map((fileSetRecord) =>
      IncomingMerges.otherConstituentsOf(incomingMerges, keyOf(fileSetRecord))
    )

    // Assert
    expect({ intoLab, isOneValue: intoLab === intoResult }).toEqual({
      intoLab: [],
      isOneValue: true,
    })
  })
})

describe('recordReviewOf, incoming merges', () => {
  it('should list on the terminal record its other constituents, and name it on each of them', () => {
    // Arrange
    const plan = pharmacyIntoLabIntoClinic()
    const review = reviewOf(plannedBatchOf(plan))

    // Act
    const said = [fromClinic, fromLab, fromPharmacy, labResult].map((fileSetRecord) => {
      const { otherConstituents, terminalEntryIfMerged } = recordReviewOf(
        review,
        resolvedOf(review.resolution, fileSetRecord)
      )
      return { otherConstituents: otherConstituents.map(keyOf), terminalEntryIfMerged }
    })

    // Assert
    const clinicEntry = entryIn(plan, fromClinic)
    expect(said).toEqual([
      {
        otherConstituents: [keyOf(fromLab), keyOf(fromPharmacy)],
        terminalEntryIfMerged: Option.none(),
      },
      { otherConstituents: [], terminalEntryIfMerged: Option.some(clinicEntry) },
      { otherConstituents: [], terminalEntryIfMerged: Option.some(clinicEntry) },
      { otherConstituents: [], terminalEntryIfMerged: Option.none() },
    ])
  })
})
