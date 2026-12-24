import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { ImportPlan, RecordChoice, RecordKeyed } from '../domain/index.ts'
import {
  countingMinter,
  fileSetRecordOf,
  detached,
  samplePlan,
  stored,
  storedTyra,
  storedTyraUnder,
  tyraA,
  tyraWire,
} from '../testing/import-plan.test-helpers.ts'
import { chooseExisting } from './choose-existing.ts'

/**
 * Covers an existing record the reviewer picks: the record merged into it,
 * taking only the fields that fill a gap in it.
 */

/** The reviewer's merge for the record under `tyraA`'s key in `plan`: the existing record, and the fields taken. */
const tyraMergeIn = (
  plan: ImportPlan.Type
): Option.Option<{ readonly existing: unknown; readonly fieldsTaken: readonly string[] }> =>
  ImportPlan.get(plan, RecordKeyed.keyOf(tyraA)).pipe(
    Option.flatMap(({ chosen }) => chosen),
    Option.filter(RecordChoice.is('MergeIntoExistingRecord')),
    Option.map(({ existing, fieldsTaken }) => ({ existing, fieldsTaken: [...fieldsTaken] }))
  )

describe('chooseExisting', () => {
  it('should merge the record into the existing record picked, taking the fields that fill a gap in it', () => {
    // Arrange — the sample's Tyra states her gender; the picked record has none
    const picked = storedTyraUnder('p-9')

    // Act
    const chosen = chooseExisting(countingMinter(), samplePlan(), RecordKeyed.keyOf(tyraA), picked)

    // Assert
    expect(Option.flatMap(chosen, tyraMergeIn)).toEqual(
      Option.some({ existing: picked, fieldsTaken: ['gender'] })
    )
  })

  it('should take no field that overwrites one of the existing record picked', () => {
    // Arrange — the picked record states another gender
    const picked = stored({ ...tyraWire('tyra'), id: 'p-9', gender: 'male' })

    // Act
    const chosen = chooseExisting(countingMinter(), samplePlan(), RecordKeyed.keyOf(tyraA), picked)

    // Assert
    expect(Option.flatMap(chosen, tyraMergeIn)).toEqual(
      Option.some({ existing: picked, fieldsTaken: [] })
    )
  })

  it('should give nothing when the plan holds no entry for a record under the key', () => {
    // Arrange
    const ada = fileSetRecordOf(detached(tyraWire('ada')), 'ada', 'c.har')

    // Act
    const chosen = chooseExisting(
      countingMinter(),
      samplePlan(),
      RecordKeyed.keyOf(ada),
      storedTyra
    )

    // Assert
    expect(chosen).toEqual(Option.none())
  })

  it('should read the gaps off the record’s own resource, not its edit, and remove the edit', () => {
    // Arrange — the edit states a phone number the picked record lacks; the record itself does not
    const key = RecordKeyed.keyOf(tyraA)
    const picked = stored({ ...tyraWire('tyra', { gender: 'female' }), id: 'p-9' })
    const edited = ImportPlan.setEdit(
      samplePlan(),
      key,
      Option.some(
        detached(
          tyraWire('tyra', {
            gender: 'female',
            telecom: [{ system: 'phone', value: '555-0100' }],
          })
        )
      )
    )

    // Act
    const chosen = chooseExisting(countingMinter(), edited, key, picked)

    // Assert
    expect({
      merge: Option.flatMap(chosen, tyraMergeIn),
      edit: Option.flatMap(chosen, (plan) =>
        Option.map(ImportPlan.get(plan, key), ({ edit }) => Option.isSome(edit))
      ),
    }).toEqual({
      merge: Option.some({ existing: picked, fieldsTaken: [] }),
      edit: Option.some(false),
    })
  })

  it('should keep the edit when the record already merges into the existing record picked', () => {
    // Arrange — the sample's Tyra, suggested a merge into her stored record, edited
    const key = RecordKeyed.keyOf(tyraA)
    const edit = detached(tyraWire('tyra', { gender: 'other' }))
    const edited = ImportPlan.setEdit(samplePlan(), key, Option.some(edit))

    // Act
    const chosen = chooseExisting(countingMinter(), edited, key, storedTyra)

    // Assert
    expect(
      Option.flatMap(chosen, (plan) => Option.map(ImportPlan.get(plan, key), (entry) => entry.edit))
    ).toEqual(Option.some(Option.some(edit)))
  })
})
