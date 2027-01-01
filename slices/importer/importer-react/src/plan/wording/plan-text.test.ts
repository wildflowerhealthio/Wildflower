// oxlint-disable import/max-dependencies -- the page's sentences are tested over each kind of value they are made from, from as many modules
import { makeDicomSettings } from '@wildflowerhealthio/dicom-importer-core'
import {
  type EntryOutcome,
  MatchBasis,
  EvidenceOfDifferentEntities,
} from '@wildflowerhealthio/fhir-r4/clients'
import { HumanNameAgreement } from '@wildflowerhealthio/fhir-r4/data-types'
import { HttpStatus } from '@wildflowerhealthio/fhir-r4/http'
import {
  ExistingRecord,
  type IncomingRecord,
  RecordChoice,
} from '@wildflowerhealthio/importer-core/domain'
import { PlanningFailure } from '@wildflowerhealthio/importer-core/planning'
import {
  PlanResolution,
  PlanTotals,
  ReferenceTarget,
  SetAsideReason,
} from '@wildflowerhealthio/importer-core/review'
import { WriteFailure } from '@wildflowerhealthio/importer-core/writing'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { makeLifeLabsPdfSettings } from '@wildflowerhealthio/lifelabs-pdf-importer-core'
import { Array as Arr, DateTime, FastCheck as fc, Option, Record as Rec, Struct } from 'effect'
import { describe, expect, expectTypeOf, it } from 'vite-plus/test'

import {
  ChoiceChangeConfirmScope,
  type TakenOutOfCombination,
} from '../choice-change-confirm-scope.ts'
import type { FileSetTitle } from '../file-set-title.ts'
import { incomingRecordOf, READ_AT, storedOf, tyraWire } from '../plan.test-helpers.ts'
import {
  CHOOSE_ANOTHER_EXISTING_LABEL,
  editConsequenceOf,
  chooseExistingForLine,
  chooseExistingHeading,
  EXISTING_RECORDS_CUT_OFF_LINE,
  GRADE_LABELS,
  GRADED_ON_LINES,
  isCountedOnSummaryCard,
  LABEL_WORDING,
  NO_FIELDS_DIFFER,
  noExistingRecords,
  noRecordsMatch,
  SEARCH_PLACEHOLDERS,
  updatedOnText,
  USE_EXISTING_LINK_LABEL,
  applySettingsToAllLabel,
  dicomSettingsLine,
  lifeLabsSettingsLine,
  choicesNotCarriedOverLine,
  editsNotCarriedOverLine,
  editNotJsonMessage,
  editNotValidMessage,
  differentEntitiesWarning,
  editChipOf,
  valuesSetAsideLine,
  identifiersNotAddedLine,
  NOT_USED_HEADING,
  SHOW_VALUES_LABEL,
  USED_VALUE_LABEL,
  fromRecordLabel,
  showAllLabel,
  fieldCannotBeChangedMessage,
  shortenedValuePlaceholder,
  shortenedValuesEditedMessage,
  choiceChangeConfirmWording,
  settingsNotAppliedMessage,
  TRY_AGAIN_LABEL,
  READING_AGAIN_MESSAGE,
  ALL_SAME_AS_EXISTING_SENTENCE,
  HIDE_LABEL,
  IMPORT_PLAN_KICKER,
  IMPORTING_PLAN_KICKER,
  decisionsToMakeLabel,
  NO_RECORDS_READ_SENTENCE,
  NONE_NEW_OR_UPDATED_SENTENCE,
  NOT_RECOGNISED_LINE,
  SHOW_LABEL,
  UNREADABLE_LINE,
  SETTINGS_LABEL,
  createAllLabel,
  decidedAutomaticallyLine,
  identityMatchTag,
  patientDetail,
  personReasonLine,
  recordGroupHeading,
  recordGroupLine,
  recordReasonLine,
  referencePart,
  referencesDetail,
  sameAsExistingLine,
  setEveryLabel,
  showMoreLabel,
  useRecordLabel,
  onImportLabel,
  completeLine,
  DecisionReason,
  decisionMetaLine,
  dontAddConsequence,
  dontAddOutcome,
  existingKicker,
  existingRecordConsequence,
  existingRecordLabel,
  existingRecordOutcome,
  fileSetLine,
  IMPORT_THESE_RECORDS_HEADING,
  IMPORT_THESE_RECORDS_LINE,
  WRITE_BUTTON_LABEL,
  refusalMessagesOf,
  saveAsNewConsequence,
  saveAsNewOutcome,
  selectRecordLead,
  selectRecordTitle,
  summaryHeadingOf,
  summaryTitle,
  updateWithImportLabel,
  writeFailureMessage,
  andMoreLine,
  changedFieldsHeadline,
  DISPLAY_ONLY_STATE,
  noLinkedPatientWarning,
  referencedByField,
  referenceFieldLabel,
  referencingRecordLine,
  takeFieldLabel,
  WhereKeptRecordGoes,
  combinedIntoText,
  COMBINE_INTO_IMPORTED_LABEL,
  combineIntoImportedOptionLabel,
  COMBINE_RECORDS_TITLE,
  COMBINE_RECORDS_LABEL,
  combinationRemovesOtherEditsLine,
  COMBINE_EXPLANATION,
  EDIT_KEPT_RECORD_LINE,
  editRemovedByLaterChoiceLine,
  KEPT_RECORD_TAG,
  notCombinedLine,
  TAKE_OUT_OF_COMBINATION_LINE,
  combineRecordsLabel,
  combineWithAnotherLabel,
  tickRecordsHeading,
  CANNOT_BE_COMBINED_LINE,
  TICK_TWO_OR_MORE_LABEL,
  CHECK_COMBINED_RECORD_LABEL,
  COMBINED_RECORD_HEADING,
  madeFromLine,
  ANSWER_CHANGE_REMOVES_LINE,
  disagreementLine,
  JSON_UNREADABLE_LINE,
  SHOW_JSON_LABEL,
  whereCombinedRecordGoesLine,
  COMBINED_RECORD_JSON_LABEL,
  MADE_FROM_HEADING,
  combinationReplacesEditsLine,
  BACK_LABEL,
  whereRecordGoesNowText,
  combinedRecordJsonLine,
} from './plan-text.ts'

/** Counts with `byLabel` as given, every label left out counting zero. */
const countsOf = (
  byLabel: Partial<Record<PlanResolution.Label, number>>,
  needsDecision = 0
): PlanTotals.Counts => PlanTotals.makeCounts((label) => byLabel[label] ?? 0, needsDecision)

/** What the file line says of each label, in the order it says them. */
const WORDS: readonly (readonly [PlanResolution.Label, string])[] = [
  ['Create', 'new'],
  ['Update', 'updated'],
  ['LinkToExisting', 'linked'],
  ['DontAdd', 'not added'],
  ['Unneeded', 'not needed'],
  ['CombinedIntoNewRecord', 'combined'],
  ['CombinedIntoUndecidedRecord', 'combined'],
  ['Open', 'open'],
]

/** Counts of up to 200 records under each label. */
const arbitraryCounts = fc
  .array(fc.nat({ max: 200 }), {
    minLength: PlanResolution.labels.length,
    maxLength: PlanResolution.labels.length,
  })
  .map((counted) =>
    PlanTotals.makeCounts((label) => counted[PlanResolution.labels.indexOf(label)] ?? 0, 0)
  )

/** An outcome of a refused write, with the issue `texts` and `status` given. */
const refusedOutcome = (status: string, texts: readonly string[]): EntryOutcome.Type => ({
  target: { label: 'Patient/p-1', id: 'p-1' },
  status,
  ok: false,
  issues: texts.map((text) => ({ severity: 'error', code: 'processing', text })),
})

/** What the only stored record that answers to an incoming record's identifier is a match of it on, with `evidenceOfDifferentEntities`, their names and patients not compared. */
const onlyRecordWithIdentifier = ({
  evidenceOfDifferentEntities,
}: {
  readonly evidenceOfDifferentEntities: Option.Option<EvidenceOfDifferentEntities.Type>
}): MatchBasis.Type =>
  MatchBasis.ByIdentifier({
    recordsWithIdentifier: 1,
    nameAgreement: Option.none(),
    evidenceOfDifferentEntities,
    gradeOfPatientMatch: Option.none(),
  })

/** A DICOM study's title, as its section is headed. */
const STUDY_TITLE: FileSetTitle = { formatTitle: 'DICOM image', fileNames: 'chest.dcm' }

/** A LifeLabs report's title, as its section is headed. */
const REPORT_TITLE: FileSetTitle = { formatTitle: 'LifeLabs report', fileNames: 'report.pdf' }

describe('summaryTitle', () => {
  it('counts records and files, singular for one', () => {
    expect([summaryTitle(1, 1), summaryTitle(47, 3), summaryTitle(0, 2)]).toEqual([
      '1 record from 1 file',
      '47 records from 3 files',
      '0 records from 2 files',
    ])
  })
})

describe('summaryHeadingOf', () => {
  it('heads the summary card’s counts of new, updated and linked records, and of no other label', () => {
    expectTypeOf(summaryHeadingOf)
      .parameter(0)
      .toEqualTypeOf<'Create' | 'Update' | 'LinkToExisting'>()
    expect(
      Arr.filter(Struct.keys(LABEL_WORDING), isCountedOnSummaryCard).map(summaryHeadingOf)
    ).toEqual(['New', 'Updated', 'Linked'])
  })
})

describe('fileSetLine', () => {
  it('says every part that counts a record, in order', () => {
    expect(
      fileSetLine(
        countsOf({
          Create: 12,
          Update: 2,
          LinkToExisting: 55,
          DontAdd: 3,
          Unneeded: 4,
          CombinedIntoNewRecord: 2,
          CombinedIntoUndecidedRecord: 1,
          Open: 1,
        })
      )
    ).toBe(
      '80 records · 12 new · 2 updated · 55 linked · 3 not added · 4 not needed · 3 combined · 1 open'
    )
  })

  it('leaves out exactly the zero parts, gives labels that share a word one part, and its parts sum to the records it counts', () => {
    fc.assert(
      fc.property(arbitraryCounts, (counts) => {
        const [records, ...parts] = fileSetLine(counts).split(' · ')
        const total = PlanTotals.recordsOf(counts)
        expect(records).toBe(`${total} ${total === 1 ? 'record' : 'records'}`)
        expect(parts).toEqual(
          Arr.dedupe(WORDS.map(([, word]) => word)).flatMap((word) => {
            const recordsOfWord = WORDS.filter(([, labelWord]) => labelWord === word).reduce(
              (sum, [label]) => sum + counts.byLabel[label],
              0
            )
            return recordsOfWord === 0 ? [] : [`${recordsOfWord} ${word}`]
          })
        )
        expect(parts.reduce((sum, part) => sum + Number.parseInt(part, 10), 0)).toBe(total)
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('the Import these records section', () => {
  it('says its heading, that the records are written together or not at all, and a plain Import', () => {
    expect([IMPORT_THESE_RECORDS_HEADING, IMPORT_THESE_RECORDS_LINE, WRITE_BUTTON_LABEL]).toEqual([
      'Import these records',
      'The records are written to the server together. If the server refuses any one of them, none are written.',
      'Import',
    ])
  })
})

describe('the texts said in place of each other', () => {
  it('unfolds with Show and folds with Hide', () => {
    expect([SHOW_LABEL, HIDE_LABEL]).toEqual(['Show', 'Hide'])
  })

  it('kicks the summary card as not imported before the write, and as importing during it', () => {
    expect([IMPORT_PLAN_KICKER, IMPORTING_PLAN_KICKER]).toEqual([
      'Import plan · not imported yet',
      'Import plan · importing…',
    ])
  })

  it('says a picked file no format recognised apart from one its format could not read', () => {
    expect([NOT_RECOGNISED_LINE, UNREADABLE_LINE]).toEqual([
      'Not a recognised format',
      'Could not be read',
    ])
  })

  it('says there is no Import because every record is the same as an existing one, because none is new or updated, or because none was read', () => {
    expect([
      ALL_SAME_AS_EXISTING_SENTENCE,
      NONE_NEW_OR_UPDATED_SENTENCE,
      NO_RECORDS_READ_SENTENCE,
    ]).toEqual([
      'Nothing to import. Every record is the same as an existing record.',
      'Nothing to import. No record is new or updated.',
      'No records could be read from these files.',
    ])
  })

  it('counts the decisions to make, singular for one', () => {
    expect([decisionsToMakeLabel(1), decisionsToMakeLabel(2)]).toEqual([
      '1 decision to make',
      '2 decisions to make',
    ])
  })
})

describe('selectRecordTitle', () => {
  it("is the card's lead, then the file's title", () => {
    const record = { resourceType: 'Practitioner', title: 'Dr. Brown', fileTitle: 'b.har' }

    expect([selectRecordLead(record), selectRecordTitle(record)]).toEqual([
      'Select a Practitioner record for Dr. Brown from',
      'Select a Practitioner record for Dr. Brown from b.har',
    ])
  })
})

describe('decisionMetaLine', () => {
  it('says a record names no Patient record, and how many records reference it', () => {
    expect(
      [0, 2].map((referrers) =>
        decisionMetaLine({ isOpen: false, reason: DecisionReason.NoPatientNamed(), referrers })
      )
    ).toEqual(['names no Patient record', 'names no Patient record · referenced by 2 records'])
  })

  it('says how many other imported records a record matches, before what references it', () => {
    expect(
      [1, 2].map((count) =>
        decisionMetaLine({
          isOpen: true,
          reason: DecisionReason.MatchesIncomingRecords({ count }),
          referrers: 3,
        })
      )
    ).toEqual([
      'Not selected · matches 1 other imported record · referenced by 3 records',
      'Not selected · matches 2 other imported records · referenced by 3 records',
    ])
  })

  it('names the records combined into it that the server may hold, in place of counting matches', () => {
    const combinedOnServer: readonly Arr.NonEmptyReadonlyArray<string>[] = [
      ['Tyra Banks from clinic.har'],
      ['Tyra Banks from clinic.har', 'T Banks from x-ray.har'],
    ]
    expect(
      combinedOnServer.map((records) =>
        decisionMetaLine({
          isOpen: true,
          reason: DecisionReason.CombinedMayBeOnServer({ records }),
          referrers: 0,
        })
      )
    ).toEqual([
      'Not selected · Tyra Banks from clinic.har, combined into it, may already be on the server',
      'Not selected · Tyra Banks from clinic.har and T Banks from x-ray.har, combined into it, may already be on the server',
    ])
  })

  it('says an identity match is about another patient, or has another birth date or name, by the evidence that it is another entity’s', () => {
    expect(
      [
        EvidenceOfDifferentEntities.PatientsAtOdds(),
        EvidenceOfDifferentEntities.BirthDatesAtOdds(),
        EvidenceOfDifferentEntities.NamesAtOdds(),
      ].map((evidence) =>
        decisionMetaLine({
          isOpen: true,
          reason: DecisionReason.IdentityMatchOfDifferentEntity({ evidence, matchesByNameOnly: 0 }),
          referrers: 1,
        })
      )
    ).toEqual([
      'Not selected · identifier match, but another patient · referenced by 1 record',
      'Not selected · identifier match, but another birth date · referenced by 1 record',
      'Not selected · identifier match, but another name · referenced by 1 record',
    ])
  })

  it('says how many existing records also match by name only, after what it says of the identity matches', () => {
    expect([
      decisionMetaLine({
        isOpen: true,
        reason: DecisionReason.IdentityMatchOfDifferentEntity({
          evidence: EvidenceOfDifferentEntities.BirthDatesAtOdds(),
          matchesByNameOnly: 1,
        }),
        referrers: 3,
      }),
      decisionMetaLine({
        isOpen: false,
        reason: DecisionReason.IdentityMatches({ count: 2, matchesByNameOnly: 2 }),
        referrers: 0,
      }),
    ]).toEqual([
      'Not selected · identifier match, but another birth date · 1 name match · referenced by 3 records',
      '2 identifier matches · 2 name matches',
    ])
  })

  it('says an identity match is of a patient who is not a certain match', () => {
    expect(
      decisionMetaLine({
        isOpen: false,
        reason: DecisionReason.IdentityMatchOfPatientNotCertain(),
        referrers: 0,
      })
    ).toBe('identifier match, but its patient is not a certain match')
  })

  it('says a name match is not selected, its matches, its referrers and the fields they agree on', () => {
    expect(
      decisionMetaLine({
        isOpen: true,
        reason: DecisionReason.NameMatches({ count: 2, sameFields: ['name', 'birthDate'] }),
        referrers: 22,
      })
    ).toBe('Not selected · 2 name matches · referenced by 22 records · same name, birthDate')
  })

  it('counts identity matches, with no fields agreed on', () => {
    expect([
      decisionMetaLine({
        isOpen: true,
        reason: DecisionReason.IdentityMatches({ count: 2, matchesByNameOnly: 0 }),
        referrers: 0,
      }),
      decisionMetaLine({
        isOpen: false,
        reason: DecisionReason.IdentityMatches({ count: 3, matchesByNameOnly: 0 }),
        referrers: 1,
      }),
    ]).toEqual([
      'Not selected · 2 identifier matches',
      '3 identifier matches · referenced by 1 record',
    ])
  })

  it('leaves out what does not apply, singular for one', () => {
    expect([
      decisionMetaLine({
        isOpen: false,
        reason: DecisionReason.NameMatches({ count: 1, sameFields: [] }),
        referrers: 1,
      }),
      decisionMetaLine({
        isOpen: false,
        reason: DecisionReason.NameMatches({ count: 3, sameFields: ['name'] }),
        referrers: 0,
      }),
    ]).toEqual(['1 name match · referenced by 1 record', '3 name matches · same name'])
  })
})

describe('existingKicker', () => {
  it('says a Patient born on another day is a possible match, however it was found', () => {
    expect(
      existingKicker({
        updatedOn: Option.none(),
        knownBy: ExistingRecord.Matched({
          basis: onlyRecordWithIdentifier({
            evidenceOfDifferentEntities: Option.some(
              EvidenceOfDifferentEntities.BirthDatesAtOdds()
            ),
          }),
        }),
      })
    ).toEqual(['Existing', 'possible match'])
  })

  it('gives the parts that say when the record was updated and how well it matches, each when known, or that it is another patient’s', () => {
    expect([
      existingKicker({
        updatedOn: Option.some('2026-06-02'),
        knownBy: ExistingRecord.Matched({
          basis: MatchBasis.ByNameOnly({
            nameAgreement: HumanNameAgreement.FamilyAndGiven(),
          }),
        }),
      }),
      existingKicker({
        updatedOn: Option.none(),
        knownBy: ExistingRecord.Matched({
          basis: MatchBasis.ByNameOnly({
            nameAgreement: HumanNameAgreement.FamilyOnly(),
          }),
        }),
      }),
      existingKicker({
        updatedOn: Option.some('2025-02-11'),
        knownBy: ExistingRecord.Matched({
          basis: onlyRecordWithIdentifier({ evidenceOfDifferentEntities: Option.none() }),
        }),
      }),
      existingKicker({
        updatedOn: Option.none(),
        knownBy: ExistingRecord.Matched({
          basis: onlyRecordWithIdentifier({
            evidenceOfDifferentEntities: Option.some(EvidenceOfDifferentEntities.PatientsAtOdds()),
          }),
        }),
      }),
      existingKicker({
        updatedOn: Option.none(),
        knownBy: ExistingRecord.ChosenByReviewer(),
      }),
      existingKicker({
        updatedOn: Option.none(),
        knownBy: ExistingRecord.Matched({
          basis: onlyRecordWithIdentifier({
            evidenceOfDifferentEntities: Option.some(EvidenceOfDifferentEntities.PatientsAtOdds()),
          }),
        }),
      }),
    ]).toEqual([
      ['Existing', 'updated 2026-06-02', 'probable match'],
      ['Existing', 'possible match'],
      ['Existing', 'updated 2025-02-11', 'certain match'],
      ['Existing', 'another patient'],
      ['Existing'],
      ['Existing', 'another patient'],
    ])
  })
})

describe('saveAsNewOutcome', () => {
  it('says how many records will reference the new record, and nothing when none will', () => {
    expect([saveAsNewOutcome(22), saveAsNewOutcome(1), saveAsNewOutcome(0)]).toEqual([
      Option.some('22 records will reference the new record.'),
      Option.some('1 record will reference the new record.'),
      Option.none(),
    ])
  })
})

describe('existingRecordOutcome', () => {
  it('says how many records will reference the existing record, and how many fields it takes', () => {
    expect([
      existingRecordOutcome({ referrers: 22, fieldsUpdated: 1 }),
      existingRecordOutcome({ referrers: 1, fieldsUpdated: 2 }),
      existingRecordOutcome({ referrers: 2, fieldsUpdated: 0 }),
    ]).toEqual([
      Option.some('22 records will reference this record instead, with 1 field updated.'),
      Option.some('1 record will reference this record instead, with 2 fields updated.'),
      Option.some('2 records will reference this record instead.'),
    ])
  })

  it('says only the fields taken when no record references it, and nothing when none is taken', () => {
    expect([
      existingRecordOutcome({ referrers: 0, fieldsUpdated: 2 }),
      existingRecordOutcome({ referrers: 0, fieldsUpdated: 0 }),
    ]).toEqual([Option.some('This record will have 2 fields updated.'), Option.none()])
  })
})

/** The stub a reference to `record` lands on once it is not added, as the tests read it. */
const stubOfRecord = (record: IncomingRecord.Type): ReferenceTarget.StubTarget =>
  ReferenceTarget.stubOf(READ_AT, record)

/** A Patient keyed by identifier, whose stub shows her name. */
const keyedTyra = stubOfRecord(
  incomingRecordOf(
    tyraWire({ identifier: [{ system: 'https://a.example/Patient', value: 'pat-7' }] }),
    'Tyra'
  )
)

/** A prescription keyed by identifier, whose stub shows nothing. */
const keyedPrescription = stubOfRecord(
  incomingRecordOf(
    {
      resourceType: 'MedicationRequest',
      status: 'active',
      intent: 'order',
      subject: { display: 'Tyra Banks' },
      medicationCodeableConcept: { text: 'Amoxicillin 500 mg' },
      identifier: [{ system: 'https://a.example/rx', value: 'rx-1' }],
    },
    'Rx 1'
  )
)

/** An Observation with no key identifier, whose stub shows its designation. */
const keylessWeight = stubOfRecord(
  incomingRecordOf(
    { resourceType: 'Observation', status: 'final', code: { text: 'Weight' } },
    'Weight'
  )
)

describe('dontAddOutcome', () => {
  it('says how many records keep a reference by identifier, or the display with no reference, and nothing when none does', () => {
    expect([
      dontAddOutcome({ referrers: 22, stub: keyedTyra }),
      dontAddOutcome({ referrers: 1, stub: keyedTyra }),
      dontAddOutcome({ referrers: 2, stub: keyedPrescription }),
      dontAddOutcome({ referrers: 1, stub: keylessWeight }),
      dontAddOutcome({
        referrers: 1,
        stub: ReferenceTarget.Stub({ ...keylessWeight, display: Option.none() }),
      }),
      dontAddOutcome({ referrers: 0, stub: keyedTyra }),
    ]).toEqual([
      Option.some('22 records keep a reference to “Tyra Banks” by identifier only'),
      Option.some('1 record keeps a reference to “Tyra Banks” by identifier only'),
      Option.some('2 records keep a reference by identifier only'),
      Option.some('1 record keeps the display “Weight” with no reference'),
      Option.some('1 record keeps no reference to it'),
      Option.none(),
    ])
  })
})

describe('existingRecordConsequence', () => {
  it('says how many records will reference the existing record, that the record is linked to it when none does, that it is not written when it is not needed, and to select one while there is none', () => {
    expect([
      existingRecordConsequence({ hasExisting: true, referrers: 22, isUnneeded: false }),
      existingRecordConsequence({ hasExisting: true, referrers: 1, isUnneeded: false }),
      existingRecordConsequence({ hasExisting: true, referrers: 0, isUnneeded: false }),
      existingRecordConsequence({ hasExisting: true, referrers: 1, isUnneeded: true }),
      existingRecordConsequence({ hasExisting: false, referrers: 22, isUnneeded: false }),
      existingRecordConsequence({ hasExisting: false, referrers: 0, isUnneeded: false }),
      existingRecordConsequence({ hasExisting: false, referrers: 1, isUnneeded: true }),
    ]).toEqual([
      '22 records will reference it instead.',
      '1 record will reference it instead.',
      'Linked to it.',
      'Not written: no record written references it.',
      'Select an existing record.',
      'Select an existing record.',
      'Select an existing record.',
    ])
  })
})

describe('saveAsNewConsequence', () => {
  it('says how many records will reference the new record, that it is written as one when none will, and that it is not written when it is not needed', () => {
    expect([
      saveAsNewConsequence({ referrers: 22, isUnneeded: false }),
      saveAsNewConsequence({ referrers: 0, isUnneeded: false }),
      saveAsNewConsequence({ referrers: 1, isUnneeded: true }),
    ]).toEqual([
      '22 records will reference the new record.',
      'Written as a new record.',
      'Not written: no record written references it.',
    ])
  })
})

describe('dontAddConsequence', () => {
  it('says the record is not written, and what the written records that reference it keep', () => {
    expect([
      dontAddConsequence({ referrers: 22, stub: keyedTyra, isUnneeded: false }),
      dontAddConsequence({ referrers: 1, stub: keylessWeight, isUnneeded: false }),
      dontAddConsequence({ referrers: 0, stub: keyedTyra, isUnneeded: false }),
      dontAddConsequence({ referrers: 1, stub: keylessWeight, isUnneeded: true }),
    ]).toEqual([
      'Not written. 22 records keep a reference to “Tyra Banks” by identifier only.',
      'Not written. 1 record keeps the display “Weight” with no reference.',
      'Not written.',
      'Not written.',
    ])
  })
})

describe('editConsequenceOf', () => {
  it('says what an edit is written over, for each choice and for none', () => {
    expect([
      editConsequenceOf(
        Option.liftPredicate(
          RecordChoice.mergeTakingNoField(storedOf({ resourceType: 'Patient', id: 's-1' })),
          RecordChoice.isTerminal
        )
      ),
      editConsequenceOf(Option.some(RecordChoice.SaveAsNewRecord())),
      editConsequenceOf(Option.some(RecordChoice.DontAdd())),
      editConsequenceOf(Option.none()),
    ]).toEqual([
      "Written as is over the existing record. Its resourceType, id and identifiers can't be changed.",
      "Saved as is, in place of the record read from the file. Its resourceType and identifiers can't be changed.",
      "Used in place of the record read from the file if you save it. Its resourceType and identifiers can't be changed.",
      "Used in place of the record read from the file if you save it. Its resourceType and identifiers can't be changed.",
    ])
  })
})

describe('existingRecordLabel', () => {
  it('names the existing record a choice uses', () => {
    expect(existingRecordLabel('Tyra Banks')).toBe('Tyra Banks · existing record')
  })
})

describe('updateWithImportLabel', () => {
  it('counts the fields taken of those that differ, when more than one differs', () => {
    expect([
      updateWithImportLabel({ taken: 1, differing: 2 }),
      updateWithImportLabel({ taken: 0, differing: 3 }),
      updateWithImportLabel({ taken: 1, differing: 1 }),
    ]).toEqual([
      'Update with import details · 1 of 2',
      'Update with import details · 0 of 3',
      'Update with import details',
    ])
  })
})

describe('completeLine', () => {
  it('names what was created, updated and linked', () => {
    expect(completeLine(countsOf({ Create: 47, Update: 2, LinkToExisting: 65 }))).toBe(
      '47 new, 2 updated, 65 linked.'
    )
  })
})

describe('refusalMessagesOf', () => {
  it('says each distinct issue once, and an outcome with none by its status', () => {
    expect(
      refusalMessagesOf([
        refusedOutcome('400 Bad Request', ['Transaction failed at entry 0']),
        refusedOutcome('400 Bad Request', ['Transaction failed at entry 0', '']),
        refusedOutcome(HttpStatus.NO_RESPONSE_STATUS, []),
      ])
    ).toEqual(['Transaction failed at entry 0', 'No response'])
  })
})

describe('writeFailureMessage', () => {
  it('says the server now holds a record where one would be saved as new, and that nothing was written, when the write would replace stored records', () => {
    expect(
      writeFailureMessage(
        WriteFailure.WouldReplaceStoredRecords({ literalReferences: ['Observation/o-1'] })
      )
    ).toBe(
      'The server now holds a record where one would be saved as new. No records were written. The import plan is kept.'
    )
  })

  it('says the records could not be sent when the transaction was never sent, nothing was written when it was refused, and that it is not known when no answer came back', () => {
    const notSent = WriteFailure.fromOutcomes([refusedOutcome(HttpStatus.NOT_SENT_STATUS, [])])
    const refused = WriteFailure.fromOutcomes([refusedOutcome('400 Bad Request', ['Refused'])])
    const unanswered = WriteFailure.fromOutcomes([
      refusedOutcome('400 Bad Request', ['Refused']),
      refusedOutcome(HttpStatus.NO_RESPONSE_STATUS, []),
    ])

    expect(
      [notSent, refused, unanswered].map((failure) => failure.pipe(Option.map(writeFailureMessage)))
    ).toEqual([
      Option.some(
        'The records could not be sent to the server. No records were written. The import plan is kept.'
      ),
      Option.some('No records were written. The import plan is kept.'),
      Option.some(
        'No answer came back, so it is not known whether the records were written. The import plan is kept.'
      ),
    ])
  })
})

describe('decidedAutomaticallyLine', () => {
  it('counts the records, singular for one, before what decided them', () => {
    expect([decidedAutomaticallyLine(1), decidedAutomaticallyLine(47)]).toEqual([
      '1 record. Matched by identifier, or with no similar existing record. Change any; changes are listed first.',
      '47 records. Matched by identifier, or with no similar existing record. Change any; changes are listed first.',
    ])
  })
})

describe('a group’s text', () => {
  it('heads, says its labels, names its menu and its items, and pages and folds its rows', () => {
    expect([
      recordGroupHeading('MedicationRequest', 9),
      recordGroupLine(countsOf({ Create: 2, LinkToExisting: 7 })),
      setEveryLabel('MedicationRequest'),
      createAllLabel(9),
      showMoreLabel(20),
      sameAsExistingLine(12),
    ]).toEqual([
      'MedicationRequest · 9',
      '2 new · 7 linked',
      'Set every MedicationRequest',
      'Create all 9',
      'Show 20 more',
      '12 same as existing',
    ])
  })
})

describe('a row’s text', () => {
  it('names a merge into an existing record, updated when it writes to it, and the row’s choice', () => {
    expect([
      useRecordLabel({ title: 'Tyra Banks', updates: false }),
      useRecordLabel({ title: 'Tyra Banks', updates: true }),
      onImportLabel('Tyra Banks'),
    ]).toEqual(['Use Tyra Banks', 'Use Tyra Banks, updated', 'On import: Tyra Banks'])
  })

  it('tags an identity match the same as existing, or how many fields differ', () => {
    expect([0, 1, 3].map(identityMatchTag)).toEqual([
      'Identifier match · same as existing',
      'Identifier match · 1 field differs',
      'Identifier match · 3 fields differ',
    ])
  })

  it('says a record’s tag, a person’s file and referrers, and when either is not needed, a person then counting no referrer', () => {
    expect([
      recordReasonLine({ tag: 'New · no match', recordsCombinedIntoIt: 0, isUnneeded: false }),
      recordReasonLine({ tag: 'New · no match', recordsCombinedIntoIt: 0, isUnneeded: true }),
      personReasonLine({
        fileTitle: 'a.har',
        tag: 'New · no match',
        recordsCombinedIntoIt: 0,
        referrers: 22,
        isUnneeded: false,
      }),
      personReasonLine({
        fileTitle: 'a.har',
        tag: 'New · no match',
        recordsCombinedIntoIt: 0,
        referrers: 0,
        isUnneeded: true,
      }),
      personReasonLine({
        fileTitle: 'a.har',
        tag: 'New · no match',
        recordsCombinedIntoIt: 0,
        referrers: 1,
        isUnneeded: true,
      }),
    ]).toEqual([
      'New · no match',
      'New · no match · Not written: no record written references it',
      'a.har · New · no match · referenced by 22 records',
      'a.har · New · no match · Not written: no record written references it',
      'a.har · New · no match · Not written: no record written references it',
    ])
  })

  it('says a Patient’s birthDate and gender, and when it states no birthDate', () => {
    expect([
      patientDetail({ birthDate: Option.some('1990-01-02'), gender: Option.some('female') }),
      patientDetail({ birthDate: Option.some('1990-01-02'), gender: Option.none() }),
      patientDetail({ birthDate: Option.none(), gender: Option.some('female') }),
    ]).toEqual(['1990-01-02 · female', '1990-01-02', 'No birth date · female'])
  })

  it('says each reference by its field, display only when it names nothing, then how many are held in extensions, and when there is none', () => {
    const parts = [
      referencePart({ field: 'subject', display: 'Tyra Banks', isDisplayOnly: false }),
      referencePart({ field: 'requester', display: 'Dr. Brown', isDisplayOnly: true }),
    ]
    expect([
      referencesDetail({ parts, extensionReferences: 0 }),
      referencesDetail({ parts, extensionReferences: 3 }),
      referencesDetail({ parts: [], extensionReferences: 1 }),
      referencesDetail({ parts: [], extensionReferences: 0 }),
    ]).toEqual([
      'subject: Tyra Banks · requester: Dr. Brown (display only)',
      'subject: Tyra Banks · requester: Dr. Brown (display only) · 3 extension references',
      '1 extension reference',
      'No references to these records',
    ])
  })
})

describe('a file’s settings’ text', () => {
  it('says a DICOM image’s time zone, and a LifeLabs report’s time zone and health card province', () => {
    expect([
      dicomSettingsLine(
        makeDicomSettings({ timeZone: DateTime.zoneUnsafeMakeNamed('Pacific/Chatham') })
      ),
      lifeLabsSettingsLine(
        makeLifeLabsPdfSettings({
          timeZone: DateTime.zoneUnsafeMakeNamed('America/Toronto'),
          healthCardProvince: 'ON',
        })
      ),
      lifeLabsSettingsLine(
        makeLifeLabsPdfSettings({
          timeZone: DateTime.zoneUnsafeMakeNamed('America/Vancouver'),
          healthCardProvince: 'Other',
        })
      ),
    ]).toEqual([
      'Pacific/Chatham',
      'America/Toronto · Ontario health card',
      'America/Vancouver · Other province health card',
    ])
  })

  it('offers to apply a file set’s settings to every group of files of its format, counted, by the format’s title in the plural', () => {
    expect([
      applySettingsToAllLabel(3, 'DICOM images'),
      applySettingsToAllLabel(2, 'LifeLabs reports'),
      applySettingsToAllLabel(2, 'HAR archives'),
    ]).toEqual([
      'Apply to all 3 groups of DICOM images',
      'Apply to all 2 groups of LifeLabs reports',
      'Apply to all 2 groups of HAR archives',
    ])
  })

  it('says why Import waits while the files are read again', () => {
    expect([SETTINGS_LABEL, READING_AGAIN_MESSAGE]).toEqual([
      'Settings',
      'Reading the files again under the new settings…',
    ])
  })

  it('says whose settings were not applied, one file set by its files and several by their number, and what Import writes, with its action', () => {
    expect([
      settingsNotAppliedMessage([STUDY_TITLE], Option.none()),
      settingsNotAppliedMessage([REPORT_TITLE, STUDY_TITLE], Option.none()),
      TRY_AGAIN_LABEL,
    ]).toEqual([
      'The new settings for chest.dcm were not applied. The import plan shown was read under the settings before, and Import writes that plan.',
      'The new settings for 2 groups of files were not applied. The import plan shown was read under the settings before, and Import writes that plan.',
      'Try again',
    ])
  })

  it('says why the settings were not applied when the last read again failed: the files not read again, not read again in time on this device, their records not matched, the server not answering in time, or more matches than this app can read', () => {
    expect(
      [
        PlanningFailure.FilesNotRead(),
        PlanningFailure.ReadingTimedOut(),
        PlanningFailure.MatchingFailed(),
        PlanningFailure.StoredRecordUnreadable({ storedLiteral: 'Patient/ann' }),
        PlanningFailure.MatchingTimedOut(),
        PlanningFailure.MatchesOutOfReach(),
      ].map((failure) => settingsNotAppliedMessage([STUDY_TITLE], Option.some(failure)))
    ).toEqual([
      'The files could not be read again under the new settings for chest.dcm. The import plan shown was read under the settings before, and Import writes that plan.',
      'The files took too long to read again on this device under the new settings for chest.dcm. The import plan shown was read under the settings before, and Import writes that plan.',
      'The files were read again under the new settings for chest.dcm, but their records could not be matched against the server. The import plan shown was read under the settings before, and Import writes that plan.',
      'The files were read again under the new settings for chest.dcm, but their records could not be matched against the server. The import plan shown was read under the settings before, and Import writes that plan.',
      'The files were read again under the new settings for chest.dcm, but the server did not answer in time, so their records could not be matched against it. The import plan shown was read under the settings before, and Import writes that plan.',
      'The files were read again under the new settings for chest.dcm, but the server found more records than this app can read from it, so their records could not be matched against it. The import plan shown was read under the settings before, and Import writes that plan.',
    ])
  })

  it('says how many choices a read again could not carry over, singular for one', () => {
    expect([choicesNotCarriedOverLine(1), choicesNotCarriedOverLine(2)]).toEqual([
      '1 choice was not kept when the files were read again under the new settings.',
      '2 choices were not kept when the files were read again under the new settings.',
    ])
  })
})

describe('the record editor’s text', () => {
  it('says how many edits a read again did not carry over, singular for one', () => {
    expect([editsNotCarriedOverLine(1), editsNotCarriedOverLine(2)]).toEqual([
      '1 edit was not kept: the files were read again under the new settings.',
      '2 edits were not kept: the files were read again under the new settings.',
    ])
  })

  it('stands in for a value too long to show by its length, numbered after the first of that length', () => {
    expect([shortenedValuePlaceholder(10_000, 1), shortenedValuePlaceholder(10_000, 2)]).toEqual([
      '[10,000 bytes]',
      '[10,000 bytes #2]',
    ])
  })

  it('says which field an edit cannot change, what it is and what the edit has, and to take out an id given to a record with none', () => {
    expect([
      fieldCannotBeChangedMessage('id', 'pat-1', 'pat-2'),
      fieldCannotBeChangedMessage('id', null, 'pat-2'),
      fieldCannotBeChangedMessage('id', 'pat-1', null),
      fieldCannotBeChangedMessage('resourceType', 'Patient', 'Observation'),
    ]).toEqual([
      "The id can't be changed from pat-1. The edit has pat-2.",
      "This record has no id until it's written. Take the id out of the edit.",
      "The id can't be changed from pat-1. The edit has none.",
      "The resourceType can't be changed from Patient. The edit has Observation.",
    ])
  })

  it('says an edit is not JSON, near the line it stops being JSON at when that is known', () => {
    expect([editNotJsonMessage(Option.some(3)), editNotJsonMessage(Option.none())]).toEqual([
      'The edit is not valid JSON near line 3: look for a missing comma, quote or bracket.',
      'The edit is not valid JSON: look for a missing comma, quote or bracket.',
    ])
  })

  it('says where an edit is not a valid record', () => {
    expect([editNotValidMessage('name.0.family'), editNotValidMessage('')]).toEqual([
      'The edit is not a valid record: check name.0.family.',
      'The edit is not a valid record.',
    ])
  })

  it('says which shortened values an edit changed, singular for one', () => {
    expect([
      shortenedValuesEditedMessage(['content.0.attachment.data']),
      shortenedValuesEditedMessage(['text.div', 'note.0.text']),
    ]).toEqual([
      'You edited 1 shortened value (content.0.attachment.data). What you typed replaces the whole original value, not just what was shown.',
      'You edited 2 shortened values (text.div, note.0.text). What you typed replaces the whole original value, not just what was shown.',
    ])
  })
})

describe('the confirm before a choice change removes edits or takes records out of combinations', () => {
  it('says what taking back an answer loses, naming each record: the combined records’ JSON first, then other edits', () => {
    expect(
      [
        { combinedJsonsOf: ['Tyra Banks from a.har'], editedRecords: [] },
        {
          combinedJsonsOf: ['Tyra Banks from a.har', 'T Banks from c.har'],
          editedRecords: ['Tyra Banks from b.har'],
        },
        { combinedJsonsOf: [], editedRecords: ['Tyra Banks from b.har'] },
      ].map((lost) => choiceChangeConfirmWording(ChoiceChangeConfirmScope.SamePersonAnswer(lost)))
    ).toEqual([
      {
        title: 'Change your answer?',
        line: "You are asked about these records again. The combined record's JSON, kept as an edit to Tyra Banks from a.har, will be lost, with any change you made to it.",
        confirmLabel: 'Change answer',
      },
      {
        title: 'Change your answer?',
        line: "You are asked about these records again. The combined records' JSON, kept as edits to Tyra Banks from a.har and T Banks from c.har, will be lost, with any change you made to them. So will your edits to Tyra Banks from b.har.",
        confirmLabel: 'Change answer',
      },
      {
        title: 'Change your answer?',
        line: 'You are asked about these records again. Your edits to Tyra Banks from b.har will be lost.',
        confirmLabel: 'Change answer',
      },
    ])
  })

  it('speaks of the combined record’s JSON for a record with records combined into it, which stay combined', () => {
    expect(
      choiceChangeConfirmWording(ChoiceChangeConfirmScope.KeptRecord({ takenOut: Option.none() }))
    ).toEqual({
      title: "Remove the combined record's JSON?",
      line: "This record's JSON holds what combining put together from the records combined into it, and any changes made to it. It was made for this record's current choice, so changing it removes it. The records stay combined.",
      confirmLabel: 'Change and remove JSON',
    })
  })

  it('says what stays with the kept records and what goes with the records taken out of their combinations, for one record and several, out of one combination and several', () => {
    expect([
      choiceChangeConfirmWording(
        ChoiceChangeConfirmScope.TakenOutOfCombination({
          takenOut: 1,
          keptRecords: ['Tyra Banks from a.har'],
          isAddedKept: true,
          goTo: 'Written',
        })
      ),
      choiceChangeConfirmWording(
        ChoiceChangeConfirmScope.TakenOutOfCombination({
          takenOut: 3,
          keptRecords: ['Tyra Banks from a.har', 'Jo Park from c.har'],
          isAddedKept: true,
          goTo: 'Written',
        })
      ),
    ]).toEqual([
      {
        title: 'Take this record out of the combination?',
        line: "What it added to Tyra Banks from a.har stays in that record's JSON: to take that out, edit Tyra Banks from a.har. Its identifiers no longer go with Tyra Banks from a.har: they go with it where it is written, and records that reference it reference it there.",
        confirmLabel: 'Change and take out',
      },
      {
        title: 'Take 3 records out of their combinations?',
        line: "What they added to Tyra Banks from a.har and Jo Park from c.har stays in those records' JSON: to take that out, edit Tyra Banks from a.har and Jo Park from c.har. Their identifiers no longer go with Tyra Banks from a.har and Jo Park from c.har: they go with them where they are written, and records that reference them reference them there.",
        confirmLabel: 'Change and take out',
      },
    ])
  })

  it('says what records taken out of combinations leave and take after the edits a change removes, and that a combined record’s JSON is among several removed', () => {
    const takenOut = Option.some<TakenOutOfCombination>({
      takenOut: 2,
      keptRecords: ['Tyra Banks from a.har'],
      isAddedKept: true,
      goTo: 'Written',
    })
    expect([
      choiceChangeConfirmWording(ChoiceChangeConfirmScope.Record({ takenOut })).line,
      choiceChangeConfirmWording(
        ChoiceChangeConfirmScope.Records({
          editsRemoved: 3,
          combinedJsons: 2,
          isEachCombinationKept: true,
          takenOut: Option.none(),
        })
      ).line,
      choiceChangeConfirmWording(
        ChoiceChangeConfirmScope.RecordsAndLaterRecords({
          editsRemoved: 2,
          combinedJsons: 1,
          isEachCombinationKept: true,
          takenOut: Option.none(),
        })
      ).line,
    ]).toEqual([
      "Your edits were made for this record's current choice, so changing it removes them. What you typed will be lost. This change also takes 2 records out of their combinations with Tyra Banks from a.har. What they added to Tyra Banks from a.har stays in that record's JSON: to take that out, edit Tyra Banks from a.har. Their identifiers no longer go with Tyra Banks from a.har: they go with them where they are written, and records that reference them reference them there.",
      "3 of these records have edits made for their current choice, so changing it removes them. What you typed in 1 of them will be lost, and so will the 2 combined records' JSON, though the records stay combined.",
      "Your edits were made for the current choices of their records and of the records before them that update the same existing record, so this change removes them. What you typed will be lost, and so will a combined record's JSON, though the records stay combined.",
    ])
  })

  it('says where records taken out go with their identifiers and references, and nothing of what stays when the kept record’s JSON goes too', () => {
    const takenOut = (
      goTo: TakenOutOfCombination['goTo'],
      count: number,
      isAddedKept = false
    ): TakenOutOfCombination => ({
      takenOut: count,
      keptRecords: ['Tyra Banks from a.har'],
      isAddedKept,
      goTo,
    })
    expect([
      choiceChangeConfirmWording(
        ChoiceChangeConfirmScope.TakenOutOfCombination(takenOut('NotAdded', 1, true))
      ).line,
      choiceChangeConfirmWording(
        ChoiceChangeConfirmScope.TakenOutOfCombination(takenOut('NotAdded', 2, true))
      ).line,
      choiceChangeConfirmWording(
        ChoiceChangeConfirmScope.TakenOutOfCombination(takenOut('Undecided', 1, true))
      ).line,
      choiceChangeConfirmWording(
        ChoiceChangeConfirmScope.TakenOutOfCombination(takenOut('Several', 2, true))
      ).line,
      choiceChangeConfirmWording(
        ChoiceChangeConfirmScope.Records({
          editsRemoved: 1,
          combinedJsons: 1,
          isEachCombinationKept: false,
          takenOut: Option.some(takenOut('Written', 1)),
        })
      ).line,
    ]).toEqual([
      "What it added to Tyra Banks from a.har stays in that record's JSON: to take that out, edit Tyra Banks from a.har. Its identifiers no longer go with Tyra Banks from a.har. It is not added, so neither are its identifiers, and records that reference it keep a reference by identifier only, or no reference to it.",
      "What they added to Tyra Banks from a.har stays in that record's JSON: to take that out, edit Tyra Banks from a.har. Their identifiers no longer go with Tyra Banks from a.har. They are not added, so neither are their identifiers, and records that reference them keep a reference by identifier only, or no reference to them.",
      "What it added to Tyra Banks from a.har stays in that record's JSON: to take that out, edit Tyra Banks from a.har. Its identifiers no longer go with Tyra Banks from a.har: they and the references to it wait on its own decision.",
      "What they added to Tyra Banks from a.har stays in that record's JSON: to take that out, edit Tyra Banks from a.har. Their identifiers no longer go with Tyra Banks from a.har: each record's identifiers, and the references to it, go where its own choice sends it.",
      "1 of these records has edits made for its current choice, so changing it removes them. The combined record's JSON will be lost. This change also takes a record out of its combination with Tyra Banks from a.har. Its identifiers no longer go with Tyra Banks from a.har: they go with it where it is written, and records that reference it reference it there.",
    ])
  })

  it('says one record’s edit is lost, how many edits a change of several removes, singular for one, and when later records into the same existing record lose theirs', () => {
    expect([
      choiceChangeConfirmWording(ChoiceChangeConfirmScope.Record({ takenOut: Option.none() })),
      choiceChangeConfirmWording(
        ChoiceChangeConfirmScope.Records({
          editsRemoved: 1,
          combinedJsons: 0,
          isEachCombinationKept: true,
          takenOut: Option.none(),
        })
      ),
      choiceChangeConfirmWording(
        ChoiceChangeConfirmScope.Records({
          editsRemoved: 2,
          combinedJsons: 0,
          isEachCombinationKept: true,
          takenOut: Option.none(),
        })
      ),
      choiceChangeConfirmWording(
        ChoiceChangeConfirmScope.RecordsAndLaterRecords({
          editsRemoved: 1,
          combinedJsons: 0,
          isEachCombinationKept: true,
          takenOut: Option.none(),
        })
      ),
    ]).toEqual([
      {
        title: 'Remove your edits to this record?',
        line: "Your edits were made for this record's current choice, so changing it removes them. What you typed will be lost.",
        confirmLabel: 'Change and remove edits',
      },
      {
        title: 'Remove your edits to 1 record?',
        line: '1 of these records has edits made for its current choice, so changing it removes them. What you typed in it will be lost.',
        confirmLabel: 'Change and remove edits',
      },
      {
        title: 'Remove your edits to 2 records?',
        line: '2 of these records have edits made for their current choice, so changing it removes them. What you typed in them will be lost.',
        confirmLabel: 'Change and remove edits',
      },
      {
        title: 'Remove your edits to 1 record?',
        line: 'Your edits were made for the current choices of their records and of the records before them that update the same existing record, so this change removes them. What you typed will be lost.',
        confirmLabel: 'Change and remove edits',
      },
    ])
  })
})

describe('the existing-record picker’s text', () => {
  it('heads the picker with the type and the record it picks for', () => {
    expect([
      chooseExistingHeading('Patient'),
      chooseExistingForLine({ title: 'Tyra Banks', fileTitle: 'lifelabs-2026-09-14.pdf' }),
    ]).toEqual(['Choose an existing Patient record', 'For Tyra Banks from lifelabs-2026-09-14.pdf'])
  })

  it('says what a search looks at and what a grade is read off, by type', () => {
    expect([SEARCH_PLACEHOLDERS, GRADED_ON_LINES]).toEqual([
      { Patient: 'Name, birthDate or identifier', Practitioner: 'Name or identifier' },
      {
        Patient: 'Graded on name, birthDate and identifier.',
        Practitioner: 'Graded on name and identifier.',
      },
    ])
    expect(GRADE_LABELS).toEqual({
      certain: 'Certain',
      probable: 'Probable',
      possible: 'Possible',
      'certainly-not': 'Certainly not',
    })
  })

  it('says when nothing matches, nothing is stored, the list is cut off, when a record was updated, and when a merge changes no field', () => {
    expect([
      noRecordsMatch(' Tyra '),
      noExistingRecords('Practitioner'),
      EXISTING_RECORDS_CUT_OFF_LINE,
      updatedOnText('2026-06-02'),
      NO_FIELDS_DIFFER,
    ]).toEqual([
      'No records match “Tyra”.',
      'There are no existing Practitioner records.',
      'The server found more records than are listed here.',
      'updated 2026-06-02',
      'No fields differ',
    ])
  })

  it('names the links into the picker by whether the record has an existing record', () => {
    expect([USE_EXISTING_LINK_LABEL, CHOOSE_ANOTHER_EXISTING_LABEL]).toEqual([
      'Use existing…',
      'Choose another existing record…',
    ])
  })
})

describe('changedFieldsHeadline', () => {
  it('says how many of the differing fields are taken, the one field when one differs, and that none is', () => {
    expect([
      changedFieldsHeadline({ taken: 1, differing: 2 }),
      changedFieldsHeadline({ taken: 2, differing: 2 }),
      changedFieldsHeadline({ taken: 1, differing: 1 }),
      changedFieldsHeadline({ taken: 0, differing: 1 }),
      changedFieldsHeadline({ taken: 0, differing: 2 }),
    ]).toEqual([
      'Takes 1 of 2 fields from the import.',
      'Takes 2 of 2 fields from the import.',
      'Takes 1 field from the import.',
      'No fields taken from the import.',
      'No fields taken from the import.',
    ])
  })
})

describe('takeFieldLabel', () => {
  it('names a changed field’s checkbox by its field', () => {
    expect(takeFieldLabel('birthDate')).toBe('Take birthDate')
  })
})

describe('a record’s sheet on the records that reference it', () => {
  it('warns how many records are left with a subject that is no linked Patient record', () => {
    expect([noLinkedPatientWarning(22), noLinkedPatientWarning(1)]).toEqual([
      '22 records will have a subject with no linked Patient record.',
      '1 record will have a subject with no linked Patient record.',
    ])
  })

  it('says what a referencing record keeps of a record not added, how many more there are, and the field that references a record', () => {
    expect([
      referencingRecordLine({ field: 'subject', display: Option.some('Tyra Banks') }),
      referencingRecordLine({ field: 'subject', display: Option.none() }),
      andMoreLine(19),
      referencedByField({ resourceType: 'MedicationRequest', field: 'subject' }),
    ]).toEqual([
      'subject.display “Tyra Banks”, no reference value',
      'subject: no display or reference value',
      'And 19 more.',
      'MedicationRequest.subject',
    ])
  })
})

describe('a record’s sheet on the references it makes', () => {
  it('names a reference by its field and the type it names, the field alone when it says no type', () => {
    expect([
      referenceFieldLabel({ field: 'subject', referencedType: Option.some('Patient') }),
      referenceFieldLabel({ field: 'subject', referencedType: Option.none() }),
    ]).toEqual(['subject → Patient', 'subject'])
  })

  it('says what became of the record a reference names, by how the plan counts it, and when a reference keeps its display alone', () => {
    expect({
      ...Rec.map(LABEL_WORDING, ({ referencedState }) => referencedState),
      displayOnly: DISPLAY_ONLY_STATE,
    }).toEqual({
      Create: 'New',
      Update: 'Updated',
      LinkToExisting: 'Linked',
      DontAdd: 'Not added',
      Unneeded: 'Not needed',
      CombinedIntoNewRecord: 'Combined',
      CombinedIntoUndecidedRecord: 'Combined, needs a decision',
      Open: 'Select…',
      displayOnly: 'Display only',
    })
  })
})

describe('values the combined record’s JSON does not use', () => {
  const b = 'Tyra Banks from b.har'
  const c = 'Tyra Banks from c.har'

  it('says, for each reason, what is used and what is not, from which record, singular for one', () => {
    expect([
      valuesSetAsideLine({
        field: 'gender',
        reason: SetAsideReason.AnotherValueStands({ standing: 'female' }),
        standing: 'female',
        setAside: [{ value: 'male', record: b }],
      }),
      valuesSetAsideLine({
        field: 'gender',
        reason: SetAsideReason.AnotherValueStands({ standing: 'female' }),
        standing: 'female',
        setAside: [
          { value: 'male', record: b },
          { value: 'other', record: c },
        ],
      }),
      valuesSetAsideLine({
        field: 'deceasedDateTime',
        reason: SetAsideReason.AnotherVariantStands({
          standingVariant: 'deceasedBoolean',
          standing: true,
        }),
        standing: 'true',
        setAside: [{ value: '2020-01-01', record: b }],
      }),
      valuesSetAsideLine({
        field: 'extension',
        reason: SetAsideReason.ExtensionOfSameUrlStands({ standing: {} }),
        standing: '{"url":"u","valueString":"a"}',
        setAside: [{ value: '{"url":"u","valueString":"b"}', record: b }],
      }),
      valuesSetAsideLine({
        field: 'name',
        reason: SetAsideReason.CoveredByAnotherEntry({ standing: {} }),
        standing: 'Dr. Tyra Banks',
        setAside: [
          { value: 'Tyra Banks', record: b },
          { value: 'T. Banks', record: c },
        ],
      }),
      valuesSetAsideLine({
        field: 'contained',
        reason: SetAsideReason.MeaningfulInItsOwnRecordOnly(),
        standing: '',
        setAside: [{ value: '{"resourceType":"Medication"}', record: b }],
      }),
      valuesSetAsideLine({
        field: 'link',
        reason: SetAsideReason.MeaningfulInItsOwnRecordOnly(),
        standing: '',
        setAside: [
          { value: 'Patient/1', record: b },
          { value: 'Patient/2', record: c },
        ],
      }),
    ]).toEqual([
      'gender: female is used; male from Tyra Banks from b.har is not.',
      'gender: female is used; male from Tyra Banks from b.har and other from Tyra Banks from c.har are not.',
      'deceasedBoolean: true is used; deceasedDateTime 2020-01-01 from Tyra Banks from b.har is not.',
      'extension: {"url":"u","valueString":"a"} is used; {"url":"u","valueString":"b"} from Tyra Banks from b.har is not.',
      'name: Dr. Tyra Banks is used, and covers Tyra Banks from b.har and T. Banks from Tyra Banks from c.har.',
      'contained: {"resourceType":"Medication"} from Tyra Banks from b.har is not carried over: it only means something inside its own record.',
      'link: Patient/1 from Tyra Banks from b.har and Patient/2 from Tyra Banks from c.har are not carried over: they only mean something inside their own records.',
    ])
  })

  it('says identifiers that lack a system, a value or both are not added, singular for one', () => {
    expect([
      identifiersNotAddedLine({ lacking: 'system', setAside: [{ value: '12345', record: b }] }),
      identifiersNotAddedLine({
        lacking: 'value',
        setAside: [
          { value: '{"system":"https://x.example"}', record: b },
          { value: '{"system":"https://y.example"}', record: c },
        ],
      }),
      identifiersNotAddedLine({
        lacking: 'system or value',
        setAside: [{ value: '{"use":"usual"}', record: b }],
      }),
    ]).toEqual([
      'identifier: 12345 from Tyra Banks from b.har is not added: it has no system.',
      'identifier: {"system":"https://x.example"} from Tyra Banks from b.har and {"system":"https://y.example"} from Tyra Banks from c.har are not added: they have no value.',
      'identifier: {"use":"usual"} from Tyra Banks from b.har is not added: it has no system or value.',
    ])
  })

  it('heads the list, labels the values shown whole, and offers the rest of a long list', () => {
    expect([
      NOT_USED_HEADING,
      SHOW_VALUES_LABEL,
      USED_VALUE_LABEL,
      fromRecordLabel(b),
      showAllLabel(7),
    ]).toEqual(['Not used', 'Show values', 'Used', 'From Tyra Banks from b.har', 'Show all 7'])
  })
})

describe('combined records', () => {
  it('warns that pairs of ticked records are different people, naming each pair once, a sentence for each record and kind of evidence, singular for one', () => {
    const born = EvidenceOfDifferentEntities.BirthDatesAtOdds()
    const ofOthers = EvidenceOfDifferentEntities.PatientsAtOdds()
    const named = EvidenceOfDifferentEntities.NamesAtOdds()
    const nadia = 'Nadia Banks from e.har'
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((file) => `Tyra Banks from ${file}.har`)
    expect([
      differentEntitiesWarning([{ record: a, other: b, evidence: born }]),
      differentEntitiesWarning([
        { record: a, other: b, evidence: born },
        { record: a, other: c, evidence: born },
        { record: a, other: d, evidence: ofOthers },
        { record: b, other: c, evidence: born },
      ]),
      differentEntitiesWarning([{ record: b, other: c, evidence: born }]),
      differentEntitiesWarning([{ record: a, other: nadia, evidence: named }]),
    ]).toEqual([
      'Tyra Banks from a.har and Tyra Banks from b.har have different birth dates. Combine them only if they are the same person.',
      'Tyra Banks from a.har has a different birth date from Tyra Banks from b.har and Tyra Banks from c.har. Tyra Banks from a.har and Tyra Banks from d.har are records of different patients. Tyra Banks from b.har and Tyra Banks from c.har have different birth dates. Combine them only if they are all the same person.',
      'Tyra Banks from b.har and Tyra Banks from c.har have different birth dates. Combine them only if they are the same person.',
      'Tyra Banks from a.har and Nadia Banks from e.har have different names. Combine them only if they are the same person.',
    ])
  })

  it('tags an edited record Combined when records are combined into it, else Edited', () => {
    expect([editChipOf(0), editChipOf(1)]).toEqual(['Edited', 'Combined'])
  })

  it('says where a combined record goes by where its kept record goes, in one sentence with four endings', () => {
    const kept = 'Tyra Banks from a.har'
    expect(
      [
        WhereKeptRecordGoes.SavedAsNew(),
        WhereKeptRecordGoes.IntoServerRecord({ serverRecordTitle: 'T. Banks' }),
        WhereKeptRecordGoes.NotAdded(),
        WhereKeptRecordGoes.NotDecided(),
      ].map((whereKeptGoes) => combinedIntoText({ kept, whereKeptGoes }))
    ).toEqual([
      'Combined into Tyra Banks from a.har, which is saved as new',
      'Combined into Tyra Banks from a.har, which goes into the existing record T. Banks',
      'Combined into Tyra Banks from a.har, which is not added',
      'Combined into Tyra Banks from a.har, which needs a decision',
    ])
  })

  it('counts the records combined into a kept record on its row, before its referrers, and says nothing of none', () => {
    expect([
      recordReasonLine({ tag: 'New · no match', recordsCombinedIntoIt: 2, isUnneeded: false }),
      personReasonLine({
        fileTitle: 'a.har',
        tag: 'New · no match',
        recordsCombinedIntoIt: 1,
        referrers: 22,
        isUnneeded: false,
      }),
    ]).toEqual([
      'New · no match · 2 records combined into it',
      'a.har · New · no match · 1 record combined into it · referenced by 22 records',
    ])
  })

  it('counts combined records among a line of counts, and not on the summary card or in what a write writes', () => {
    const counts = countsOf({ Create: 1, CombinedIntoNewRecord: 2 })
    expect({
      groupLine: recordGroupLine(counts),
      onSummaryCard: isCountedOnSummaryCard('CombinedIntoNewRecord'),
      written: completeLine(counts),
    }).toEqual({
      groupLine: '1 new · 2 combined',
      onSummaryCard: false,
      written: '1 new, 0 updated, 0 linked.',
    })
  })

  it('names the combine dialog, its two steps and what each says, in words true wherever the combined record goes', () => {
    expect([
      COMBINE_INTO_IMPORTED_LABEL,
      combineIntoImportedOptionLabel('Tyra Banks from a.har'),
      combineRecordsLabel('Patient'),
      combineWithAnotherLabel('Patient'),
      COMBINE_RECORDS_TITLE,
      tickRecordsHeading('Patient'),
      COMBINE_EXPLANATION,
      CANNOT_BE_COMBINED_LINE,
      TICK_TWO_OR_MORE_LABEL,
      CHECK_COMBINED_RECORD_LABEL,
      COMBINED_RECORD_HEADING,
      madeFromLine({
        keptRecord: 'Tyra Banks from a.har',
        whereItGoes: WhereKeptRecordGoes.SavedAsNew(),
      }),
      disagreementLine({
        keptRecord: 'Tyra Banks from a.har',
        whereItGoes: WhereKeptRecordGoes.SavedAsNew(),
        isAnyNameCovered: false,
      }),
      disagreementLine({
        keptRecord: 'Tyra Banks from a.har',
        whereItGoes: WhereKeptRecordGoes.SavedAsNew(),
        isAnyNameCovered: true,
      }),
      SHOW_JSON_LABEL,
      JSON_UNREADABLE_LINE,
      COMBINED_RECORD_JSON_LABEL,
      MADE_FROM_HEADING,
      combinationReplacesEditsLine(2),
      combinationRemovesOtherEditsLine(1),
      combinationRemovesOtherEditsLine(2),
      BACK_LABEL,
      COMBINE_RECORDS_LABEL,
      EDIT_KEPT_RECORD_LINE,
      notCombinedLine({
        keptRecord: 'Tyra Banks from a.har',
        whereItGoes: WhereKeptRecordGoes.SavedAsNew(),
      }),
      editRemovedByLaterChoiceLine({
        keptRecord: 'Tyra Banks from a.har',
        whereItGoes: WhereKeptRecordGoes.SavedAsNew(),
      }),
      ANSWER_CHANGE_REMOVES_LINE,
      KEPT_RECORD_TAG,
      TAKE_OUT_OF_COMBINATION_LINE,
    ]).toEqual([
      'Combine into this imported record',
      'Combine into Tyra Banks from a.har',
      'Combine Patient records…',
      'Combine with another Patient…',
      'Combine imported records',
      'Tick the Patient records that are the same',
      'The records you tick become one record, which goes where the first ticked record in this list goes now. Next you check its JSON. All their identifiers go with it, and records that reference any of them will reference it instead.',
      "Can't be combined: an existing record has its identifier and may be the same record. To put another record with it, choose that existing record for both.",
      'Tick two or more records',
      'Check the combined record',
      'Check the combined record',
      'It starts from Tyra Banks from a.har, the kept record, and adds each field and list item the others have that it lacks. Everything else can be changed here.',
      'Where two records disagree, the one listed first stands.',
      'Where two records disagree, the one listed first stands, except that a fuller name stands for the shorter names it covers, and a name in mixed case for the same name in capitals.',
      'Show the JSON',
      "The JSON can't be read: fix it to see the summary.",
      'Combined record JSON',
      'Made from',
      'This JSON replaces your edits to 2 of these records.',
      'Combining removes your edits to 1 other record that updates the same existing record.',
      'Combining removes your edits to 2 other records that update the same existing record.',
      'Back',
      'Combine records',
      'This record has nothing of its own to edit while it is combined: only its identifiers go with the record it is combined into, wherever that goes. To change what is written, edit',
      "What the other records hold could not be added to this JSON automatically, so apart from their identifiers it is Tyra Banks from a.har's alone. Copy what you need from the records under Made from.",
      'This JSON is kept as an edit to Tyra Banks from a.har. Taking a record back out of the combination leaves what it brought in this JSON. Choosing an existing record for Tyra Banks from a.har later removes the edit. You are asked first if you changed it.',
      'Changing your answer later removes the combined record. You are asked first if you changed it.',
      'Kept',
      'Choose another option to take this record out of the combination.',
    ])
  })

  it('says, of a kept record that goes into an existing record, that the JSON starts from what it writes there, and that any other choice removes it', () => {
    const merged = {
      keptRecord: 'Tyra Banks from a.har',
      whereItGoes: WhereKeptRecordGoes.IntoServerRecord({ serverRecordTitle: 'T. Banks' }),
    }

    expect([
      madeFromLine(merged),
      disagreementLine({ ...merged, isAnyNameCovered: true }),
      notCombinedLine(merged),
      editRemovedByLaterChoiceLine(merged),
    ]).toEqual([
      'It starts from what Tyra Banks from a.har, the kept record, writes into the existing record T. Banks, and adds each field and list item the records under Made from have that it lacks. Everything else can be changed here.',
      'Where two records disagree, what Tyra Banks from a.har writes into the existing record T. Banks stands, then the record listed first, except that a fuller name stands for the shorter names it covers, and a name in mixed case for the same name in capitals.',
      'What the other records hold could not be added to this JSON automatically, so apart from their identifiers it is what Tyra Banks from a.har writes into the existing record T. Banks, nothing added. Copy what you need from the records under Made from.',
      'This JSON is kept as an edit to Tyra Banks from a.har. Taking a record back out of the combination leaves what it brought in this JSON. Any choice for Tyra Banks from a.har other than the existing record T. Banks removes the edit. You are asked first if you changed it.',
    ])
  })

  it('says where a record goes now on its line of the list, where the combined record goes over the actions, and what its JSON is', () => {
    const wheres = [
      WhereKeptRecordGoes.SavedAsNew(),
      WhereKeptRecordGoes.IntoServerRecord({ serverRecordTitle: 'T. Banks' }),
      WhereKeptRecordGoes.NotAdded(),
      WhereKeptRecordGoes.NotDecided(),
    ]
    expect([
      ...wheres.map(whereRecordGoesNowText),
      ...wheres.map((whereItGoes) =>
        whereCombinedRecordGoesLine({ keptRecord: 'Tyra Banks from a.har', whereItGoes })
      ),
      ...wheres.map((whereItGoes) =>
        combinedRecordJsonLine({ keptRecord: 'Tyra Banks from a.har', whereItGoes })
      ),
    ]).toEqual([
      'Saved as new',
      'Goes into the existing record T. Banks',
      'Not added',
      'Needs a decision',
      'The records are saved as one new record.',
      'The records go into the existing record T. Banks.',
      'The records are not added.',
      'Nothing is decided for Tyra Banks from a.har yet, so none of the records is added.',
      "This JSON is the new record, and shows the identifiers of all the records. Its resourceType and identifiers can't be changed here.",
      "This JSON is written into the existing record T. Banks, and shows the identifiers of all the records. Its resourceType, id and identifiers can't be changed here.",
      "This JSON is used only if you save Tyra Banks from a.har as a new record. Its resourceType and identifiers can't be changed here.",
      "This JSON is used only if you save Tyra Banks from a.har as a new record. Its resourceType and identifiers can't be changed here.",
    ])
  })
})
