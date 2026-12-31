import { MatchBasis } from '@wildflowerhealthio/fhir-r4/clients'
import { HumanNameAgreement } from '@wildflowerhealthio/fhir-r4/data-types'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  reasonHoldingMatchesOf,
  storedBrown,
  storedTyra,
  storedTyraUnder,
  tyraRecord,
} from '../../testing/import-plan.test-helpers.ts'
import * as RecordWithMatches from '../candidates/record-with-matches.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as PlanEntry from './plan-entry.ts'
import * as RecordChoice from './record-choice.ts'
import * as Suggestion from './suggestion.ts'

/**
 * Covers the id an entry's record is saved as new under: its provisional
 * id, moved off every match of its record.
 */

describe('PlanEntry.idIfSavedAsNew', () => {
  const tyraProvisionalId = IncomingRecord.provisionalIdOf(tyraRecord).id
  /**
   * Tyra's entry, her record matched to `matched`, saved as new by its
   * suggestion. Its reason holds the matches, none certain, when there are
   * any, and is no match when there are none.
   */
  const tyraEntryMatchedTo = (...matched: readonly FhirResourceWithId[]): PlanEntry.Type => {
    const withMatches = RecordWithMatches.make({
      record: tyraRecord,
      matches: matched.map((resource) => ({
        resource,
        basis: MatchBasis.ByNameOnly({
          nameAgreement: HumanNameAgreement.FamilyOnly(),
        }),
      })),
      matchesWithIncomingRecords: [],
    })
    return PlanEntry.make(
      withMatches.record,
      Suggestion.make(
        Option.some(RecordChoice.SaveAsNewRecord()),
        Arr.isNonEmptyReadonlyArray(withMatches.matches)
          ? reasonHoldingMatchesOf(withMatches)
          : Suggestion.NoMatch()
      )
    )
  }
  const underProvisionalId = storedTyraUnder(tyraProvisionalId)

  it('should give the record’s provisional id when no server record the entry knows of sits under it', () => {
    // Arrange
    const entry = tyraEntryMatchedTo(storedTyra)

    // Act / Assert
    expect(PlanEntry.idIfSavedAsNew(entry)).toBe(tyraProvisionalId)
  })

  it('should give another id, the same on every read, when a match sits under the provisional id', () => {
    // Arrange
    const entry = tyraEntryMatchedTo(storedTyra, underProvisionalId)

    // Act
    const ids = [
      PlanEntry.idIfSavedAsNew(entry),
      PlanEntry.idIfSavedAsNew(tyraEntryMatchedTo(storedTyra, underProvisionalId)),
    ]

    // Assert
    expect({ isProvisionalId: ids[0] === tyraProvisionalId, areSame: ids[0] === ids[1] }).toEqual({
      isProvisionalId: false,
      areSame: true,
    })
  })

  it('should keep the provisional id for a server record of another type under it, which the write would not replace', () => {
    // Arrange
    const entry = tyraEntryMatchedTo({ ...storedBrown, id: tyraProvisionalId })

    // Act / Assert
    expect(PlanEntry.idIfSavedAsNew(entry)).toBe(tyraProvisionalId)
  })

  it('should step past each match under an id it would take, one after another', () => {
    // Arrange — a match under the provisional id, then one under the id that takes its place
    const besideOne = PlanEntry.idIfSavedAsNew(tyraEntryMatchedTo(underProvisionalId))

    // Act
    const besideTwo = PlanEntry.idIfSavedAsNew(
      tyraEntryMatchedTo(underProvisionalId, storedTyraUnder(besideOne))
    )

    // Assert
    expect(new Set([tyraProvisionalId, besideOne, besideTwo]).size).toBe(3)
  })

  it('should never give the id of a match of its type', () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { maxLength: 6 }), (steps) => {
        // Arrange — each step adds a match under the id the entry would then be saved as new under, or under another
        const matched = steps.reduce<readonly FhirResourceWithId[]>(
          (soFar, isUnderIdIfSavedAsNew) => [
            ...soFar,
            storedTyraUnder(
              isUnderIdIfSavedAsNew
                ? PlanEntry.idIfSavedAsNew(tyraEntryMatchedTo(...soFar))
                : `p-${soFar.length}`
            ),
          ],
          [storedTyra, underProvisionalId]
        )

        // Act
        const id = PlanEntry.idIfSavedAsNew(tyraEntryMatchedTo(...matched))

        // Assert
        expect(matched.map((resource) => resource.id).filter((heldId) => heldId === id)).toEqual([])
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
