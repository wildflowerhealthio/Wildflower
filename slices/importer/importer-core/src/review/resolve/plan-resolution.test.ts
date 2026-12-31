import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { HashMap, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  ImportPlan,
  IncomingResource,
  PlanEntry,
  RecordChoice,
  RecordDesignation,
  RecordKeyed,
  RecordReviewed,
  Contribution,
  Suggestion,
} from '../../domain/index.ts'
import {
  entryIn,
  fromLab,
  fromPharmacy,
  labResult,
  pharmacyIntoLab,
  storedTyra as storedLabTyra,
} from '../../testing/combined-records.test-helpers.ts'
import {
  samplePlan,
  stored,
  storedTyra,
  undecidedTyraEntry,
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
    const { landedChoice } = landedOf(tyra, resolved)

    // Assert
    expect(landedChoice).toEqual(
      Option.some({
        _tag: 'MergedIntoExisting',
        contribution: Contribution.TakenFields({
          existing: storedTyra,
          incomingResource: resolved,
          fieldsTaken: HashSet.make('gender'),
        }),
      })
    )
  })

  it('should hold the resolved resource of a record saved as new, under its id if saved as new', () => {
    // Arrange
    const [, prescription] = samplePlan().entries
    if (prescription === undefined) throw new Error('The sample plan has three records')
    const resolved = IncomingResource.resourceOf(prescription.record)

    // Act
    const { landedChoice } = landedOf(prescription, resolved)

    // Assert
    expect(landedChoice).toEqual(
      Option.some({
        _tag: 'SavedAsNew',
        newRecord: { ...resolved, id: PlanEntry.idIfSavedAsNew(prescription) },
      })
    )
  })

  it('should hold that a record not added is not, and nothing for one with no choice', () => {
    // Arrange
    const [tyra] = samplePlan().entries
    if (tyra === undefined) throw new Error('The sample plan has three records')
    const notAdded = PlanEntry.withChoice(tyra, RecordChoice.DontAdd())
    const undecided = undecidedTyraEntry()

    // Act
    const landedChoices = [notAdded, undecided].map((entry) => landedOf(entry).landedChoice)

    // Assert
    expect(landedChoices).toEqual([Option.some({ _tag: 'NotAdded' }), Option.none()])
  })
})

describe('PlanResolution.makeLandedRecord, a record combined into an incoming record', () => {
  /** The pharmacy's Tyra landed, combined into the lab's, which has `choice`. */
  const pharmacyLandedWithLab = (
    choice: Option.Option<RecordChoice.Type>
  ): PlanResolution.LandedRecord => {
    const plan = pharmacyIntoLab()
    const lab = entryIn(plan, fromLab)
    const terminal = Option.match(choice, {
      onNone: () =>
        PlanEntry.make(lab.record, Suggestion.make(Option.none(), lab.suggestion.reason)),
      onSome: (chosen) => PlanEntry.withChoice(lab, chosen),
    })
    return PlanResolution.makeLandedRecord(
      entryIn(plan, fromPharmacy),
      Option.some(terminal),
      HashMap.empty(),
      fromPharmacy.resource
    )
  }

  it('should hold what the choice of the terminal record makes of the combined record’s resource', () => {
    // Arrange
    const choices = [
      Option.some(RecordChoice.SaveAsNewRecord()),
      Option.some(RecordChoice.mergeTakingEveryField(storedLabTyra, [])),
      Option.some(RecordChoice.DontAdd()),
      Option.none(),
    ]

    // Act
    const landedChoices = choices.map((choice) => pharmacyLandedWithLab(choice).landedChoice)

    // Assert
    expect(landedChoices).toEqual([
      Option.some({
        _tag: 'CombinedIntoNew',
        newRecordKey: RecordKeyed.keyOf(fromLab),
        newRecordId: fromLab.provisionalId.id,
        resolvedResource: fromPharmacy.resource,
      }),
      Option.some({
        _tag: 'MergedIntoExisting',
        contribution: Contribution.TakenFields({
          existing: storedLabTyra,
          incomingResource: fromPharmacy.resource,
          fieldsTaken: HashSet.empty(),
        }),
      }),
      Option.some({ _tag: 'NotAdded' }),
      Option.none(),
    ])
  })

  it('should take no field of the combined record into the server record the terminal record takes fields into', () => {
    // Arrange
    const takingGender = RecordChoice.MergeIntoExistingRecord({
      existing: storedLabTyra,
      fieldsTaken: HashSet.make('gender', 'telecom'),
    })

    // Act
    const contribution = PlanResolution.contributionIfMerged(
      pharmacyLandedWithLab(Option.some(takingGender))
    )

    // Assert
    expect(contribution).toEqual(
      Option.some(
        Contribution.TakenFields({
          existing: storedLabTyra,
          incomingResource: fromPharmacy.resource,
          fieldsTaken: HashSet.empty(),
        })
      )
    )
  })

  it('should hold nothing decided when the record has no terminal entry', () => {
    // Arrange
    const plan = pharmacyIntoLab()

    // Act
    const { landedChoice } = PlanResolution.makeLandedRecord(
      entryIn(plan, fromPharmacy),
      Option.none(),
      HashMap.empty(),
      fromPharmacy.resource
    )

    // Assert
    expect(landedChoice).toEqual(Option.none())
  })
})

describe('PlanResolution.combinationIntoNewOf, literalReferenceIfAdded and isUndecided', () => {
  it('should read each landed choice: the new record combined into, the literal it is written under, and whether nothing is decided', () => {
    // Arrange — the lab's Tyra saved as new, the pharmacy's combined into it, a result not added, and Tyra merged into her stored record, and undecided
    const plan = ImportPlan.choose(
      pharmacyIntoLab(),
      [RecordKeyed.keyOf(labResult)],
      RecordChoice.DontAdd()
    )
    const [tyraMerging] = samplePlan().entries
    if (tyraMerging === undefined) throw new Error('The sample plan has three records')
    const landed = [
      ...[fromLab, fromPharmacy, labResult].map((fileSetRecord) => {
        const entry = entryIn(plan, fileSetRecord)
        return PlanResolution.makeLandedRecord(
          entry,
          ImportPlan.terminalEntryOf(plan, entry),
          HashMap.empty(),
          IncomingResource.resourceOf(entry)
        )
      }),
      landedOf(tyraMerging),
      landedOf(undecidedTyraEntry()),
    ]

    // Act
    const read = landed.map((record) => ({
      combinedInto: Option.map(
        PlanResolution.combinationIntoNewOf(record),
        ({ newRecordKey }) => newRecordKey
      ),
      literal: PlanResolution.literalReferenceIfAdded(record),
      isUndecided: PlanResolution.isUndecided(
        PlanResolution.makeResolvedRecord(record, Option.none())
      ),
    }))

    // Assert
    const labLiteral = `Patient/${fromLab.provisionalId.id}`
    expect(read).toEqual([
      { combinedInto: Option.none(), literal: Option.some(labLiteral), isUndecided: false },
      {
        combinedInto: Option.some(RecordKeyed.keyOf(fromLab)),
        literal: Option.some(labLiteral),
        isUndecided: false,
      },
      { combinedInto: Option.none(), literal: Option.none(), isUndecided: false },
      { combinedInto: Option.none(), literal: Option.some('Patient/p-1'), isUndecided: false },
      { combinedInto: Option.none(), literal: Option.none(), isUndecided: true },
    ])
  })
})

describe('PlanResolution.contributionIfMerged', () => {
  it('should give the contribution of a record that merges, and none for any other', () => {
    // Arrange — Tyra merges, the prescription is saved as new, Dr. Brown merges
    const landed = sampleLandedRecords()

    // Act
    const contributesTo = landed.map((record) =>
      Option.map(PlanResolution.contributionIfMerged(record), ({ existing }) => existing.id)
    )

    // Assert
    expect(contributesTo).toEqual([Option.some('p-1'), Option.none(), Option.some('pr-1')])
  })
})

describe('PlanResolution.newRecordIfSavedAsNew', () => {
  it('should give the new record of a record saved as new, and none for any other', () => {
    // Arrange — Tyra merges, the prescription is saved as new, Dr. Brown merges
    const landed = sampleLandedRecords()

    // Act
    const newRecords = landed.map(PlanResolution.newRecordIfSavedAsNew)

    // Assert
    const [, prescription] = landed
    if (prescription === undefined) throw new Error('The sample plan has three records')
    expect(newRecords).toEqual([
      Option.none(),
      Option.some({
        ...IncomingResource.resourceOf(prescription),
        id: PlanEntry.idIfSavedAsNew(prescription.entry),
      }),
      Option.none(),
    ])
  })
})

describe('PlanResolution.makeResolvedRecord and makeUnneededRecord', () => {
  it('should label a record by its choice, or as unneeded with nothing written', () => {
    // Arrange
    const { entries } = samplePlan()

    // Act
    const resolved = entries.map((entry) => {
      const facts = landedOf(entry)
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
    const factsOf = (entry: PlanEntry.Type): PlanResolution.LandedRecord => landedOf(entry)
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
    const notAdded = landedOf(PlanEntry.withChoice(tyra.entry, RecordChoice.DontAdd()))
    const undecided = landedOf(undecidedTyraEntry())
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
        id: Option.some(PlanEntry.idIfSavedAsNew(prescription.entry)),
        written: Option.some({
          ...IncomingResource.resourceOf(prescription.entry),
          id: PlanEntry.idIfSavedAsNew(prescription.entry),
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
    const landed = landedOf(entry)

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
      'CombinedIntoNewRecord',
      'LinkToExisting',
      'DontAdd',
      'CombinedIntoUndecidedRecord',
      'Open',
      'Unneeded',
    ])
  })
})

// Helpers

/**
 * The record of `entry`, combined into no incoming record so that it is its
 * own terminal record, landed with `resolved` as its resolved resource: its resource
 * as decoded unless given.
 */
const landedOf = (
  entry: PlanEntry.Type,
  resolved: FhirResource = IncomingResource.resourceOf(entry)
): PlanResolution.LandedRecord =>
  PlanResolution.makeLandedRecord(entry, Option.some(entry), HashMap.empty(), resolved)

/** Each record of the sample plan landed, its resource as decoded. */
const sampleLandedRecords = (): readonly PlanResolution.LandedRecord[] =>
  samplePlan().entries.map((entry) => landedOf(entry))
