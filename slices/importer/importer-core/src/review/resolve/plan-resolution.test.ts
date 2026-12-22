import { HashMap, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  IncomingResource,
  PlanEntry,
  RecordChoice,
  RecordDesignation,
  RecordReviewed,
  Suggestion,
  Contribution,
} from '../../domain/index.ts'
import {
  entryOf,
  samplePlan,
  stored,
  storedTyra,
  tyraA,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import * as PlanResolution from './plan-resolution.ts'

/**
 * Covers a landed record: what its entry's choice makes of its resolved
 * resource. And a resolved record's label: its choice's, a record that
 * merges into a server record's by whether anything is written for it, or
 * `Unneeded`, which writes nothing; and the id and write each label has.
 */

describe('PlanResolution.makeLandedRecord', () => {
  it('should hold what a record that merges into an existing record contributes, bringing its resolved resource', () => {
    // Arrange
    const [tyra] = samplePlan().entries
    if (tyra === undefined) throw new Error('The sample plan has three records')
    const resolved = IncomingResource.resourceOf(tyra.record)

    // Act
    const { landedChoice } = PlanResolution.makeLandedRecord(
      tyra,
      Option.none(),
      HashMap.empty(),
      resolved
    )

    // Assert
    expect(landedChoice).toEqual({
      _tag: 'MergedIntoExisting',
      contribution: Contribution.TakenFields({
        into: storedTyra,
        incomingResource: resolved,
        fieldsTaken: HashSet.make('gender'),
      }),
    })
  })

  it('should hold the resolved resource of a record saved as new, under its id if saved as new', () => {
    // Arrange
    const [, prescription] = samplePlan().entries
    if (prescription === undefined) throw new Error('The sample plan has three records')
    const resolved = IncomingResource.resourceOf(prescription.record)

    // Act
    const { landedChoice } = PlanResolution.makeLandedRecord(
      prescription,
      Option.none(),
      HashMap.empty(),
      resolved
    )

    // Assert
    expect(landedChoice).toEqual({
      _tag: 'SavedAsNew',
      newRecord: { ...resolved, id: prescription.idIfSavedAsNew },
    })
  })

  it('should hold nothing for a record that is not added, and for one with no choice', () => {
    // Arrange
    const [tyra] = samplePlan().entries
    if (tyra === undefined) throw new Error('The sample plan has three records')
    const notAdded = PlanEntry.withChoice(tyra, RecordChoice.DontAdd())
    const undecided = entryOf(
      [tyraA],
      Suggestion.make(Option.none(), Suggestion.SeveralIdentityMatches())
    )

    // Act
    const landedChoices = [notAdded, undecided].map(
      (entry) =>
        PlanResolution.makeLandedRecord(
          entry,
          Option.none(),
          HashMap.empty(),
          IncomingResource.resourceOf(entry)
        ).landedChoice
    )

    // Assert
    expect(landedChoices).toEqual([{ _tag: 'NotAdded' }, { _tag: 'Undecided' }])
  })
})

describe('PlanResolution.contributionIfMerged', () => {
  it('should give the contribution of a record that merges, and none for any other', () => {
    // Arrange — Tyra merges, the prescription is saved as new, Dr. Brown merges
    const landed = sampleLandedRecords()

    // Act
    const contributesTo = landed.map((record) =>
      Option.map(PlanResolution.contributionIfMerged(record), ({ into: existing }) => existing.id)
    )

    // Assert
    expect(contributesTo).toEqual([Option.some('p-1'), Option.none(), Option.some('pr-1')])
  })
})

describe('PlanResolution.newRecordIfSavedAsNew', () => {
  it('should hold only for a record saved as new', () => {
    // Arrange — Tyra merges, the prescription is saved as new, Dr. Brown merges
    const landed = sampleLandedRecords()

    // Act
    const savedAsNew = landed.map((record) =>
      Option.isSome(PlanResolution.newRecordIfSavedAsNew(record))
    )

    // Assert
    expect(savedAsNew).toEqual([false, true, false])
  })
})

describe('PlanResolution.makeResolvedRecord and makeUnneededRecord', () => {
  it('should label a record by its choice, or as unneeded with nothing written', () => {
    // Arrange
    const { entries } = samplePlan()

    // Act
    const resolved = entries.map((entry) => {
      const facts = PlanResolution.makeLandedRecord(
        entry,
        Option.none(),
        HashMap.empty(),
        IncomingResource.resourceOf(entry)
      )
      return [
        PlanResolution.labelOf(PlanResolution.makeResolvedRecord(facts, Option.none())),
        PlanResolution.makeUnneededRecord(facts),
      ] as const
    })

    // Assert
    expect(
      resolved.map(([label, unneeded]) => [
        label,
        PlanResolution.labelOf(unneeded),
        Option.isNone(PlanResolution.writtenOf(unneeded)),
      ])
    ).toEqual([
      ['LinkToExisting', 'Unneeded', true],
      ['Create', 'Unneeded', true],
      ['LinkToExisting', 'Unneeded', true],
    ])
  })

  it('should label a record that merges into a server record Update when something is written for it, whatever its choice takes, and LinkToExisting when nothing is', () => {
    // Arrange
    const [tyra, , drBrown] = samplePlan().entries
    if (tyra === undefined || drBrown === undefined)
      throw new Error('The sample plan has three records')
    const factsOf = (entry: PlanEntry.Type): PlanResolution.LandedRecord =>
      PlanResolution.makeLandedRecord(
        entry,
        Option.none(),
        HashMap.empty(),
        IncomingResource.resourceOf(entry)
      )
    const written = Option.some(stored({ ...tyraWire('tyra'), id: 'p-1' }))

    // Act
    const labels = [tyra, drBrown].flatMap((entry) => [
      PlanResolution.labelOf(PlanResolution.makeResolvedRecord(factsOf(entry), written)),
      PlanResolution.labelOf(PlanResolution.makeResolvedRecord(factsOf(entry), Option.none())),
    ])

    // Assert
    expect(labels).toEqual(['Update', 'LinkToExisting', 'Update', 'LinkToExisting'])
  })

  it('should give an id exactly to a record written or linked, and a write exactly to one created or updated', () => {
    // Arrange — Tyra and Dr. Brown merge, the prescription is saved as new, and one Tyra is not added and another undecided
    const [tyra, prescription, drBrown] = sampleLandedRecords()
    if (tyra === undefined || prescription === undefined || drBrown === undefined)
      throw new Error('The sample plan has three records')
    const tyraWritten = stored({ ...tyraWire('tyra'), id: 'p-1' })
    const notAdded = PlanResolution.makeLandedRecord(
      PlanEntry.withChoice(tyra.entry, RecordChoice.DontAdd()),
      Option.none(),
      HashMap.empty(),
      IncomingResource.resourceOf(tyra.entry)
    )
    const undecidedEntry = entryOf([tyraA], {
      choice: Option.none(),
      reason: Suggestion.SeveralIdentityMatches(),
    })
    const undecided = PlanResolution.makeLandedRecord(
      undecidedEntry,
      Option.none(),
      HashMap.empty(),
      IncomingResource.resourceOf(undecidedEntry)
    )
    const resolved = [
      PlanResolution.makeResolvedRecord(prescription, Option.none()),
      PlanResolution.makeResolvedRecord(tyra, Option.some(tyraWritten)),
      PlanResolution.makeResolvedRecord(drBrown, Option.none()),
      PlanResolution.makeResolvedRecord(notAdded, Option.none()),
      PlanResolution.makeResolvedRecord(undecided, Option.none()),
      PlanResolution.makeUnneededRecord(prescription),
    ]

    // Act
    const read = resolved.map((record) => ({
      label: PlanResolution.labelOf(record),
      id: PlanResolution.idIfWrittenOrLinked(record),
      written: PlanResolution.writtenOf(record),
    }))

    // Assert
    expect(read).toEqual([
      {
        label: 'Create',
        id: Option.some(prescription.entry.idIfSavedAsNew),
        written: Option.some({
          ...IncomingResource.resourceOf(prescription.entry),
          id: prescription.entry.idIfSavedAsNew,
        }),
      },
      { label: 'Update', id: Option.some('p-1'), written: Option.some(tyraWritten) },
      { label: 'LinkToExisting', id: Option.some('pr-1'), written: Option.none() },
      { label: 'DontAdd', id: Option.none(), written: Option.none() },
      { label: 'Open', id: Option.none(), written: Option.none() },
      { label: 'Unneeded', id: Option.none(), written: Option.none() },
    ])
  })

  it('should answer with its entry’s review, as reviewed and not as resolved, whatever its label', () => {
    // Arrange — Tyra, suggested a merge, chosen not to add and edited, landed with another resource as her resolved one
    const [suggested] = samplePlan().entries
    if (suggested === undefined) throw new Error('The sample plan has three records')
    const edit = { ...IncomingResource.resourceOf(suggested), gender: 'other' as const }
    const entry = PlanEntry.withEdit(
      PlanEntry.withChoice(suggested, RecordChoice.DontAdd()),
      Option.some(edit)
    )
    const landed = PlanResolution.makeLandedRecord(
      entry,
      Option.none(),
      HashMap.empty(),
      IncomingResource.resourceOf(entry)
    )

    // Act
    const reviews = [
      PlanResolution.makeResolvedRecord(landed, Option.none()),
      PlanResolution.makeUnneededRecord(landed),
    ].map((resolved) => {
      const { suggestion, chosen, edit: reviewersEdit } = RecordReviewed.reviewOf(resolved)
      return { suggestion, chosen, edit: reviewersEdit }
    })

    // Assert
    const review = {
      suggestion: suggested.suggestion,
      chosen: Option.some(RecordChoice.DontAdd()),
      edit: Option.some(edit),
    }
    expect(reviews).toEqual([review, review])
  })

  it('should answer with its entry’s designation', () => {
    // Arrange
    const landed = sampleLandedRecords()

    // Act
    const designations = landed.map((landedRecord) =>
      RecordDesignation.designationOf(
        PlanResolution.makeResolvedRecord(landedRecord, Option.none())
      )
    )

    // Assert
    expect(designations).toEqual(['tyra', 'rx-1', 'rx-1#placeholder'])
  })

  it('should list every label of a choice, then Unneeded', () => {
    // Arrange / Act
    const { labels } = PlanResolution

    // Assert
    expect(labels).toEqual([
      'Create',
      'Update',
      'MergedIntoNewRecord',
      'LinkToExisting',
      'DontAdd',
      'Open',
      'Unneeded',
    ])
  })
})

// Helpers

/** Each record of the sample plan landed, its resource as decoded. */
const sampleLandedRecords = (): readonly PlanResolution.LandedRecord[] =>
  samplePlan().entries.map((entry) =>
    PlanResolution.makeLandedRecord(
      entry,
      Option.none(),
      HashMap.empty(),
      IncomingResource.resourceOf(entry)
    )
  )
