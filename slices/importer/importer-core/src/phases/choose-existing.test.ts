import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as PlacedResource from '../pipeline/3-place/placed-resource.ts'
import {
  copyOf,
  detached,
  samplePlan,
  stored,
  storedTyra,
  storedTyraUnder,
  tyraA,
  tyraWire,
} from '../pipeline/plan/import-plan.test-helpers.ts'
import * as ImportPlan from '../pipeline/plan/import-plan.ts'
import * as RecordChoice from '../pipeline/plan/record-choice.ts'
import { chooseExisting } from './choose-existing.ts'

/**
 * Covers an existing record the reviewer picks: the record merged into it,
 * taking only the fields that fill a gap in it.
 */

/** The reviewer's merge for the record under `tyraA`'s key in `plan`: the existing record, and the fields taken. */
const tyraMergeIn = (
  plan: ImportPlan.Type
): Option.Option<{ readonly existing: unknown; readonly fieldsTaken: readonly string[] }> =>
  ImportPlan.get(plan, PlacedResource.recordKeyOf(tyraA)).pipe(
    Option.flatMap(({ chosen }) => chosen),
    Option.filter(RecordChoice.is('MergeIntoExistingRecord')),
    Option.map(({ existing, fieldsTaken }) => ({ existing, fieldsTaken: [...fieldsTaken] }))
  )

describe('chooseExisting', () => {
  it('should merge the record into the existing record picked, taking the fields that fill a gap in it', () => {
    // Arrange — the sample's Tyra states her gender; the picked record has none
    const picked = storedTyraUnder('p-9')

    // Act
    const chosen = chooseExisting(samplePlan(), PlacedResource.recordKeyOf(tyraA), picked)

    // Assert
    expect(Option.flatMap(chosen, tyraMergeIn)).toEqual(
      Option.some({ existing: picked, fieldsTaken: ['gender'] })
    )
  })

  it('should take no field that overwrites one of the existing record picked', () => {
    // Arrange — the picked record states another gender
    const picked = stored({ ...tyraWire('tyra'), id: 'p-9', gender: 'male' })

    // Act
    const chosen = chooseExisting(samplePlan(), PlacedResource.recordKeyOf(tyraA), picked)

    // Assert
    expect(Option.flatMap(chosen, tyraMergeIn)).toEqual(
      Option.some({ existing: picked, fieldsTaken: [] })
    )
  })

  it('should give nothing when the plan holds no entry for a record under the key', () => {
    // Arrange
    const ada = copyOf(detached(tyraWire('ada')), 'ada', 'c.har')

    // Act
    const chosen = chooseExisting(samplePlan(), PlacedResource.recordKeyOf(ada), storedTyra)

    // Assert
    expect(chosen).toEqual(Option.none())
  })
})
