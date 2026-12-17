import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { FhirResourceSchema, type FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  Difference,
  FileSet,
  ImportPlan,
  type IncomingRecord,
  IncomingResource,
  FileSetRecord,
  PlanEntry,
  RecordChoice,
  RecordReviewed,
  RecordKeyed,
  RecordWithCandidates,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { type FormatKind, formatKinds } from '@wildflowerhealthio/importer-core/formats'
import { FileSetNote, type PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, Equal, FastCheck as fc, Option, ParseResult, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { formatRegistry } from '../../registry.ts'
import { recordKeyText } from '../manual-inspection-record-card-ids.ts'
import {
  automaticChoiceSectionsOf,
  countingMinter,
  emptyPickedFile,
  fileSetIdOf,
  observationPlanOf,
  observationRowsOf,
  planOfEntries,
  readUnderDefaultSettings,
  recordOfFileSetRecords,
  exactMatches,
  incomingRecordOf,
  reviewedPlanOf,
  storedOf,
  suggestedPlanOf,
} from '../plan.test-helpers.ts'
import type * as AutomaticChoiceRecordRows from './automatic-choice-record-row/automatic-choice-record-rows.ts'
import * as AutomaticChoiceSections from './automatic-choice-sections.ts'
import * as ResourceTypeRows from './resource-type-group/resource-type-rows.ts'

/** The types the arbitrary plans' records are of: the two people types and two others. */
const RESOURCE_TYPES = ['Patient', 'Practitioner', 'Observation', 'MedicationRequest'] as const

type ResourceTypeOfRecord = (typeof RESOURCE_TYPES)[number]

/** A record's wire of `resourceType`, told apart by `title`, without an id. */
const wireOf = (resourceType: ResourceTypeOfRecord, title: string): object =>
  ({
    Patient: { resourceType, name: [{ family: title }] },
    Practitioner: { resourceType, name: [{ family: title }] },
    Observation: { resourceType, status: 'final', code: { text: title } },
    MedicationRequest: {
      resourceType,
      status: 'active',
      intent: 'order',
      subject: { display: 'Tyra Banks' },
      medicationCodeableConcept: { text: title },
    },
  })[resourceType]

/**
 * What one arbitrary record is: its type, its file, another file that brings
 * a file-set record of it first, whether its last file-set record is implied, its suggestion's
 * reason, and the reviewer's choice.
 */
interface RecordShape {
  readonly resourceType: ResourceTypeOfRecord
  readonly fileName: string
  readonly alsoIn: Option.Option<string>
  readonly isImplied: boolean
  readonly reason: Suggestion.Reason['_tag']
  /** Whether the import gives the record a field its existing record lacks. */
  readonly differs: boolean
  readonly chosen: 'None' | 'SaveAsNewRecord' | 'DontAdd' | 'MergeIntoExisting'
}

/** The files the arbitrary records come from. */
const FILE_NAMES = ['a.har', 'b.har', 'c.har'] as const

/** A record's file, and perhaps another file that brings it first. */
const arbitraryFiles: fc.Arbitrary<Pick<RecordShape, 'fileName' | 'alsoIn'>> = fc
  .constantFrom(...FILE_NAMES)
  .chain((fileName) =>
    fc.record({
      fileName: fc.constant(fileName),
      alsoIn: fc
        .option(fc.constantFrom(...FILE_NAMES.filter((other) => other !== fileName)), {
          nil: undefined,
        })
        .map(Option.fromNullable),
    })
  )

const arbitraryShape: fc.Arbitrary<RecordShape> = fc
  .record({
    resourceType: fc.constantFrom(...RESOURCE_TYPES),
    files: arbitraryFiles,
    isImplied: fc.boolean(),
    reason: fc.constantFrom<RecordShape['reason']>(
      'SeveralIdentityMatches',
      'OneIdentityMatch',
      'NoMatch',
      'NameMatchReferenced',
      'NameMatchNotReferenced'
    ),
    differs: fc.boolean(),
    chosen: fc.constantFrom<RecordShape['chosen']>(
      'None',
      'SaveAsNewRecord',
      'DontAdd',
      'MergeIntoExisting'
    ),
  })
  .map(({ files, ...shape }) => ({ ...files, ...shape }))

/**
 * The file `shape`'s resource is taken from: its own file, unless its own
 * only names it and another file brings it first.
 */
const takenFromFileOf = ({ fileName, alsoIn, isImplied }: RecordShape): string =>
  isImplied ? Option.getOrElse(alsoIn, () => fileName) : fileName

/**
 * The record of the wire `fields` under the provisional id `provisionalId`: a decoded
 * file-set record from `alsoIn` first, when given, then a file-set record from `fileName`,
 * an implied file-set record when `isImplied`.
 */
const recordOf = (
  fields: object,
  provisionalId: string,
  { fileName, alsoIn, isImplied }: Pick<RecordShape, 'fileName' | 'alsoIn' | 'isImplied'>
): IncomingRecord.Type => {
  const resource: FileSetRecord.Type['resource'] = {
    ...Schema.decodeUnknownSync(FhirResourceSchema)({ id: provisionalId, ...fields }),
    id: null,
  }
  const fileSetRecordFrom = (file: string, isImpliedInFile: boolean): FileSetRecord.Type =>
    FileSetRecord.fromParts({
      fileSetId: fileSetIdOf('har', [emptyPickedFile(0, file)]),
      batchScopedKey: provisionalId,
      designation: `${resource.resourceType}/${provisionalId}`,
      isImplied: isImpliedInFile,
      resource,
      sourceUrl: Option.none(),
      provisionalId: { _tag: 'Minted', id: provisionalId },
    })
  return recordOfFileSetRecords([
    ...Option.toArray(Option.map(alsoIn, (file) => fileSetRecordFrom(file, false))),
    fileSetRecordFrom(fileName, isImplied),
  ])
}

/**
 * The record of `shape`, the `index`th of its plan: one server record of
 * its type it could merge into (two for several identifier matches), the
 * suggestion its reason makes, and the reviewer's choice.
 */
const entryOf = (shape: RecordShape, index: number): PlanEntry.Type => {
  const title = `record-${index}`
  const existing: FhirResourceWithId = storedOf({
    ...wireOf(shape.resourceType, title),
    id: `s-${index}`,
  })
  const other: FhirResourceWithId = storedOf({
    ...wireOf(shape.resourceType, title),
    id: `t-${index}`,
  })
  const record = recordOf(
    { ...wireOf(shape.resourceType, title), ...(shape.differs ? { language: 'en' } : {}) },
    `stage-${index}`,
    shape
  )
  const fuzzyMatch = ResourceMatch.FuzzyMatches({
    matches: [{ resource: existing, grade: 'probable' }],
  })
  const linkExisting = RecordChoice.mergeTakingNoField(existing)
  const differences = shape.differs ? [Difference.FillsGap({ field: 'language' })] : []
  const { searchResult, suggestion } = {
    SeveralIdentityMatches: {
      searchResult: ResourceMatch.ExactMatches({ resources: [existing, other] }),
      suggestion: Suggestion.make(Option.none(), Suggestion.SeveralIdentityMatches()),
    },
    OneIdentityMatch: {
      searchResult: ResourceMatch.ExactMatches({ resources: [existing] }),
      suggestion: Suggestion.make(
        Option.some(RecordChoice.mergeFillingGaps(existing, differences)),
        Suggestion.OneIdentityMatch({ differences, identifiersAdded: [] })
      ),
    },
    NoMatch: {
      searchResult: ResourceMatch.NothingFound(),
      suggestion: Suggestion.make(
        Option.some(RecordChoice.SaveAsNewRecord()),
        Suggestion.NoMatch()
      ),
    },
    NameMatchReferenced: {
      searchResult: fuzzyMatch,
      suggestion: Suggestion.make(Option.some(linkExisting), Suggestion.NameMatchReferenced()),
    },
    NameMatchNotReferenced: {
      searchResult: fuzzyMatch,
      suggestion: Suggestion.make(
        Option.some(RecordChoice.SaveAsNewRecord()),
        Suggestion.NameMatchNotReferenced()
      ),
    },
  }[shape.reason]
  const entry = PlanEntry.make(
    RecordWithCandidates.make(countingMinter(), {
      record: record,
      searchResult,
      serverRecordUnderDerivedId: Option.none(),
    }),
    suggestion
  )
  const chosen = {
    None: Option.none(),
    SaveAsNewRecord: Option.some(RecordChoice.SaveAsNewRecord()),
    DontAdd: Option.some(RecordChoice.DontAdd()),
    MergeIntoExisting: Option.some(linkExisting),
  }[shape.chosen]
  return Option.match(chosen, {
    onNone: () => entry,
    onSome: (choice) => PlanEntry.withChoice(entry, choice),
  })
}

/** The plan of `shapes`, in order. */
const planOf = (shapes: readonly RecordShape[]): ImportPlan.Type =>
  planOfEntries(shapes.map(entryOf))

/** The key of a row's record as text. */
const keyTextOf = (row: AutomaticChoiceRecordRows.Row): string =>
  recordKeyText(RecordKeyed.keyOf(row))

const arbitraryPlan = fc.array(arbitraryShape, { maxLength: 24 }).map(planOf)

describe('automaticChoiceSectionsOf', () => {
  it('lists every record that needs no decision in exactly one group, and none that needs one', () => {
    fc.assert(
      fc.property(arbitraryPlan, (plan) => {
        const rows = AutomaticChoiceSections.rowsByResourceTypeOf(
          automaticChoiceSectionsOf(reviewedPlanOf(plan))
        ).flatMap(ResourceTypeRows.everyRowOf)
        expect(rows.map(keyTextOf).toSorted()).toEqual(
          plan.entries
            .filter((entry) => !RecordReviewed.isAskedOfReviewer(entry))
            .map(({ record }) => recordKeyText(RecordKeyed.keyOf(record)))
            .toSorted()
        )
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('holds exactly the Patients and Practitioners among the people, and each other record in the one section of the file its resource is taken from', () => {
    fc.assert(
      fc.property(fc.array(arbitraryShape, { maxLength: 24 }), (shapes) => {
        const plan = planOf(shapes)
        const { people, fileSets } = automaticChoiceSectionsOf(reviewedPlanOf(plan))
        expect(people.map(({ resourceType }) => resourceType)).toEqual(
          ['Patient', 'Practitioner'].filter((type) =>
            plan.entries.some(
              (entry) =>
                !RecordReviewed.isAskedOfReviewer(entry) &&
                IncomingResource.resourceTypeOf(entry) === type
            )
          )
        )
        for (const fileSet of fileSets) {
          for (const row of fileSet.rowsByResourceType.flatMap(ResourceTypeRows.everyRowOf)) {
            expect(['Patient', 'Practitioner']).not.toContain(IncomingResource.resourceTypeOf(row))
            const shape = Option.getOrThrow(
              Arr.get(shapes, Number(keyTextOf(row).split('stage-')[1]))
            )
            expect(fileSet.placed.pickedFiles.map(({ fileName }) => fileName)).toEqual([
              takenFromFileOf(shape),
            ])
          }
        }
        const fileSetIds = fileSets.map(({ placed }) => placed.id)
        expect(Arr.dedupe(fileSetIds)).toEqual(fileSetIds)
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('lists changed rows first, and folds exactly the unchanged identifier matches with nothing to merge', () => {
    fc.assert(
      fc.property(fc.array(arbitraryShape, { maxLength: 24 }), (shapes) => {
        const plan = planOf(shapes)
        const resourceTypeRows = AutomaticChoiceSections.rowsByResourceTypeOf(
          automaticChoiceSectionsOf(reviewedPlanOf(plan))
        )
        for (const { listed } of resourceTypeRows) {
          const changed = listed.map(RecordReviewed.isChanged)
          expect(changed).toEqual(changed.toSorted((left, right) => Number(right) - Number(left)))
        }
        const shapeOf = (row: AutomaticChoiceRecordRows.Row): RecordShape | undefined =>
          shapes[Number(keyTextOf(row).split('stage-')[1])]
        const isFoldedShape = (shape: RecordShape | undefined): boolean =>
          shape?.reason === 'OneIdentityMatch' &&
          !shape.differs &&
          (shape.chosen === 'None' || shape.chosen === 'MergeIntoExisting')
        expect(
          resourceTypeRows
            .flatMap(({ folded }) => folded)
            .map(shapeOf)
            .every(isFoldedShape)
        ).toBe(true)
        expect(
          resourceTypeRows
            .flatMap(({ listed }) => listed)
            .map(shapeOf)
            .some(isFoldedShape)
        ).toBe(false)
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('lists a group’s changed rows first, each part by label, updated, new, not added, then linked, and in plan order among equals', () => {
    // Arrange
    const shape = (
      reason: Suggestion.Reason['_tag'],
      chosen: RecordShape['chosen'],
      differs = false
    ): RecordShape => ({
      resourceType: 'Observation',
      fileName: 'a.har',
      alsoIn: Option.none(),
      isImplied: false,
      reason,
      differs,
      chosen,
    })
    const plan = planOf([
      shape('OneIdentityMatch', 'None', true),
      shape('NoMatch', 'None'),
      shape('NameMatchNotReferenced', 'None'),
      shape('NoMatch', 'DontAdd'),
      shape('NoMatch', 'None'),
      shape('OneIdentityMatch', 'MergeIntoExisting', true),
    ])

    // Act
    const [observationRows] = AutomaticChoiceSections.rowsByResourceTypeOf(
      automaticChoiceSectionsOf(reviewedPlanOf(plan))
    )

    // Assert — the changed rows first, not added before linked; then the
    // update before the new records
    expect(
      observationRows?.listed.map((row) => [
        Number(keyTextOf(row).split('stage-')[1]),
        row.label,
        RecordReviewed.isChanged(row),
      ])
    ).toEqual([
      [3, 'DontAdd', true],
      [5, 'LinkToExisting', true],
      [0, 'Update', false],
      [1, 'Create', false],
      [2, 'Create', false],
      [4, 'Create', false],
    ])
  })
})

describe('automaticChoiceSectionsOf, a record the reviewer edited', () => {
  /** An identifier match the same as its existing record, and so folded. */
  const sameAsExisting: RecordShape = {
    resourceType: 'Observation',
    fileName: 'a.har',
    alsoIn: Option.none(),
    isImplied: false,
    reason: 'OneIdentityMatch',
    differs: false,
    chosen: 'None',
  }

  /** `plan` with its `index`th record, an Observation, edited to another status. */
  const withEdited = (plan: ImportPlan.Type, index: number): ImportPlan.Type =>
    ImportPlan.setEdit(
      plan,
      RecordKeyed.keyOf(Option.getOrThrow(Arr.get(plan.entries, index))),
      Option.some(
        Schema.decodeUnknownSync(FhirResourceSchema)({
          ...wireOf('Observation', `record-${index}`),
          status: 'amended',
        })
      )
    )

  /** The rows of each resource type of `plan`'s automatic-choice sections. */
  const rowsOf = (plan: ImportPlan.Type): readonly ResourceTypeRows.Type[] =>
    AutomaticChoiceSections.rowsByResourceTypeOf(automaticChoiceSectionsOf(reviewedPlanOf(plan)))

  it('lists an edited record first among its resource type’s rows, though its choice is its suggestion’s', () => {
    // Arrange
    const plan = planOf([
      { ...sameAsExisting, reason: 'NoMatch' },
      { ...sameAsExisting, reason: 'NoMatch' },
    ])

    // Act
    const [rows] = rowsOf(withEdited(plan, 1))

    // Assert
    expect(
      rows?.listed.map((row) => [
        Number(keyTextOf(row).split('stage-')[1]),
        RecordReviewed.isEdited(row),
        RecordReviewed.isChanged(row),
      ])
    ).toEqual([
      [1, true, false],
      [0, false, false],
    ])
  })

  it('takes a record the same as its existing record out of the fold once it is edited, as an update', () => {
    // Arrange
    const plan = planOf([sameAsExisting, sameAsExisting])

    // Act
    const [before] = rowsOf(plan)
    const [after] = rowsOf(withEdited(plan, 0))

    // Assert
    const shown = (rows: ResourceTypeRows.Type | undefined): unknown => ({
      listed: rows?.listed.map((row) => [keyTextOf(row).split('stage-')[1], row.label]),
      folded: rows?.folded.map((row) => keyTextOf(row).split('stage-')[1]),
    })
    expect([shown(before), shown(after)]).toEqual([
      { listed: [], folded: ['0', '1'] },
      { listed: [['0', 'Update']], folded: ['1'] },
    ])
  })

  it('gives an edited record a row that is not equal to its row before the edit', () => {
    // Arrange
    const plan = planOf([{ ...sameAsExisting, reason: 'NoMatch' }])
    const rowOf = (edited: ImportPlan.Type): AutomaticChoiceRecordRows.Row | undefined =>
      rowsOf(edited)[0]?.listed[0]

    // Act / Assert
    expect([
      Equal.equals(rowOf(plan), rowOf(plan)),
      Equal.equals(rowOf(plan), rowOf(withEdited(plan, 0))),
    ]).toEqual([true, false])
  })
})

describe('automaticChoiceSectionsOf, two records merging into one existing record', () => {
  /** A Practitioner's wire, keyed by each of `keys`, named Ames, with `fields` over it. */
  const amesWire = (keys: readonly string[], fields: object = {}): object => ({
    resourceType: 'Practitioner',
    identifier: keys.map((value) => ({ system: 'https://a.example/id', value })),
    name: [{ family: 'Ames', given: ['Ann'] }],
    ...fields,
  })

  /**
   * Two records of Dr Ames, found by identifier as one stored Practitioner
   * that carries both their identifiers: the first stating a gender the
   * stored one lacks, so its merge is suggested to take it, the second the
   * same as the stored one.
   */
  const plan = suggestedPlanOf(
    [
      incomingRecordOf(amesWire(['ames-a'], { gender: 'female' }), 'Dr Ames gendered'),
      incomingRecordOf(amesWire(['ames-b']), 'Dr Ames as stored'),
    ].map(
      (record) =>
        [record, exactMatches(storedOf(amesWire(['ames-a', 'ames-b'], { id: 's-ames' })))] as const
    )
  )

  /** Which of the Practitioner rows of `planAsReviewed` are listed and which folded, by title. */
  const shownIn = (planAsReviewed: ImportPlan.Type): unknown => {
    const [rows] = AutomaticChoiceSections.rowsByResourceTypeOf(
      automaticChoiceSectionsOf(reviewedPlanOf(planAsReviewed))
    )
    return {
      listed: rows?.listed.map(({ entry }) => entry.record.designation),
      folded: rows?.folded.map(({ entry }) => entry.record.designation),
    }
  }

  it('folds the record the same as the existing record whatever the reviewer chooses for the other', () => {
    // Arrange
    const gendered = Option.getOrThrow(Arr.head(plan.entries))

    // Act
    const shown = [
      plan,
      ImportPlan.choose(plan, [RecordKeyed.keyOf(gendered)], RecordChoice.DontAdd()),
    ].map(shownIn)

    // Assert
    expect(shown).toEqual([
      { listed: ['Dr Ames gendered'], folded: ['Dr Ames as stored'] },
      { listed: ['Dr Ames gendered'], folded: ['Dr Ames as stored'] },
    ])
  })
})

describe('automaticChoiceSectionsOf, a file set’s notes and settings', () => {
  /** An Observation of `file`, read by `format`, the plan's suggestion for it a decision or a new record. */
  const observationOf = (
    format: FormatKind,
    file: PickedFile.WithContentHash,
    reason: 'NameMatchReferenced' | 'NoMatch'
  ): PlanEntry.Type => {
    const fileSetRecord = FileSetRecord.fromParts({
      fileSetId: fileSetIdOf(format, [file]),
      batchScopedKey: `${file.id}/observation`,
      designation: `Observation of ${file.fileName}`,
      isImplied: false,
      resource: {
        ...Schema.decodeUnknownSync(FhirResourceSchema)({
          ...wireOf('Observation', file.fileName),
          id: 'stage',
        }),
        id: null,
      },
      sourceUrl: Option.none(),
      provisionalId: { _tag: 'Minted', id: `stage-${file.id}` },
    })
    return PlanEntry.make(
      RecordWithCandidates.nothingFound(recordOfFileSetRecords([fileSetRecord])),
      reason === 'NoMatch'
        ? Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
        : Suggestion.make(Option.none(), Suggestion.NameMatchReferenced())
    )
  }

  const withRow = emptyPickedFile(0, 'with-row.har')
  const withNotes = emptyPickedFile(1, 'with-notes.har')
  const withNothing = emptyPickedFile(2, 'with-nothing.har')
  const report = emptyPickedFile(3, 'report.pdf')
  const unreadableReport = emptyPickedFile(4, 'unreadable.pdf')
  const unreadableHar = emptyPickedFile(5, 'unreadable.har')
  const withActionOnly = emptyPickedFile(6, 'with-action.har')
  const routineNote = FileSetNote.routine('Matched no importer: https://example.test/a')
  const actionNote = FileSetNote.actionRequired('Import only one of them.')

  /**
   * A HAR with a row, one whose only record needs a decision but whose
   * decode noted something routine and something action-required, one whose
   * only record needs a decision, one unreadable, one whose only record needs
   * a decision and whose only note is action-required; a LifeLabs report
   * whose only record needs a decision, and one unreadable.
   */
  const review = (): AutomaticChoiceSections.ReviewedPlan => {
    const plan = planOfEntries([
      observationOf('har', withRow, 'NoMatch'),
      observationOf('har', withNotes, 'NameMatchReferenced'),
      observationOf('har', withNothing, 'NameMatchReferenced'),
      observationOf('har', withActionOnly, 'NameMatchReferenced'),
      observationOf('lifelabs-pdf', report, 'NameMatchReferenced'),
    ])
    const reviewed = reviewedPlanOf(plan)
    const [withRowSet, withNotesSet, withNothingSet, withActionOnlySet, reportSet] =
      reviewed.fileSets
    if (
      withRowSet === undefined ||
      withNotesSet === undefined ||
      withNothingSet === undefined ||
      withActionOnlySet === undefined ||
      reportSet === undefined
    )
      throw new Error('Five file sets are read')
    const noted = (fileSet: FileSet.Type, notes: readonly FileSetNote.Type[]): FileSet.Type =>
      readUnderDefaultSettings(fileSet, FileSet.recordsOf(fileSet), notes)
    const rejected = new ParseResult.ParseError({
      issue: new ParseResult.Type(Schema.Unknown.ast, 'unreadable', 'rejected'),
    })
    return {
      ...reviewed,
      fileSets: [
        withRowSet,
        noted(withNotesSet, [routineNote, actionNote]),
        withNothingSet,
        FileSet.unreadable({
          format: 'har',
          pickedFiles: [unreadableHar],
          settings: null,
          error: rejected,
        }),
        noted(withActionOnlySet, [actionNote]),
        FileSet.unreadable({
          format: 'lifelabs-pdf',
          pickedFiles: [unreadableReport],
          settings: formatRegistry['lifelabs-pdf'].defaultSettings,
          error: rejected,
        }),
        reportSet,
      ],
    }
  }

  it('gives a file set a section when it has a row, when it has a note but an action-required one, or when its format has settings, an unreadable file set of such a format included, in the batch’s order', () => {
    // Arrange / Act
    const { people, fileSets } = automaticChoiceSectionsOf(review())

    // Assert
    expect(people).toEqual([])
    expect(
      fileSets.map((fileSet) => ({
        files: fileSet.placed.pickedFiles.map(({ fileName }) => fileName),
        format: fileSet.placed.format,
        resourceTypes: fileSet.rowsByResourceType.map(({ resourceType }) => resourceType),
        notesSaidInSection: fileSet.notesSaidInSection,
      }))
    ).toEqual([
      {
        files: ['with-row.har'],
        format: 'har',
        resourceTypes: ['Observation'],
        notesSaidInSection: [],
      },
      {
        files: ['with-notes.har'],
        format: 'har',
        resourceTypes: [],
        notesSaidInSection: [routineNote],
      },
      {
        files: ['unreadable.pdf'],
        format: 'lifelabs-pdf',
        resourceTypes: [],
        notesSaidInSection: [],
      },
      {
        files: ['report.pdf'],
        format: 'lifelabs-pdf',
        resourceTypes: [],
        notesSaidInSection: [],
      },
    ])
  })

  it('gives a DICOM study that could not be read one section, whatever number of files it holds', () => {
    // Arrange
    const study = FileSet.unreadable({
      format: 'dicom',
      pickedFiles: [emptyPickedFile(0, 'scan-1.dcm'), emptyPickedFile(1, 'scan-2.dcm')],
      settings: formatRegistry.dicom.defaultSettings,
      error: new ParseResult.ParseError({
        issue: new ParseResult.Type(Schema.Unknown.ast, 'scan-1.dcm', 'rejected'),
      }),
    })

    // Act
    const { fileSets } = automaticChoiceSectionsOf({
      ...reviewedPlanOf(planOfEntries([])),
      fileSets: [study],
    })

    // Assert
    expect(
      fileSets.map(({ placed }) => placed.pickedFiles.map(({ fileName }) => fileName))
    ).toEqual([['scan-1.dcm', 'scan-2.dcm']])
  })

  it('says only a format with a settings picker has settings', () => {
    expect(
      formatKinds.map((format) => [format, AutomaticChoiceSections.hasSettings(format)])
    ).toEqual([
      ['har', false],
      ['lifelabs-pdf', true],
      ['dicom', true],
    ])
  })
})

describe('ResourceTypeRows.pageOf', () => {
  it('shows the first page of listed rows, then twenty more on each Show more, then none', () => {
    // Arrange — thirty new Observations and two the same as stored ones
    const observationRows = observationRowsOf(observationPlanOf(30, 2))

    // Act
    const pages = [6, 26, 46].map((shownCount) =>
      ResourceTypeRows.pageOf(ResourceTypeRows.LISTED_PAGING, observationRows.listed, shownCount)
    )

    // Assert
    expect(pages.map(({ shownRows, moreCount }) => [shownRows.length, moreCount])).toEqual([
      [6, 20],
      [26, 4],
      [30, 0],
    ])
    expect(pages[0]?.shownRows).toEqual(observationRows.listed.slice(0, 6))
  })

  it('shows the first 750 folded rows, then 750 more on each Show more, then none', () => {
    // Arrange — 1,800 folded rows and 750, each the one row of an Observation the same as a stored one
    const foldedRow = Option.getOrThrow(Arr.head(observationRowsOf(observationPlanOf(1, 1)).folded))
    const foldedRows = Arr.replicate(foldedRow, 1800)
    const onePageOfFoldedRows = Arr.replicate(foldedRow, 750)

    // Act
    const pages = [750, 1500, 2250].map((shownCount) =>
      ResourceTypeRows.pageOf(ResourceTypeRows.FOLDED_PAGING, foldedRows, shownCount)
    )
    const onePage = ResourceTypeRows.pageOf(
      ResourceTypeRows.FOLDED_PAGING,
      onePageOfFoldedRows,
      750
    )

    // Assert
    expect(
      [...pages, onePage].map(({ shownRows, moreCount }) => [shownRows.length, moreCount])
    ).toEqual([
      [750, 750],
      [1500, 300],
      [1800, 0],
      [750, 0],
    ])
  })
})
