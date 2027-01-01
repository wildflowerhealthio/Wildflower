/**
 * Every sentence, label and plural the import plan page shows, held apart
 * from the components so the page, its tests and the host app's end-to-end
 * assertions all name the same text.
 *
 * @packageDocumentation
 */
import type { DicomSettings } from '@wildflowerhealthio/dicom-importer-core'
import { HealthCardProvince } from '@wildflowerhealthio/fhir-ca-infoway'
import {
  type EntryOutcome,
  type MatchGrade,
  EvidenceOfDifferentEntities,
} from '@wildflowerhealthio/fhir-r4/clients'
import { ExistingRecord, type RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import { PlanningFailure } from '@wildflowerhealthio/importer-core/planning'
import {
  type PlanResolution,
  PlanTotals,
  type ReferenceTarget,
  type SetAsideReason,
} from '@wildflowerhealthio/importer-core/review'
import { WriteFailure } from '@wildflowerhealthio/importer-core/writing'
import type { LifeLabsPdfSettings } from '@wildflowerhealthio/lifelabs-pdf-importer-core'
import { Array as Arr, Data, Match, Number as Num, Option, String as Str, Struct } from 'effect'

import type {
  ChoiceChangeConfirmScope,
  TakenOutOfCombination,
  WhereTakenOutGo,
} from '../choice-change-confirm-scope.ts'
import type * as ExistingRecordQuery from '../existing-picker/existing-record-query.ts'
import type { FileSetTitle } from '../file-set-title.ts'

/** The name of the region that holds the whole import plan. */
const IMPORT_PLAN_LABEL = 'Import plan'

/** The name of the summary card's region. */
const SUMMARY_LABEL = 'Summary'

/** The kicker over the summary card's title: the plan is not written yet. */
const IMPORT_PLAN_KICKER = 'Import plan · not imported yet'

/** The kicker over the summary card's title while the plan's write is in flight. */
const IMPORTING_PLAN_KICKER = 'Import plan · importing…'

/** The heading once the plan is written. */
const COMPLETE_HEADING = 'Import complete'

/** The action that drops the plan and goes back to Choose files, the files chosen still there. */
const CANCEL_IMPORT_LABEL = 'Cancel import'

/** The action after an import that goes back to Choose files, with no files chosen. */
const IMPORT_MORE_FILES_LABEL = 'Import more files'

/** The line of a picked file no format recognised. */
const NOT_RECOGNISED_LINE = 'Not a recognised format'

/** The line of a picked file its format could not read. */
const UNREADABLE_LINE = 'Could not be read'

/** The line of a picked file skipped because it is the same file as `firstFileName`, picked before it. */
const skippedAsSameFileLine = (firstFileName: string): string =>
  `Skipped: the same file as ${firstFileName}`

/** The Import these records section's sentence, with no Import, when every record is the same as an existing one. */
const ALL_SAME_AS_EXISTING_SENTENCE =
  'Nothing to import. Every record is the same as an existing record.'

/** The Import these records section's sentence, with no Import, when no record is new or updated and some are not added. */
const NONE_NEW_OR_UPDATED_SENTENCE = 'Nothing to import. No record is new or updated.'

/** The Import these records section's sentence, with no Import, when no record could be read from the picked files. */
const NO_RECORDS_READ_SENTENCE = 'No records could be read from these files.'

/** Said when the transaction was never sent, so nothing was written. */
const NOT_SENT_MESSAGE =
  'The records could not be sent to the server. No records were written. The import plan is kept.'

/** Said when the transaction was not sent because the server holds a record where the write would save one as new, so nothing was written. */
const WOULD_REPLACE_STORED_RECORDS_MESSAGE =
  'The server now holds a record where one would be saved as new. No records were written. The import plan is kept.'

/** The action that reads the server again after {@link WOULD_REPLACE_STORED_RECORDS_MESSAGE}, so the plan offers the record the server now holds. */
const READ_SERVER_AGAIN_LABEL = 'Read the server again'

/** Said when the transaction was refused, so nothing was written. */
const REFUSED_MESSAGE = 'No records were written. The import plan is kept.'

/** Said when no answer came back, so the transaction may have been written. */
const UNANSWERED_MESSAGE =
  'No answer came back, so it is not known whether the records were written. The import plan is kept.'

/** What a write failure says: not sent, not sent since it would replace stored records, refused, or unanswered. */
const writeFailureMessage = (failure: WriteFailure.Type): string =>
  WriteFailure.match(failure, {
    NotSent: () => NOT_SENT_MESSAGE,
    WouldReplaceStoredRecords: () => WOULD_REPLACE_STORED_RECORDS_MESSAGE,
    Refused: () => REFUSED_MESSAGE,
    Unanswered: () => UNANSWERED_MESSAGE,
  })

/**
 * The heading over the records a reviewer decides: the summary card's count
 * of them and their section. It counts by `needsDecision`, not by a label.
 */
const NEEDS_A_DECISION_HEADING = 'Needs a decision'

/** How the records a sentence names are joined: "Tyra Banks from b.har and Tyra Banks from c.har". */
const recordList = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' })

/** `count` beside `noun`, singular for one, else `nouns` (`noun` + "s" by default). */
const countOf = (count: number, noun: string, nouns = `${noun}s`): string =>
  `${count} ${count === 1 ? noun : nouns}`

/** The summary card's title: "47 records from 3 files". */
const summaryTitle = (records: number, files: number): string =>
  `${countOf(records, 'record')} from ${countOf(files, 'file')}`

/**
 * Under the Needs a decision count: how many decisions are still to be made
 * (`ImportPlan.keysToDecide`), so a record combined into another is not
 * counted again, and the records that may be one person are one.
 */
const openLine = (decisionsToMake: number): string => `${decisionsToMake} open`

/** How many records of `counts` carry `label`, and its count word ({@link LABEL_WORDING}): "12 new". */
const labelPartOf = (counts: PlanTotals.Counts, label: PlanResolution.Label): string =>
  `${counts.byLabel[label]} ${LABEL_WORDING[label].countWord}`

/**
 * What `counts` says of each count word of its labels: "12 new", "2
 * updated", "55 linked", then what is not added, not needed, combined
 * and open, each part only when it counts a record. Labels that share a count
 * word are one part, so records combined into a record saved as new and
 * with one that needs a decision are counted together.
 */
const labelPartsOf = (counts: PlanTotals.Counts): readonly string[] => {
  const labels = Struct.keys(LABEL_WORDING)
  return Arr.dedupe(labels.map((label) => LABEL_WORDING[label].countWord)).flatMap((countWord) => {
    const records = Num.sumAll(
      labels
        .filter((label) => LABEL_WORDING[label].countWord === countWord)
        .map((label) => counts.byLabel[label])
    )
    return records === 0 ? [] : [`${records} ${countWord}`]
  })
}

/** How many records `counts` counts: "69 records". The write bar's first line, over the plan's counts. */
const recordCountLine = (counts: PlanTotals.Counts): string =>
  countOf(PlanTotals.recordsOf(counts), 'record')

/**
 * A file set's status line: "69 records · 12 new · 2 updated · 55 linked",
 * then what is not added, not needed, combined and open, each part only when
 * it counts a record.
 */
const fileSetLine = (counts: PlanTotals.Counts): string =>
  [recordCountLine(counts), ...labelPartsOf(counts)].join(' · ')

/** What a write creates, updates and links: "47 new, 2 updated, 65 linked". */
const writtenCounts = (counts: PlanTotals.Counts): string =>
  [
    labelPartOf(counts, 'Create'),
    labelPartOf(counts, 'Update'),
    labelPartOf(counts, 'LinkToExisting'),
  ].join(', ')

/** The Import these records section's heading. */
const IMPORT_THESE_RECORDS_HEADING = 'Import these records'

/** The line under the Import these records heading, while there is an Import: what the write does. */
const IMPORT_THESE_RECORDS_LINE =
  'The records are written to the server together. If the server refuses any one of them, none are written.'

/**
 * The Import button's label, the same whether or not it waits: the text
 * beside it says why it waits, or what it writes.
 */
const WRITE_BUTTON_LABEL = 'Import'

/** The Import button's label while the write is in flight. */
const IMPORTING_LABEL = 'Importing…'

/** "a" or "an" before `word`, by its first letter. */
const articleFor = (word: string): string => (/^[AEIOU]/iu.test(word) ? 'an' : 'a')

/** What names a record a reviewer is to select something for, as a sentence names it. */
interface RecordToSelect {
  readonly resourceType: string
  /** The record's title in a sentence. */
  readonly title: string
  /** The title of the file set it is listed under. */
  readonly fileTitle: string
}

/**
 * The words before the file's title in a Needs a decision card's title:
 * "Select a Patient record for Tyra Banks from".
 */
const selectRecordLead = ({ resourceType, title }: Omit<RecordToSelect, 'fileTitle'>): string =>
  `Select ${articleFor(resourceType)} ${resourceType} record for ${title} from`

/** A Needs a decision card's title: "Select a Patient record for Tyra Banks from a.har". */
const selectRecordTitle = (record: RecordToSelect): string =>
  `${selectRecordLead(record)} ${record.fileTitle}`

/**
 * The write bar's action beside a waiting Import while a decision is still
 * to be made, which scrolls to the first record to decide: "2 decisions to
 * make". It counts decisions (`ImportPlan.keysToDecide`), so a record
 * combined into another is not counted again, and the records that may be one
 * person are one.
 */
const decisionsToMakeLabel = (decisionsToMake: number): string =>
  `${countOf(decisionsToMake, 'decision')} to make`

/** The line under the Needs a decision heading while every record listed is in a same-person question: with what an answer is waited on for while a decision is still to be made. */
const mayBeOnePersonLine = (isAnyToDecide: boolean): string =>
  `Some of the records in your files may be the same person.${isAnyToDecide ? ' Nothing is imported until you have answered.' : ''}`

/** The line under the Needs a decision heading: why these records are asked about. */
const NEEDS_A_DECISION_LINE =
  'These records were matched on their contents rather than an identifier, had an identifier that matched more than one existing record, one for another patient, one for a patient who is not a certain match or a person with another birth date or name, matched another imported record, or named no Patient record.'

/** Why a clinical record that names no patient needs a decision, on its card and in its sheet. */
const NAMES_NO_PATIENT = 'names no Patient record'

/**
 * Why a record needs a decision, as its card's meta line says it: it has
 * several identity matches (`IdentityMatches`), there is evidence its one
 * identity match is another entity's (`IdentityMatchOfDifferentEntity`,
 * holding that evidence), its one identity match is a record of a patient
 * who is not certainly its own (`IdentityMatchOfPatientNotCertain`), no
 * existing record matches it and other imported records do, so they may be one
 * person (`MatchesIncomingRecords`), it is the record others are combined
 * into and the server may hold some of those (`CombinedMayBeOnServer`,
 * each as a sentence names it), it is a
 * clinical record that names no patient (`NoPatientNamed`), or existing
 * records match it by name only (`NameMatches`,
 * with the identity fields the incoming record states that no match
 * differs on). `IdentityMatches` and `IdentityMatchOfDifferentEntity` also
 * hold how many existing records match it by name only
 * (`matchesByNameOnly`): a Patient whose number is someone else's on the
 * server is also looked for by name.
 */
type DecisionReason = Data.TaggedEnum<{
  IdentityMatches: { readonly count: number; readonly matchesByNameOnly: number }
  IdentityMatchOfDifferentEntity: {
    readonly evidence: EvidenceOfDifferentEntities.Type
    readonly matchesByNameOnly: number
  }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  IdentityMatchOfPatientNotCertain: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NoPatientNamed: Record<never, never>
  NameMatches: { readonly count: number; readonly sameFields: readonly string[] }
  MatchesIncomingRecords: { readonly count: number }
  CombinedMayBeOnServer: { readonly records: Arr.NonEmptyReadonlyArray<string> }
}>

const DecisionReason = Data.taggedEnum<DecisionReason>()

/**
 * What a card says of a record's one identity match there is evidence is
 * another entity's: "identifier match, but another patient" for a record of
 * another patient, "identifier match, but another birth date" for a Patient
 * born on another day, "identifier match, but another name" for a person
 * whose names are at odds with the record's.
 */
const identityMatchOfDifferentEntityText: (evidence: EvidenceOfDifferentEntities.Type) => string =
  EvidenceOfDifferentEntities.$match({
    PatientsAtOdds: () => 'identifier match, but another patient',
    BirthDatesAtOdds: () => 'identifier match, but another birth date',
    NamesAtOdds: () => 'identifier match, but another name',
  })

/** What a card says of a record's one identity match whose patient is not certainly the record's own. */
const IDENTITY_MATCH_OF_PATIENT_NOT_CERTAIN =
  'identifier match, but its patient is not a certain match'

/**
 * A Needs a decision card's meta line: "Not selected · 2 name matches ·
 * referenced by 22 records · same name, birthDate". "Not selected" only
 * while nothing is chosen; "N identifier matches" for a record with several
 * identity matches, "identifier match, but another patient" or "identifier
 * match, but another birth date" for one there is evidence is another
 * entity's, "identifier match, but its patient is not a certain match" for
 * one whose patient is not certainly the record's own, "matches 2 other
 * imported records" for one that may be one person with them, "Tyra Banks
 * from clinic.har, combined into it, may already be on the server" for the
 * record others are combined into, "names no Patient record" for one that
 * names no patient,
 * "N name matches" and the fields they agree on, when any, for a record
 * matched by name only; "N name matches" too after an identity match's
 * part, when existing records also match the record by name only; the
 * referrers only when a record references it.
 */
const decisionMetaLine = ({
  isOpen,
  reason,
  referrers,
}: {
  /** Whether nothing is chosen for the record. */
  readonly isOpen: boolean
  readonly reason: DecisionReason
  readonly referrers: number
}): string =>
  [
    isOpen ? 'Not selected' : null,
    ...DecisionReason.$match(reason, {
      IdentityMatches: ({ count, matchesByNameOnly }) => [
        countOf(count, 'identifier match', 'identifier matches'),
        nameMatchesText(matchesByNameOnly),
        referredText(referrers),
      ],
      IdentityMatchOfDifferentEntity: ({ evidence, matchesByNameOnly }) => [
        identityMatchOfDifferentEntityText(evidence),
        nameMatchesText(matchesByNameOnly),
        referredText(referrers),
      ],
      IdentityMatchOfPatientNotCertain: () => [
        IDENTITY_MATCH_OF_PATIENT_NOT_CERTAIN,
        referredText(referrers),
      ],
      NoPatientNamed: () => [NAMES_NO_PATIENT, referredText(referrers)],
      MatchesIncomingRecords: ({ count }) => [
        `matches ${countOf(count, 'other imported record')}`,
        referredText(referrers),
      ],
      CombinedMayBeOnServer: ({ records }) => [
        `${recordList.format(records)}, combined into it, may already be on the server`,
        referredText(referrers),
      ],
      NameMatches: ({ count, sameFields }) => [
        nameMatchesText(count),
        referredText(referrers),
        sameFields.length === 0 ? null : `same ${sameFields.join(', ')}`,
      ],
    }),
  ]
    .filter((part) => part !== null)
    .join(' · ')

/**
 * "1 name match": how many existing records match a record by name only,
 * the one wording of that count, alone or beside the record's identity
 * matches; `null` when none does.
 */
const nameMatchesText = (matchesByNameOnly: number): string | null =>
  matchesByNameOnly === 0 ? null : countOf(matchesByNameOnly, 'name match', 'name matches')

/** "referenced by 22 records"; `null` when no record references it. */
const referredText = (referrers: number): string | null =>
  referrers === 0 ? null : `referenced by ${countOf(referrers, 'record')}`

/** The kicker of the incoming record's option, before its file's title. */
const IMPORTED_KICKER = 'Imported'

/** When an existing record was last updated: "updated 2026-06-02". */
const updatedOnText = (date: string): string => `updated ${date}`

/**
 * The parts of an existing record's option's kicker, shown joined by " · "
 * and never broken inside one: "Existing", "updated 2026-06-02", "probable
 * match", the date only when the record says when it was last updated, the
 * grade only when it matches the incoming record
 * (`ExistingRecord.gradeIfMatched`), so not for one the reviewer chose. A
 * record of another patient than the incoming record
 * (`ExistingRecord.hasEvidenceOfDifferentPatients`) says that in the grade's place.
 */
const existingKicker = ({
  updatedOn,
  knownBy,
}: {
  /** The date it was last updated, `YYYY-MM-DD`. */
  readonly updatedOn: Option.Option<string>
  readonly knownBy: ExistingRecord.KnownBy
}): readonly string[] => [
  'Existing',
  ...Option.toArray(Option.map(updatedOn, updatedOnText)),
  ...(ExistingRecord.hasEvidenceOfDifferentPatients(knownBy)
    ? ['another patient']
    : Option.toArray(
        Option.map(ExistingRecord.gradeIfMatched(knownBy), (grade) => `${grade} match`)
      )),
]

/** Between the parts of an option's kicker: no break before the dot, so it ends a line rather than starting one. */
const KICKER_SEPARATOR = '\u00A0· '

/** The radio label of the incoming record's option. */
const SAVE_AS_NEW_LABEL = 'Save as a new record'

/** The radio label of an existing record's option. */
const USE_EXISTING_LABEL = 'Use this existing record'

/** The radio label of the option of the kept record, on the card and in the sheet of a record combined into it. */
const COMBINE_INTO_IMPORTED_LABEL = 'Combine into this imported record'

/** An imported record as a sentence names it: "Tyra Ashford from lifelabs.pdf". */
const recordFromFileText = ({ title, fileTitle }: Omit<RecordToSelect, 'resourceType'>): string =>
  `${title} from ${fileTitle}`

/**
 * Where the kept record goes, which is where every record combined into it
 * goes: it is saved as new (`SavedAsNew`), it goes into a server record
 * (`IntoServerRecord`, holding that record's title), it is not added
 * (`NotAdded`), or nothing is decided for it yet (`NotDecided`).
 */
type WhereKeptRecordGoes = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  SavedAsNew: Record<never, never>
  IntoServerRecord: { readonly serverRecordTitle: string }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NotAdded: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NotDecided: Record<never, never>
}>

const WhereKeptRecordGoes = Data.taggedEnum<WhereKeptRecordGoes>()

/** What a sentence says of a kept record, after its name: "is saved as new", "goes into the existing record Tyra Banks", "is not added" or "needs a decision". */
const whereItGoesText: (whereItGoes: WhereKeptRecordGoes) => string = WhereKeptRecordGoes.$match({
  SavedAsNew: () => 'is saved as new',
  IntoServerRecord: ({ serverRecordTitle }) => `goes into the existing record ${serverRecordTitle}`,
  NotAdded: () => 'is not added',
  NotDecided: () => 'needs a decision',
})

/**
 * What a combined record's row, card and sheet say became of it, with no
 * full stop: "Combined into Tyra Banks from a.har, which is saved as new",
 * "…, which goes into the existing record Tyra Banks", "…, which is not
 * added" or "…, which needs a decision".
 */
const combinedIntoText = ({
  kept,
  whereKeptGoes,
}: {
  /** The kept record as a sentence names it ({@link recordFromFileText}). */
  readonly kept: string
  readonly whereKeptGoes: WhereKeptRecordGoes
}): string => `Combined into ${kept}, which ${whereItGoesText(whereKeptGoes)}`

/**
 * Said after {@link combinedIntoText} on a combined record's card and in its
 * sheet, over its options: how the record leaves the combination.
 */
const TAKE_OUT_OF_COMBINATION_LINE =
  'Choose another option to take this record out of the combination.'

/** The heading over the records combined into a kept record, on its card and in its sheet. */
const COMBINED_INTO_THIS_HEADING = 'Combined into this record'

/** "1 record combined into it": how many records are combined into a kept record, on its row; `null` when none is. */
const combinedIntoItText = (recordsCombinedIntoIt: number): string | null =>
  recordsCombinedIntoIt === 0
    ? null
    : `${countOf(recordsCombinedIntoIt, 'record')} combined into it`

/** The radio label of the line that leaves the record out. */
const DONT_ADD_LABEL = "Don't add"

/** An option's value for a field it has no value for. */
const NOT_RECORDED = 'Not recorded'

/** Before an identifier a merge adds to an existing record. */
const ADDS_IDENTIFIER_LEAD = 'Adds identifier'

/** The heading over an existing record's differences while its option is not selected. */
const DIFFERENCES_HEADING = 'Differences'

/** Between a field and the value the import gives a field the existing record has no value for. */
const GAINS_WORD = 'gains'

/**
 * Said under the incoming record's option once it is selected: "22 records
 * will reference the new record."; `None` when no record references it.
 */
const saveAsNewOutcome = (referrers: number): Option.Option<string> =>
  referrers === 0
    ? Option.none()
    : Option.some(`${countOf(referrers, 'record')} will reference the new record.`)

/** ", with 1 field updated" when a field is taken; nothing when none is. */
const fieldsUpdatedClause = (fieldsUpdated: number): string =>
  fieldsUpdated === 0 ? '' : `, with ${countOf(fieldsUpdated, 'field')} updated`

/**
 * Said under an existing record's option once it is selected: "22 records
 * will reference this record instead, with 1 field updated.", the clause
 * only when a field is taken; when no record references it, "This record
 * will have 1 field updated.", and `None` when no field is taken either.
 */
const existingRecordOutcome = ({
  referrers,
  fieldsUpdated,
}: {
  readonly referrers: number
  readonly fieldsUpdated: number
}): Option.Option<string> => {
  if (referrers > 0) {
    return Option.some(
      `${countOf(referrers, 'record')} will reference this record instead${fieldsUpdatedClause(fieldsUpdated)}.`
    )
  }
  return fieldsUpdated === 0
    ? Option.none()
    : Option.some(`This record will have ${countOf(fieldsUpdated, 'field')} updated.`)
}

/**
 * Said beside Don't add once it is selected, by the stub its referrers'
 * references land on (`ReferenceTarget.stubOf`): "22 records keep a
 * reference to “Tyra Banks” by identifier only" for a record with a key
 * identifier, "… keep a reference by identifier only" when the stub shows
 * nothing, and "22 records keep the display “Weight” with no reference"
 * for one without; `None` when no record references it.
 */
const dontAddOutcome = ({
  referrers,
  stub,
}: {
  readonly referrers: number
  readonly stub: ReferenceTarget.StubTarget
}): Option.Option<string> => {
  const keep = `${countOf(referrers, 'record')} ${referrers === 1 ? 'keeps' : 'keep'}`
  return referrers === 0
    ? Option.none()
    : Option.some(
        Match.value({
          isKeyed: Option.isSome(stub.keyIdentifier),
          quoted: Option.map(stub.display, (display) => `“${display}”`),
        }).pipe(
          Match.when(
            { isKeyed: true, quoted: Option.isSome },
            ({ quoted }) => `${keep} a reference to ${quoted.value} by identifier only`
          ),
          Match.when({ isKeyed: true }, () => `${keep} a reference by identifier only`),
          Match.when(
            { quoted: Option.isSome },
            ({ quoted }) => `${keep} the display ${quoted.value} with no reference`
          ),
          Match.orElse(() => `${keep} no reference to it`)
        )
      )
}

/**
 * The checkbox that takes the import's fields into an existing record:
 * "Update with import details", then " · 1 of 2" when more than one field
 * differs.
 *
 * @remarks
 * With one differing field the checkbox's own state says all a count
 * would ("1 of 1" or "0 of 1"), so, as in the design's prototype, the count
 * is shown only when there is more than one.
 */
const updateWithImportLabel = ({
  taken,
  differing,
}: {
  readonly taken: number
  readonly differing: number
}): string => `Update with import details${differing > 1 ? ` · ${taken} of ${differing}` : ''}`

/** The kicker over Decided automatically: nothing in it needs the reviewer. */
const DECIDED_AUTOMATICALLY_KICKER = 'Optional'

/** The heading of the records that need no decision. */
const DECIDED_AUTOMATICALLY_HEADING = 'Decided automatically'

/**
 * The line under the Decided automatically heading: "47 records. Matched by
 * identifier, or with no similar existing record. Change any; changes are
 * listed first."
 */
const decidedAutomaticallyLine = (records: number): string =>
  `${countOf(records, 'record')}. Matched by identifier, or with no similar existing record. Change any; changes are listed first.`

/** The heading of the people the other records reference. */
const PEOPLE_HEADING = 'Patient and Practitioner'

/** The line under the people's heading. */
const PEOPLE_LINE = 'Other records reference these.'

/** A group's heading: its records' type and how many there are, "MedicationRequest · 9". */
const recordGroupHeading = (resourceType: string, records: number): string =>
  `${resourceType} · ${records}`

/**
 * A group's status line, or, over the plan's counts, the write bar's second
 * line: "2 new · 7 linked", each part only when it counts a record.
 */
const recordGroupLine = (counts: PlanTotals.Counts): string => labelPartsOf(counts).join(' · ')

/** The name of a group's menu: "Set every MedicationRequest". */
const setEveryLabel = (resourceType: string): string => `Set every ${resourceType}`

/** The group menu's item that saves every record of the group as a new one: "Create all 9". */
const createAllLabel = (records: number): string => `Create all ${records}`

/** The group menu's item that clears the reviewer's choice for every record of the group. */
const RESET_TO_SUGGESTED_LABEL = 'Reset to suggested'

/** The group menu's item that adds none of the group's records. */
const DONT_ADD_ANY_LABEL = "Don't add any"

/** The action under a group's rows that lists `more` more: "Show 20 more". */
const showMoreLabel = (more: number): string => `Show ${more} more`

/** The line of a group's rows folded away: "12 same as existing". */
const sameAsExistingLine = (records: number): string => `${records} same as existing`

/** The line of a file set's routine notes folded away: "6 routine notes". */
const routineNotesLine = (notes: number): string => countOf(notes, 'routine note')

/** The title of the plan page's folded decode diagnostics. */
const DECODE_DIAGNOSTICS_TITLE = 'Decode diagnostics'

/** What the decode diagnostics are for, above their Copy button. */
const DECODE_DIAGNOSTICS_PURPOSE =
  'Share these counts of how well the importer read your files with Wildflower’s developers; they hold no record contents.'

/** The action that copies the decode diagnostics' text. */
const COPY_DECODE_DIAGNOSTICS_LABEL = 'Copy decode diagnostics'

/** The Copy button once the text it shows is on the clipboard. */
const COPIED_DECODE_DIAGNOSTICS_LABEL = 'Copied'

/** What a screen reader hears once the decode diagnostics are on the clipboard. */
const DECODE_DIAGNOSTICS_COPIED_ANNOUNCEMENT = 'Decode diagnostics copied.'

/** What the page says above Copy when the clipboard refuses the decode diagnostics. */
const COPY_DECODE_DIAGNOSTICS_REFUSED = 'Couldn’t copy. Select the text below and copy it yourself.'

/** The action that unfolds what a fold line folds. */
const SHOW_LABEL = 'Show'

/** The action that folds it away again. */
const HIDE_LABEL = 'Hide'

/** The chip of a row whose choice the reviewer changed from its suggestion. */
const CHANGED_CHIP = 'Changed'

/** The link before a changed row's choice that puts it back to its suggestion. */
const RESET_LABEL = 'Reset'

/**
 * What a row's choice (`RowChoiceSelect`) is filled with while nothing is
 * chosen; never shown on a row, since a record decided automatically always
 * has a choice. A record's sheet says it of a record it references that
 * nothing is decided for.
 */
const SELECT_PLACEHOLDER = 'Select…'

/** What the page calls the records that carry one label of the plan (`PlanResolution.Label`). */
interface LabelWording {
  /** What became of a record that carries it, said after how many: "12 new", "47 new, 2 updated". */
  readonly countWord: string
  /** Whether the summary card counts the records that carry it, headed by its count word ({@link summaryHeadingOf}). */
  readonly isCountedOnSummaryCard: boolean
  /** What a record's sheet says became of a record it references that carries it. */
  readonly referencedState: string
}

/** How the page words each label of the plan, in the order the summary card and a line of counts list them. */
const LABEL_WORDING = {
  Create: { countWord: 'new', isCountedOnSummaryCard: true, referencedState: 'New' },
  Update: { countWord: 'updated', isCountedOnSummaryCard: true, referencedState: 'Updated' },
  LinkToExisting: { countWord: 'linked', isCountedOnSummaryCard: true, referencedState: 'Linked' },
  DontAdd: { countWord: 'not added', isCountedOnSummaryCard: false, referencedState: 'Not added' },
  Unneeded: {
    countWord: 'not needed',
    isCountedOnSummaryCard: false,
    referencedState: 'Not needed',
  },
  CombinedIntoNewRecord: {
    countWord: 'combined',
    isCountedOnSummaryCard: false,
    referencedState: 'Combined',
  },
  CombinedIntoUndecidedRecord: {
    countWord: 'combined',
    isCountedOnSummaryCard: false,
    referencedState: 'Combined, needs a decision',
  },
  Open: { countWord: 'open', isCountedOnSummaryCard: false, referencedState: SELECT_PLACEHOLDER },
} as const satisfies { readonly [Label in PlanResolution.Label]: LabelWording }

/** A label the summary card counts the records of (`isCountedOnSummaryCard` in {@link LABEL_WORDING}). */
type SummaryCardLabel = {
  readonly [
    Label in PlanResolution.Label
  ]: (typeof LABEL_WORDING)[Label]['isCountedOnSummaryCard'] extends true ? Label : never
}[PlanResolution.Label]

/** Whether the summary card counts the records that carry `label`. */
const isCountedOnSummaryCard = (label: PlanResolution.Label): label is SummaryCardLabel =>
  LABEL_WORDING[label].isCountedOnSummaryCard

/** The summary card's heading over how many records carry `label`: its count word, capitalised. */
const summaryHeadingOf = (label: SummaryCardLabel): string =>
  Str.capitalize(LABEL_WORDING[label].countWord)

/**
 * A row's option that merges into an existing record: "Use Tyra Banks",
 * then ", updated" when the merge writes something to it.
 */
const useRecordLabel = ({
  title,
  updates,
}: {
  /** The existing record's title in a sentence. */
  readonly title: string
  readonly updates: boolean
}): string => `Use ${title}${updates ? ', updated' : ''}`

/** A row's option of the kept record its record is combined into, named as a sentence names it ({@link recordFromFileText}), since an existing record of the same name can be another option: "Combine into Tyra Banks from a.har". */
const combineIntoImportedOptionLabel = (keptRecord: string): string => `Combine into ${keptRecord}`

/** The name of a row's choice: "On import: Tyra Banks". */
const onImportLabel = (title: string): string => `On import: ${title}`

/**
 * The tag of a record with one identity match: "Identifier match · same as
 * existing", else "Identifier match · 2 fields differ". The page says
 * "identifier match" for an identity match
 * (`MatchBasis.ByIdentifier`).
 */
const identityMatchTag = (differing: number): string =>
  `Identifier match · ${differing === 0 ? 'same as existing' : `${countOf(differing, 'field')} ${differing === 1 ? 'differs' : 'differ'}`}`

/**
 * The tag of a record with one identity match that
 * differs from it on no field, though merging into it adds an identifier
 * the existing record lacks.
 */
const IDENTITY_MATCH_ADDS_TAG = 'Identifier match · adds an identifier'

/** The tag of a record no existing record matches. */
const NO_MATCH_TAG = 'New · no match'

/**
 * Said of an implied record that nothing written references,
 * so it is not written whatever its choice.
 */
const UNNEEDED_LINE = 'Not written: no record written references it'

/**
 * A row's last line: its tag, how many records are combined into it
 * ({@link combinedIntoItText}), then, for a record that is not needed,
 * {@link UNNEEDED_LINE}.
 */
const recordReasonLine = ({
  tag,
  recordsCombinedIntoIt,
  isUnneeded,
}: {
  readonly tag: string
  readonly recordsCombinedIntoIt: number
  readonly isUnneeded: boolean
}): string =>
  [tag, combinedIntoItText(recordsCombinedIntoIt), isUnneeded ? UNNEEDED_LINE : null]
    .filter((part) => part !== null)
    .join(' · ')

/**
 * A person's row's last line: "a.har · New · no match · 1 record
 * combined into it · referenced by 22 records", the combined records only when a
 * record is combined into it ({@link combinedIntoItText}), the referrers only
 * when a record references it. For a person that is not needed,
 * {@link UNNEEDED_LINE} in place of the referrers: none of them is written
 * naming it, so a count of them beside it would say it is referenced where
 * nothing written does.
 */
const personReasonLine = ({
  fileTitle,
  tag,
  recordsCombinedIntoIt,
  referrers,
  isUnneeded,
}: {
  /** The title of the file set it is listed under. */
  readonly fileTitle: string
  readonly tag: string
  readonly recordsCombinedIntoIt: number
  readonly referrers: number
  readonly isUnneeded: boolean
}): string =>
  [
    fileTitle,
    tag,
    combinedIntoItText(recordsCombinedIntoIt),
    isUnneeded ? UNNEEDED_LINE : referredText(referrers),
  ]
    .filter((part) => part !== null)
    .join(' · ')

/** A Patient's detail: "1990-01-02 · female", "No birth date" when it states none. */
const patientDetail = ({
  birthDate,
  gender,
}: {
  readonly birthDate: Option.Option<string>
  readonly gender: Option.Option<string>
}): string =>
  [Option.getOrElse(birthDate, () => 'No birth date'), ...Option.toArray(gender)].join(' · ')

/** A Practitioner's detail when it carries no identifier. */
const NO_IDENTIFIER = 'No identifier'

/** Said of a reference that keeps its display alone: the record it names is not added, or it names none. */
const DISPLAY_ONLY = 'display only'

/**
 * A reference's part of a row's detail: "subject: Tyra Banks", then " (display
 * only)" when the record it names is not added, so the reference keeps its
 * display alone.
 */
const referencePart = ({
  field,
  display,
  isDisplayOnly,
}: {
  /** The top-level field holding it. */
  readonly field: string
  readonly display: string
  readonly isDisplayOnly: boolean
}): string => `${field}: ${display}${isDisplayOnly ? ` (${DISPLAY_ONLY})` : ''}`

/** A row's detail when none of its record's references shows a reader anything. */
const NO_REFERENCES = 'No references to these records'

/**
 * A record's detail: its references' parts, then how many references it holds
 * in extensions, which have no part of their own, when it holds any:
 * "subject: Tyra Banks · requester: Dr. Brown · 3 extension references".
 */
const referencesDetail = ({
  parts,
  extensionReferences,
}: {
  readonly parts: readonly string[]
  readonly extensionReferences: number
}): string => {
  const shownParts =
    extensionReferences === 0
      ? parts
      : [...parts, countOf(extensionReferences, 'extension reference')]
  return shownParts.length === 0 ? NO_REFERENCES : shownParts.join(' · ')
}

/** A row's link that opens the existing-record picker, for a person with no existing record. */
const USE_EXISTING_LINK_LABEL = 'Use existing…'

/**
 * The link that opens the existing-record picker, for a person with an
 * existing record: a row's, and a card's under its options.
 */
const CHOOSE_ANOTHER_EXISTING_LABEL = 'Choose another existing record…'

/** The heading over a record's choice in its sheet, which names the choice's radio group. */
const ON_IMPORT_HEADING = 'On import'

/** The chip on the option of a record's sheet that its suggestion chose. */
const SUGGESTED_CHIP = 'Suggested'

/**
 * Said under "Use this existing record" in a record's sheet: "22 records
 * will reference it instead."; "Linked to it." when no record references
 * the record; {@link UNNEEDED_LINE} for a record that is not needed;
 * "Select an existing record." while there is none to use.
 */
const existingRecordConsequence = ({
  hasExisting,
  referrers,
  isUnneeded,
}: {
  /** Whether there is an existing record the option would use. */
  readonly hasExisting: boolean
  readonly referrers: number
  /** Whether the record is not needed: no record written references it, so nothing is written for it. */
  readonly isUnneeded: boolean
}): string =>
  Match.value({ hasExisting, isUnneeded, isReferenced: referrers > 0 }).pipe(
    Match.when({ hasExisting: false }, () => 'Select an existing record.'),
    Match.when({ isUnneeded: true }, () => `${UNNEEDED_LINE}.`),
    Match.when(
      { isReferenced: true },
      () => `${countOf(referrers, 'record')} will reference it instead.`
    ),
    Match.orElse(() => 'Linked to it.')
  )

/**
 * Said under "Save as a new record" in a record's sheet: "22 records will
 * reference the new record."; "Written as a new record." when no record
 * references it; {@link UNNEEDED_LINE} for a record that is not needed.
 */
const saveAsNewConsequence = ({
  referrers,
  isUnneeded,
}: {
  readonly referrers: number
  /** Whether the record is not needed: no record written references it, so nothing is written for it. */
  readonly isUnneeded: boolean
}): string =>
  isUnneeded
    ? `${UNNEEDED_LINE}.`
    : Option.getOrElse(saveAsNewOutcome(referrers), () => 'Written as a new record.')

/**
 * Said under "Don't add" in a record's sheet: "Not written." then, when a
 * record references it, what they keep ({@link dontAddOutcome}): "Not
 * written. 22 records keep a reference to “Tyra Banks” by identifier only."
 * Just "Not written." for a record that is not needed: none of the records
 * that reference it is written, so none keeps anything.
 */
const dontAddConsequence = ({
  referrers,
  stub,
  isUnneeded,
}: {
  readonly referrers: number
  readonly stub: ReferenceTarget.StubTarget
  /** Whether the record is not needed: no record written references it, so nothing is written for it. */
  readonly isUnneeded: boolean
}): string =>
  isUnneeded
    ? 'Not written.'
    : [
        'Not written.',
        ...Option.toArray(dontAddOutcome({ referrers, stub })).map((outcome) => `${outcome}.`),
      ].join(' ')

/** The existing record a record's sheet says its choice uses: "Tyra Banks · existing record". */
const existingRecordLabel = (title: string): string => `${title} · existing record`

/** The link of a record's sheet that opens the existing-record picker to use another existing record. */
const CHANGE_EXISTING_LABEL = 'Change'

/** The button of a record's sheet that opens the existing-record picker while the record has no existing record. */
const CHOOSE_AN_EXISTING_LABEL = 'Choose an existing record…'

/** The summary of a record's sheet's Details. */
const DETAILS_LABEL = 'Details'

/** What a record's sheet's Details say for a record that is not added: nothing is written under a reference. */
const NO_REFERENCE_LINE = 'Not written, so it has no reference'

/** The heading of a record's sheet over the fields its merge differs on. */
const CHANGED_FIELDS_HEADING = 'Changed fields'

/**
 * Over a record's changed fields in its sheet, how many the merge takes:
 * "Takes 1 of 2 fields from the import.", "Takes 1 field from the import."
 * when one differs, and "No fields taken from the import." when it takes
 * none.
 */
const changedFieldsHeadline = ({
  taken,
  differing,
}: {
  readonly taken: number
  readonly differing: number
}): string =>
  Match.value({ taken, differing }).pipe(
    Match.when({ taken: 0 }, () => 'No fields taken from the import.'),
    Match.when({ differing: 1 }, () => 'Takes 1 field from the import.'),
    Match.orElse(() => `Takes ${taken} of ${differing} fields from the import.`)
  )

/** The label of a changed field's checkbox in a record's sheet. */
const TAKE_LABEL = 'Take'

/** The name of a changed field's checkbox: "Take birthDate". */
const takeFieldLabel = (field: string): string => `${TAKE_LABEL} ${field}`

/** Over a changed field's value in the existing record. */
const EXISTING_VALUE_LABEL = 'Existing'

/** Over a changed field's value in the import. */
const IMPORTED_VALUE_LABEL = 'Imported'

/** Over the existing record's value of a field the reviewer's edit removes. */
const REMOVED_VALUE_LABEL = 'Removed'

/** The heading of a record's sheet over the records that reference a record not added. */
const REFERENCING_RECORDS_HEADING = 'Referencing records'

/**
 * In a Patient's sheet, while it is not added: "22 records will have a
 * subject with no linked Patient record."
 */
const noLinkedPatientWarning = (records: number): string =>
  `${countOf(records, 'record')} will have a subject with no linked Patient record.`

/**
 * What a record that references a record not added keeps of it:
 * "subject.display “Tyra Banks”, no reference value"; "subject: no display or
 * reference value" when its reference keeps no display.
 */
const referencingRecordLine = ({
  field,
  display,
}: {
  /** The top-level field holding the reference. */
  readonly field: string
  /** The display the reference keeps once resolved; `None` when it keeps none. */
  readonly display: Option.Option<string>
}): string =>
  Option.match(display, {
    onSome: (kept) => `${field}.display “${kept}”, no reference value`,
    onNone: () => `${field}: no display or reference value`,
  })

/** Under the first referencing records, how many more there are: "And 19 more." */
const andMoreLine = (more: number): string => `And ${more} more.`

/** The heading of a record's sheet over how many records reference it, by field. */
const REFERENCED_BY_HEADING = 'Referenced by'

/** A field that references a record, by the type of the record holding it: "MedicationRequest.subject". */
const referencedByField = ({
  resourceType,
  field,
}: {
  readonly resourceType: string
  /** The top-level field holding the reference. */
  readonly field: string
}): string => `${resourceType}.${field}`

/** The heading of a record's sheet over the references it makes. */
const REFERENCES_HEADING = 'References'

/** A reference a record makes, by its field and the type it names: "subject → Patient"; the field alone when it says no type. */
const referenceFieldLabel = ({
  field,
  referencedType,
}: {
  /** The top-level field holding the reference. */
  readonly field: string
  readonly referencedType: Option.Option<string>
}): string => [field, ...Option.toArray(referencedType)].join(' → ')

/** What a record's sheet says of a reference that keeps its display alone. */
const DISPLAY_ONLY_STATE = 'Display only'

/** The existing-record picker's dialog title. */
const EXISTING_RECORDS_TITLE = 'Existing records'

/** The existing-record picker's heading: "Choose an existing Patient record". */
const chooseExistingHeading = (resourceType: string): string =>
  `Choose an existing ${resourceType} record`

/** Under the picker's heading, the record it chooses for: "For Tyra Banks from a.har". */
const chooseExistingForLine = ({
  title,
  fileTitle,
}: Omit<RecordToSelect, 'resourceType'>): string => `For ${title} from ${fileTitle}`

/** The picker's search field's label. */
const SEARCH_LABEL = 'Search'

/**
 * The picker's search field's placeholder, what a search of the type
 * looks at: a Patient's name, birthDate or identifier, a Practitioner's name
 * or identifier.
 */
const SEARCH_PLACEHOLDERS: Readonly<Record<ExistingRecordQuery.QueriableResourceType, string>> = {
  Patient: 'Name, birthDate or identifier',
  Practitioner: 'Name or identifier',
}

/** The picker's group of the existing records the plan already knows of for the record. */
const SIMILAR_RECORDS_HEADING = 'Similar records'

/** The picker's group of the other server records of the type. */
const OTHER_EXISTING_RECORDS_HEADING = 'Other existing records'

/** A match grade as the picker's badge says it: "Certain", "Probable", "Possible". */
const GRADE_LABELS: Readonly<Record<MatchGrade.Type, string>> = {
  certain: 'Certain',
  probable: 'Probable',
  possible: 'Possible',
  'certainly-not': 'Certainly not',
}

/** Under the picker's records, what a grade is read off, by the record's type. */
const GRADED_ON_LINES: Readonly<Record<ExistingRecordQuery.QueriableResourceType, string>> = {
  Patient: 'Graded on name, birthDate and identifier.',
  Practitioner: 'Graded on name and identifier.',
}

/** Said when a search finds no record: "No records match “Tyra”.". */
const noRecordsMatch = (text: string): string => `No records match “${text.trim()}”.`

/** Said when the server holds no record of the type: "There are no existing Patient records.". */
const noExistingRecords = (resourceType: string): string =>
  `There are no existing ${resourceType} records.`

/** Said while the picker's records are read. */
const SEARCHING_EXISTING_MESSAGE = 'Searching the existing records…'

/** Said when the picker's records could not be read. */
const EXISTING_SEARCH_FAILED_MESSAGE = 'The existing records could not be searched.'

/**
 * Said in the picker of a selected server record that is another record's
 * of the import, which cannot be used: "This is the server's record of
 * Tyra Banks, which this import also brings. To merge into it, choose the
 * files again."
 */
const selectedIsAnotherRecords = (title: string): string =>
  `This is the server's record of ${title}, which this import also brings. To merge into it, choose the files again.`

/** Said at the end of the picker's list when its next page could not be read. */
const EXISTING_NEXT_PAGE_FAILED_MESSAGE = 'More records could not be read from the server.'

/** Said under a list that was cut off, every record of the type or a search's: the server found more than were read. */
const EXISTING_RECORDS_CUT_OFF_LINE = 'The server found more records than are listed here.'

/** Said in the picker when merging into the record selected would change no field. */
const NO_FIELDS_DIFFER = 'No fields differ'

/** The picker's button that leaves the entry's choice as it was. */
const CANCEL_LABEL = 'Cancel'

/** The picker's button that merges the record into the existing record selected. */
const USE_THIS_RECORD_LABEL = 'Use this record'

/** The picker's button while no existing record is selected, disabled. */
const CHOOSE_A_RECORD_LABEL = 'Choose a record'

/** The summary of a file's settings, which opens them. */
const SETTINGS_LABEL = 'Settings'

/** What a DICOM image's settings say: its equipment's time zone, "America/Toronto". */
const dicomSettingsLine = ({ timeZone }: DicomSettings): string => timeZone.id

/**
 * What a LifeLabs report's settings say: its printed clock's time zone and
 * the province of the health card it prints, "America/Toronto · Ontario
 * health card".
 */
const lifeLabsSettingsLine = ({ timeZone, healthCardProvince }: LifeLabsPdfSettings): string =>
  `${timeZone.id} · ${HealthCardProvince.names[healthCardProvince]} health card`

/**
 * The action in a file set's Settings that sets every file set of its
 * format to its settings: "Apply to all 3 groups of DICOM images", from how
 * many file sets of the format there are and the format's title in the
 * plural (`display.pluralTitle`). "Groups of files" is the page's word for file sets.
 */
const applySettingsToAllLabel = (fileSets: number, pluralTitle: string): string =>
  `Apply to all ${countOf(fileSets, 'group')} of ${pluralTitle}`

/** Said while the files are read again under changed settings: why Import waits. */
const READING_AGAIN_MESSAGE = 'Reading the files again under the new settings…'

/**
 * Said while a choice that lands many records' references elsewhere is
 * applied: "Updating the references of 10000 records…".
 */
const updatingReferencesMessage = (referrerCount: number): string =>
  `Updating the references of ${countOf(referrerCount, 'record')}…`

/** What every settings-not-applied message ends with: which plan is shown, and what Import writes. */
const PLAN_READ_BEFORE_SENTENCE =
  'The import plan shown was read under the settings before, and Import writes that plan.'

/**
 * Whose settings a settings-not-applied message is about: the one file
 * set's file names, "chest.dcm", or how many file sets, "2 groups of
 * files". "Groups of files" is the page's word for file sets.
 */
const settingsNotAppliedTo = (fileSetTitles: Arr.NonEmptyReadonlyArray<FileSetTitle>): string =>
  fileSetTitles.length === 1
    ? Arr.headNonEmpty(fileSetTitles).fileNames
    : `${fileSetTitles.length} groups of files`

/**
 * Said, above the write bar, when the settings of the file sets titled
 * `fileSetTitles` were not applied. It opens with why, naming whose
 * settings ({@link settingsNotAppliedTo}), then says which plan is shown
 * ({@link PLAN_READ_BEFORE_SENTENCE}).
 *
 * - The files could not be read again (`FilesNotRead`): "The files could
 *   not be read again under the new settings for chest.dcm."
 * - Reading them again outlasted its time limit (`ReadingTimedOut`): "The
 *   files took too long to read again on this device under the new
 *   settings for chest.dcm."
 * - They were read again, and the batch could not be planned against the
 *   server (`MatchingFailed`, `StoredRecordUnreadable`): "The files were
 *   read again under the new settings for chest.dcm, but their records
 *   could not be matched against the server."
 * - They were read again, and a search has more matches than this app can
 *   ask the server for (`MatchesOutOfReach`): "The files were read again
 *   under the new settings for chest.dcm, but the server found more records
 *   than this app can read from it, so their records could not be matched
 *   against it."
 * - They were read again, and the server did not answer the plan's
 *   searches in time (`MatchingTimedOut`): "The files were read again under
 *   the new settings for chest.dcm, but the server did not answer in time,
 *   so their records could not be matched against it."
 * - No read again failed under the requested settings: "The new settings
 *   for chest.dcm were not applied."
 */
const settingsNotAppliedMessage = (
  fileSetTitles: Arr.NonEmptyReadonlyArray<FileSetTitle>,
  readAgainFailure: Option.Option<PlanningFailure.Type>
): string => {
  const appliedTo = settingsNotAppliedTo(fileSetTitles)
  const notMatched = `The files were read again under the new settings for ${appliedTo}, but their records could not be matched against the server.`
  const why = Option.match(readAgainFailure, {
    onNone: () => `The new settings for ${appliedTo} were not applied.`,
    onSome: PlanningFailure.match({
      FilesNotRead: () =>
        `The files could not be read again under the new settings for ${appliedTo}.`,
      ReadingTimedOut: () =>
        `The files took too long to read again on this device under the new settings for ${appliedTo}.`,
      MatchingFailed: () => notMatched,
      MatchingTimedOut: () =>
        `The files were read again under the new settings for ${appliedTo}, but the server did not answer in time, so their records could not be matched against it.`,
      MatchesOutOfReach: () =>
        `The files were read again under the new settings for ${appliedTo}, but the server found more records than this app can read from it, so their records could not be matched against it.`,
      StoredRecordUnreadable: () => notMatched,
    }),
  })
  return `${why} ${PLAN_READ_BEFORE_SENTENCE}`
}

/** The action that reads again what could not be read: the files under the settings not applied, or the picker's next page. */
const TRY_AGAIN_LABEL = 'Try again'

/** The chip on a record the reviewer edited, on its row, its card and in its sheet. */
const EDITED_CHIP = 'Edited'

/**
 * The chip in place of {@link EDITED_CHIP} on an edited record with
 * records combined into it: its edit is the combined record's JSON, which
 * combining put together, whether or not the reviewer typed in it.
 */
const COMBINED_CHIP = 'Combined'

/** The chip on an edited record with `recordsCombinedIntoIt` records combined into it: {@link COMBINED_CHIP} when any is, else {@link EDITED_CHIP}. */
const editChipOf = (recordsCombinedIntoIt: number): string =>
  recordsCombinedIntoIt === 0 ? EDITED_CHIP : COMBINED_CHIP

/** The sheet's link into the editor of a record's JSON, while the record is not edited. */
const EDIT_JSON_LABEL = 'Edit JSON'

/** The sheet's link into the editor of a record's JSON, once the record is edited. */
const CHANGE_EDIT_LABEL = 'Change edit'

/** The sheet's link that takes a record's edit away, back to the record as decoded. */
const REMOVE_EDIT_LABEL = 'Remove edit'

/** The title of the confirm asked before an edit is taken away by Remove edit. */
const REMOVE_EDIT_QUESTION = 'Remove your edit?'

/** Said under {@link REMOVE_EDIT_QUESTION}: what removing the edit loses. */
const REMOVE_EDIT_LOSS_LINE = 'What you typed will be lost.'

/** Said at the top of an edited merge's changed fields, in place of the fields taken: the edit, not the ticks, decides. */
const EDIT_DECIDES_LINE = "Your edit decides this record's content."

/** What a confirm before a choice change says: its title, its line, and its action. */
interface ChoiceChangeConfirmWording {
  readonly title: string
  readonly line: string
  readonly confirmLabel: string
}

/** The action of the confirm before a choice change that removes edits. */
const CHANGE_AND_REMOVE_EDITS_LABEL = 'Change and remove edits'

/** The action of the confirm before a choice change that takes records out of combinations whose kept records are edited. */
const TAKE_OUT_LABEL = 'Change and take out'

/**
 * Where the identifiers of records taken out of a combination with `kept`,
 * and the references to them, go, by where the records go (`goTo`): with
 * them where they are written; not added with them, records that reference
 * them keeping what they keep of a record not added ({@link dontAddOutcome}'s
 * words); waiting on their own decision; or, for several going to different
 * places, where each one's choice sends it.
 */
const takenOutIdentifiersLine = (kept: string, isOne: boolean, goTo: WhereTakenOutGo): string => {
  const [its, it, Its] = isOne ? ['its', 'it', 'Its'] : ['their', 'them', 'Their']
  const noLonger = `${Its} identifiers no longer go with ${kept}`
  const lines: { readonly [Place in WhereTakenOutGo]: string } = {
    Written: `${noLonger}: they go with ${it} where ${isOne ? 'it is' : 'they are'} written, and records that reference ${it} reference ${it} there.`,
    NotAdded: `${noLonger}. ${isOne ? 'It is' : 'They are'} not added, so neither are ${its} identifiers, and records that reference ${it} keep a reference by identifier only, or no reference to ${it}.`,
    Undecided: `${noLonger}: they and the references to ${it} wait on ${isOne ? 'its own decision' : 'their own decisions'}.`,
    Several: `${noLonger}: each record's identifiers, and the references to it, go where its own choice sends it.`,
  }
  return lines[goTo]
}

/**
 * What a confirm says of records a choice change takes out of combinations
 * whose kept records are edited: while those keep their edits
 * (`isAddedKept`), what stays in them and where to take it out; then where
 * the identifiers of the records taken out, and the references to them, go
 * ({@link takenOutIdentifiersLine}). "What it added to Tyra Banks from a.har
 * stays in that record's JSON: to take that out, edit Tyra Banks from
 * a.har. Its identifiers no longer go with Tyra Banks from a.har: they go
 * with it where it is written, and records that reference it reference it
 * there."
 */
const takenOutLine = ({
  takenOut,
  keptRecords,
  isAddedKept,
  goTo,
}: TakenOutOfCombination): string => {
  const kept = recordList.format(keptRecords)
  const keptJson = keptRecords.length === 1 ? "that record's" : "those records'"
  const isOne = takenOut === 1
  return [
    ...(isAddedKept
      ? [
          `What ${isOne ? 'it' : 'they'} added to ${kept} stays in ${keptJson} JSON: to take that out, edit ${kept}.`,
        ]
      : []),
    takenOutIdentifiersLine(kept, isOne, goTo),
  ].join(' ')
}

/**
 * {@link takenOutLine} after what a change that removes edits says, saying
 * first that it also takes records out: "This change also takes a record
 * out of its combination with Tyra Banks from a.har. What it added …"
 */
const alsoTakenOutLine = (takenOut: TakenOutOfCombination): string => {
  const kept = recordList.format(takenOut.keptRecords)
  return `${
    takenOut.takenOut === 1
      ? `This change also takes a record out of its combination with ${kept}.`
      : `This change also takes ${takenOut.takenOut} records out of their combinations with ${kept}.`
  } ${takenOutLine(takenOut)}`
}

/** `line`, then what it says of records also taken out of combinations, when the change takes any ({@link alsoTakenOutLine}). */
const withTakenOut = (line: string, takenOut: Option.Option<TakenOutOfCombination>): string =>
  Option.match(takenOut, {
    onNone: () => line,
    onSome: (taken) => `${line} ${alsoTakenOutLine(taken)}`,
  })

/** Where {@link editsLostLine} says the reviewer typed: in it, in them, in so many of them, or nothing. */
const typedInText = ({
  isTypedInSaid,
  editsRemoved,
  combinedJsons,
}: {
  readonly isTypedInSaid: boolean
  readonly editsRemoved: number
  readonly combinedJsons: number
}): string => {
  if (!isTypedInSaid) return ''
  if (combinedJsons > 0) return ` in ${editsRemoved - combinedJsons} of them`
  return editsRemoved === 1 ? ' in it' : ' in them'
}

/**
 * What a confirm before a change that removes `editsRemoved` edits says is
 * lost, each edit once: what was typed in those that are not combined
 * records' JSON ("in it", "in them", or, with `isTypedInSaid` false, just
 * "What you typed"), and the `combinedJsons` that are, which the reviewer
 * may not have typed in; that the records stay combined only when every
 * one of those combinations keeps all its records
 * (`isEachCombinationKept`), else what is taken out says so.
 */
const editsLostLine = ({
  editsRemoved,
  combinedJsons,
  isEachCombinationKept,
  isTypedInSaid,
}: {
  readonly editsRemoved: number
  readonly combinedJsons: number
  readonly isEachCombinationKept: boolean
  readonly isTypedInSaid: boolean
}): string => {
  const typed = editsRemoved - combinedJsons
  const typedIn = typedInText({ isTypedInSaid, editsRemoved, combinedJsons })
  const stayCombined = isEachCombinationKept ? ', though the records stay combined' : ''
  if (combinedJsons === 0) return `What you typed${typedIn} will be lost.`
  const jsons =
    combinedJsons === 1 ? "combined record's JSON" : `${combinedJsons} combined records' JSON`
  return typed === 0
    ? `The ${jsons} will be lost${stayCombined}.`
    : `What you typed${typedIn} will be lost, and so will ${combinedJsons === 1 ? 'a' : 'the'} ${jsons}${stayCombined}.`
}

/**
 * What the confirm says before a choice change, by what it asks about
 * (`ChoiceChangeConfirmScope`).
 *
 * Before one that removes edits, naming the loss first, and in the plural:
 * an edit can change many fields. For one record's change, "Remove your
 * edits to this record?", "Your edits were made for this record's current
 * choice, so changing it removes them. What you typed will be lost." and
 * **Change and remove edits**. For one record with records combined into it,
 * whose edit is the combined record's JSON, which the reviewer may not have
 * typed in: "Remove the combined record's JSON?", "This record's JSON holds
 * what combining put together from the records combined into it, and any changes
 * made to it. It was made for this record's current choice, so changing it
 * removes it. The records stay combined." and **Change and remove JSON**. For
 * a change of several records, by how many lose their edits: "Remove your
 * edits to 2 records?" and "2 of these records have edits made for their
 * current choice, so changing it removes them. What you typed in them will
 * be lost."; for 1, "Remove your edits to 1 record?" and "1 of these
 * records has edits made for its current choice, so changing it removes
 * them. What you typed in it will be lost." For a change that removes
 * edits of later records into the same existing record, however many
 * records it changes, "Remove your edits to 2 records?" and "Your edits
 * were made for the current choices of their records and of the records
 * before them that update the same existing record, so this change removes
 * them. What you typed will be lost." When some of several edits are
 * combined records' JSON, the loss counts them apart ({@link editsLostLine}).
 * When the change also takes records out of combinations whose kept records
 * are edited, the line ends saying so ({@link alsoTakenOutLine}).
 *
 * Before one that only takes records out of combinations whose kept
 * records are edited, naming each kept record, since that is where to
 * edit: "Take this record out of the combination?", {@link takenOutLine}
 * and **Change and take out**; for several, "Take 2 records out of their
 * combinations?"
 *
 * Before one that takes back the answer of a same-person question and
 * removes edits with it: "Change your answer?", that the records are asked
 * about again and whose edits are lost, a combined record's JSON first ("The
 * combined record's JSON, kept as an edit to Tyra Banks from lab.pdf, will be
 * lost, with any change you made to it."), and **Change answer**.
 */
const choiceChangeConfirmWording: (scope: ChoiceChangeConfirmScope) => ChoiceChangeConfirmWording =
  Match.valueTags({
    Record: ({ takenOut }) => ({
      title: 'Remove your edits to this record?',
      line: withTakenOut(
        "Your edits were made for this record's current choice, so changing it removes them. What you typed will be lost.",
        takenOut
      ),
      confirmLabel: CHANGE_AND_REMOVE_EDITS_LABEL,
    }),
    KeptRecord: ({ takenOut }) => ({
      title: "Remove the combined record's JSON?",
      line: withTakenOut(
        "This record's JSON holds what combining put together from the records combined into it, and any changes made to it. It was made for this record's current choice, so changing it removes it. The records stay combined.",
        takenOut
      ),
      confirmLabel: 'Change and remove JSON',
    }),
    Records: ({ editsRemoved, combinedJsons, isEachCombinationKept, takenOut }) => {
      const lost = editsLostLine({
        editsRemoved,
        combinedJsons,
        isEachCombinationKept,
        isTypedInSaid: true,
      })
      return {
        title: `Remove your edits to ${countOf(editsRemoved, 'record')}?`,
        line: withTakenOut(
          editsRemoved === 1
            ? `1 of these records has edits made for its current choice, so changing it removes them. ${lost}`
            : `${editsRemoved} of these records have edits made for their current choice, so changing it removes them. ${lost}`,
          takenOut
        ),
        confirmLabel: CHANGE_AND_REMOVE_EDITS_LABEL,
      }
    },
    RecordsAndLaterRecords: ({ editsRemoved, combinedJsons, isEachCombinationKept, takenOut }) => ({
      title: `Remove your edits to ${countOf(editsRemoved, 'record')}?`,
      line: withTakenOut(
        `Your edits were made for the current choices of their records and of the records before them that update the same existing record, so this change removes them. ${editsLostLine(
          { editsRemoved, combinedJsons, isEachCombinationKept, isTypedInSaid: false }
        )}`,
        takenOut
      ),
      confirmLabel: CHANGE_AND_REMOVE_EDITS_LABEL,
    }),
    TakenOutOfCombination: (takenOut) =>
      takenOut.takenOut === 1
        ? {
            title: 'Take this record out of the combination?',
            line: takenOutLine(takenOut),
            confirmLabel: TAKE_OUT_LABEL,
          }
        : {
            title: `Take ${takenOut.takenOut} records out of their combinations?`,
            line: takenOutLine(takenOut),
            confirmLabel: TAKE_OUT_LABEL,
          },
    SamePersonAnswer: ({ combinedJsonsOf, editedRecords }) => ({
      title: 'Change your answer?',
      line: [
        'You are asked about these records again.',
        ...Arr.match(combinedJsonsOf, {
          onEmpty: () => [],
          onNonEmpty: (keptRecords) => [
            keptRecords.length === 1
              ? `The combined record's JSON, kept as an edit to ${keptRecords[0]}, will be lost, with any change you made to it.`
              : `The combined records' JSON, kept as edits to ${recordList.format(keptRecords)}, will be lost, with any change you made to them.`,
          ],
        }),
        ...Arr.match(editedRecords, {
          onEmpty: () => [],
          onNonEmpty: (edited) => [
            combinedJsonsOf.length === 0
              ? `Your edits to ${recordList.format(edited)} will be lost.`
              : `So will your edits to ${recordList.format(edited)}.`,
          ],
        }),
      ].join(' '),
      confirmLabel: 'Change answer',
    }),
  })

/** The title of the editor's dialog. */
const EDIT_TITLE = 'Edit JSON'

/**
 * Said under the record's title in the editor of a record that merges into
 * an existing record: what keeping an edit does, and what an edit cannot
 * change.
 */
const MERGE_EDIT_CONSEQUENCE =
  "Written as is over the existing record. Its resourceType, id and identifiers can't be changed."

/**
 * Said under the record's title in the editor of a record saved as new:
 * what keeping an edit does, and what an edit cannot change.
 */
const NEW_RECORD_EDIT_CONSEQUENCE =
  "Saved as is, in place of the record read from the file. Its resourceType and identifiers can't be changed."

/**
 * Said under the record's title in the editor of a record not added, or
 * with no choice yet: the edit is used only once the record is saved as
 * new, since a merge removes it, and what an edit cannot change.
 */
const NOT_ADDED_EDIT_CONSEQUENCE =
  "Used in place of the record read from the file if you save it. Its resourceType and identifiers can't be changed."

/**
 * What keeping an edit does to the record, said under its title in its
 * editor, by its effective choice (`RecordReviewed.effectiveChoiceOf`). A
 * record combined into another imported record has no editor, so its choice
 * is not one of these.
 */
const editConsequenceOf = (choice: Option.Option<RecordChoice.Terminal>): string =>
  Option.match(choice, {
    onNone: () => NOT_ADDED_EDIT_CONSEQUENCE,
    onSome: Match.valueTags({
      MergeIntoExistingRecord: () => MERGE_EDIT_CONSEQUENCE,
      SaveAsNewRecord: () => NEW_RECORD_EDIT_CONSEQUENCE,
      DontAdd: () => NOT_ADDED_EDIT_CONSEQUENCE,
    }),
  })

/**
 * Said in a combined record's sheet in place of the links into its JSON
 * editor, true wherever the kept record goes: why it has no editor, and
 * where to edit instead.
 */
const EDIT_KEPT_RECORD_LINE =
  'This record has nothing of its own to edit while it is combined: only its identifiers go with the record it is combined into, wherever that goes. To change what is written, edit'

/** The action on a group of people's records, and on Needs a decision, that opens the combine dialog for the records of `resourceType`: "Combine Patient records…". */
const combineRecordsLabel = (resourceType: string): string => `Combine ${resourceType} records…`

/** The last option of a Patient's or Practitioner's select, which opens the combine dialog with its record ticked: "Combine with another Patient…". Which of the two is kept is the dialog's to say. */
const combineWithAnotherLabel = (resourceType: string): string =>
  `Combine with another ${resourceType}…`

/** The title of the combine dialog. */
const COMBINE_RECORDS_TITLE = 'Combine imported records'

/** The combine dialog's first step's heading, which names its checkboxes: "Tick the Patient records that are the same". */
const tickRecordsHeading = (resourceType: string): string =>
  `Tick the ${resourceType} records that are the same`

/**
 * Under the combine dialog's first heading: what combining does, true wherever
 * the combined record goes, into a new record, into an existing record or
 * nowhere. The kept record is the first ticked in the list's order, which
 * the list marks ({@link KEPT_RECORD_TAG}).
 */
const COMBINE_EXPLANATION =
  'The records you tick become one record, which goes where the first ticked record in this list goes now. Next you check its JSON. All their identifiers go with it, and records that reference any of them will reference it instead.'

/** The tag on the first ticked record of the combine dialog's list once two or more are ticked: the others are combined into it. */
const KEPT_RECORD_TAG = 'Kept'

/** Two ticked records of the combine dialog that say they are different entities, as a sentence names them, and what says so. */
interface DifferentEntitiesText {
  readonly record: string
  readonly other: string
  readonly evidence: EvidenceOfDifferentEntities.Type
}

/**
 * What `evidence` says of `record` and `others`: "Tyra Banks from a.har and
 * Tyra Banks from b.har have different birth dates."; of several, "Tyra
 * Banks from a.har has a different birth date from Tyra Banks from b.har
 * and Tyra Banks from c.har."
 */
const differentEntitiesSentence = (
  record: string,
  evidence: EvidenceOfDifferentEntities.Type,
  others: Arr.NonEmptyReadonlyArray<string>
): string => {
  const [other, ...more] = others
  const isOne = more.length === 0
  return EvidenceOfDifferentEntities.$match(evidence, {
    BirthDatesAtOdds: () =>
      isOne
        ? `${record} and ${other} have different birth dates.`
        : `${record} has a different birth date from ${recordList.format(others)}.`,
    NamesAtOdds: () =>
      isOne
        ? `${record} and ${other} have different names.`
        : `${record} has a different name from ${recordList.format(others)}.`,
    PatientsAtOdds: () =>
      isOne
        ? `${record} and ${other} are records of different patients.`
        : `${record} is a record of a different patient from ${recordList.format(others)}.`,
  })
}

/**
 * Said in the combine dialog, over the first step's actions and over the
 * second step's JSON, when pairs of ticked records say they are different
 * entities: what says so, and that the combination is the reviewer's to
 * make. It warns; the records can still be combined. Each pair is named
 * once: the pairs with the same first record and the same evidence share a
 * sentence ({@link differentEntitiesSentence}), in the order they come.
 * "Tyra Banks from a.har and Tyra Banks from b.har have different birth
 * dates. Combine them only if they are the same person."; of more than two
 * records, "…Combine them only if they are all the same person."
 */
const differentEntitiesWarning = (
  pairs: Arr.NonEmptyReadonlyArray<DifferentEntitiesText>
): string =>
  [
    ...Object.values(
      Arr.groupBy(pairs, ({ record, evidence }) => JSON.stringify([record, evidence._tag]))
    ).map((sameRecordAndEvidence) => {
      const { record, evidence } = Arr.headNonEmpty(sameRecordAndEvidence)
      return differentEntitiesSentence(
        record,
        evidence,
        Arr.map(sameRecordAndEvidence, ({ other }) => other)
      )
    }),
    new Set(pairs.flatMap(({ record, other }) => [record, other])).size === 2
      ? 'Combine them only if they are the same person.'
      : 'Combine them only if they are all the same person.',
  ].join(' ')

/** Where an imported record goes as its choice stands, on its line of the combine dialog's list. */
const whereRecordGoesNowText: (whereItGoes: WhereKeptRecordGoes) => string =
  WhereKeptRecordGoes.$match({
    SavedAsNew: () => 'Saved as new',
    IntoServerRecord: ({ serverRecordTitle }) =>
      `Goes into the existing record ${serverRecordTitle}`,
    NotAdded: () => 'Not added',
    NotDecided: () => 'Needs a decision',
  })

/** Said under a record of the combine dialog's list that cannot be ticked: it has an identifier match on the server that may be its own; and how the others join it there instead. */
const CANNOT_BE_COMBINED_LINE =
  "Can't be combined: an existing record has its identifier and may be the same record. To put another record with it, choose that existing record for both."

/**
 * Said over the combine dialog's first step's actions when the reviewer has
 * gone back from a combined record's JSON they typed in: what they typed is
 * kept while the ticks stay, and goes when one changes.
 */
const TICK_CHANGE_REPLACES_TYPED_LINE =
  "You changed the combined record's JSON. Changing which records are ticked makes the combined record again and replaces what you typed."

/** The combine dialog's first step's action while fewer than two records are ticked, disabled. */
const TICK_TWO_OR_MORE_LABEL = 'Tick two or more records'

/** The combine dialog's first step's action once two or more records are ticked: on to the combined record's JSON. */
const CHECK_COMBINED_RECORD_LABEL = 'Check the combined record'

/** The combine dialog's second step's heading. */
const COMBINED_RECORD_HEADING = 'Check the combined record'

/** The heading over the ticked records the combined record was made from, each read only, in the combine dialog. */
const MADE_FROM_HEADING = 'Made from'

/** What the combine dialog's second step says of the combined record: the kept record as a sentence names it ({@link recordFromFileText}), and where it goes. */
interface CombinedRecordJson {
  readonly keptRecord: string
  readonly whereItGoes: WhereKeptRecordGoes
}

/**
 * Over the combine dialog's second step's actions, when it was not opened
 * as a same-person question's answer: where the combined record goes, in
 * the words a combined record's sentence uses ({@link combinedIntoText}).
 */
const whereCombinedRecordGoesLine = ({ keptRecord, whereItGoes }: CombinedRecordJson): string =>
  WhereKeptRecordGoes.$match(whereItGoes, {
    SavedAsNew: () => 'The records are saved as one new record.',
    IntoServerRecord: ({ serverRecordTitle }) =>
      `The records go into the existing record ${serverRecordTitle}.`,
    NotAdded: () => 'The records are not added.',
    NotDecided: () => `Nothing is decided for ${keptRecord} yet, so none of the records is added.`,
  })

/**
 * Over the combine dialog's second step's actions, when the combined record
 * sets a value aside: which record's value stands where they disagree. A
 * record that goes into an existing record keeps what it writes there
 * first. The exception for names is said only when a name was covered by
 * another (`isAnyNameCovered`).
 */
const disagreementLine = ({
  keptRecord,
  whereItGoes,
  isAnyNameCovered,
}: CombinedRecordJson & { readonly isAnyNameCovered: boolean }): string => {
  const exception = isAnyNameCovered ? `, ${COVERED_NAMES_EXCEPTION}` : ''
  return WhereKeptRecordGoes.$match(whereItGoes, {
    IntoServerRecord: ({ serverRecordTitle }) =>
      `Where two records disagree, what ${keptRecord} writes into the existing record ${serverRecordTitle} stands, then the record listed first${exception}.`,
    SavedAsNew: () => `Where two records disagree, the one listed first stands${exception}.`,
    NotAdded: () => `Where two records disagree, the one listed first stands${exception}.`,
    NotDecided: () => `Where two records disagree, the one listed first stands${exception}.`,
  })
}

/** What {@link disagreementLine} says of names, whichever record they come from. */
const COVERED_NAMES_EXCEPTION =
  'except that a fuller name stands for the shorter names it covers, and a name in mixed case for the same name in capitals'

/**
 * Over the combine dialog's JSON, under {@link SHOW_JSON_LABEL}: what the
 * JSON is to where the combined record goes, the identifiers the write
 * adds that it shows, and what an edit of it cannot change.
 */
const combinedRecordJsonLine = ({ keptRecord, whereItGoes }: CombinedRecordJson): string =>
  WhereKeptRecordGoes.$match(whereItGoes, {
    SavedAsNew: () =>
      "This JSON is the new record, and shows the identifiers of all the records. Its resourceType and identifiers can't be changed here.",
    IntoServerRecord: ({ serverRecordTitle }) =>
      `This JSON is written into the existing record ${serverRecordTitle}, and shows the identifiers of all the records. Its resourceType, id and identifiers can't be changed here.`,
    NotAdded: () =>
      `This JSON is used only if you save ${keptRecord} as a new record. Its resourceType and identifiers can't be changed here.`,
    NotDecided: () =>
      `This JSON is used only if you save ${keptRecord} as a new record. Its resourceType and identifiers can't be changed here.`,
  })

/**
 * Under {@link combinedRecordJsonLine}: what the JSON starts from, naming
 * the kept record: its own content, or, when it goes into an existing
 * record, that record with the fields the kept record gives it, which no
 * record under Made from shows. Which value stands where they disagree is
 * {@link disagreementLine}'s to say.
 */
const madeFromLine = ({ keptRecord, whereItGoes }: CombinedRecordJson): string =>
  `${WhereKeptRecordGoes.$match(whereItGoes, {
    IntoServerRecord: ({ serverRecordTitle }) =>
      `It starts from what ${keptRecord}, the kept record, writes into the existing record ${serverRecordTitle}, and adds each field and list item the records under ${MADE_FROM_HEADING} have that it lacks.`,
    SavedAsNew: () => madeFromKeptRecordLine(keptRecord),
    NotAdded: () => madeFromKeptRecordLine(keptRecord),
    NotDecided: () => madeFromKeptRecordLine(keptRecord),
  })} Everything else can be changed here.`

/** {@link madeFromLine} for a kept record that goes into no existing record: the JSON starts from its own content. */
const madeFromKeptRecordLine = (keptRecord: string): string =>
  `It starts from ${keptRecord}, the kept record, and adds each field and list item the others have that it lacks.`

/**
 * Said over the combine dialog's second step's actions when the records make
 * no record together, in place of {@link madeFromLine}: the JSON is what
 * the kept record writes, nothing taken from the others but their
 * identifiers, and where to read what they hold.
 */
const notCombinedLine = ({ keptRecord, whereItGoes }: CombinedRecordJson): string =>
  `What the other records hold could not be added to this JSON automatically, so apart from their identifiers it is ${WhereKeptRecordGoes.$match(
    whereItGoes,
    {
      IntoServerRecord: ({ serverRecordTitle }) =>
        `what ${keptRecord} writes into the existing record ${serverRecordTitle}, nothing added`,
      SavedAsNew: () => `${keptRecord}'s alone`,
      NotAdded: () => `${keptRecord}'s alone`,
      NotDecided: () => `${keptRecord}'s alone`,
    }
  )}. Copy what you need from the records under ${MADE_FROM_HEADING}.`

/** The disclosure of the combine dialog's second step that holds the combined record's JSON, to edit, and the records it was made from. */
const SHOW_JSON_LABEL = 'Show the JSON'

/** Over the combine dialog's actions in place of the combined record's summary, while its JSON does not read as a record. */
const JSON_UNREADABLE_LINE = "The JSON can't be read: fix it to see the summary."

/** The labels of the person fields the combined record's summary shows, by field. */
const SUMMARY_FIELD_LABELS = {
  name: 'Name',
  birthDate: 'Birth date',
  gender: 'Gender',
} as const

/** The label of the combined record's summary's line of how many identifiers it carries. */
const SUMMARY_IDENTIFIERS_LABEL = 'Identifiers'

/** The label of the combined record's summary's line of its other fields. */
const SUMMARY_OTHER_FIELDS_LABEL = 'Other fields'

/** The other fields a combined record's summary names, in a sentence: "telecom and maritalStatus". */
const otherFieldsText = (fields: readonly string[]): string => recordList.format(fields)

/** Before the files a value of the combined record's summary comes from. */
const FROM_FILES_PREFIX = 'from '

/** Said of a value of the combined record's summary that no ticked record states: the reviewer typed it. */
const YOUR_EDIT_SOURCE = 'your edit'

/** The heading over the values the combined record's JSON sets aside where the records disagree, in the combine dialog's second step. */
const NOT_USED_HEADING = 'Not used'

/** A value the combined record's JSON sets aside, as shown, and the record that states it, as a sentence names it ({@link recordFromFileText}). */
interface SetAsideValueText {
  readonly value: string
  readonly record: string
}

/**
 * Values set aside in a sentence: "male from Tyra Banks from b.har and other
 * from Tyra Banks from c.har". A name that is the one its record is named by
 * is said once, as the record: "Tyra Banks from b.har", not "Tyra Banks from
 * Tyra Banks from b.har".
 */
const setAsideValuesText = (
  field: string,
  setAside: Arr.NonEmptyReadonlyArray<SetAsideValueText>
): string =>
  recordList.format(
    setAside.map(({ value, record }) =>
      field === 'name' && record.startsWith(`${value} from `) ? record : `${value} from ${record}`
    )
  )

/**
 * One line of the values the combined record's JSON sets aside: those of
 * one field set aside for one reason under one value that stands
 * (`standing`, as shown), from each record that states them.
 *
 * - Another value stands, or another extension of the same url: "gender:
 *   female is used; male from Tyra Banks from b.har is not."
 * - Another variant of the element stands: "deceasedBoolean: true is used;
 *   deceasedDateTime 2020-01-01 from Tyra Banks from b.har is not."
 * - A name another covers: "name: Dr. Tyra Banks is used, and covers T Banks
 *   from Tyra Banks from b.har.", or, of the name its record is named by,
 *   "… covers Tyra Banks from b.har."
 * - A value that means something in its own record only: "contained: … from
 *   Tyra Banks from b.har is not carried over: it only means something
 *   inside its own record."
 *
 * Several values set aside are listed, "… and other from Tyra Banks from
 * c.har are not."
 */
const valuesSetAsideLine = ({
  field,
  reason,
  standing,
  setAside,
}: {
  readonly field: string
  /** Why they are set aside: any reason but an identifier's that lacks a system or a value, which {@link identifiersNotAddedLine} says. */
  readonly reason: Exclude<SetAsideReason, { readonly _tag: 'IdentifierWithoutSystemOrValue' }>
  readonly standing: string
  readonly setAside: Arr.NonEmptyReadonlyArray<SetAsideValueText>
}): string => {
  const isOne = setAside.length === 1
  const values = setAsideValuesText(field, setAside)
  const notUsed = `${values} ${isOne ? 'is' : 'are'} not.`
  return Match.valueTags(reason, {
    AnotherValueStands: () => `${field}: ${standing} is used; ${notUsed}`,
    ExtensionOfSameUrlStands: () => `${field}: ${standing} is used; ${notUsed}`,
    AnotherVariantStands: ({ standingVariant }) =>
      `${standingVariant}: ${standing} is used; ${field} ${notUsed}`,
    CoveredByAnotherEntry: () => `${field}: ${standing} is used, and covers ${values}.`,
    MeaningfulInItsOwnRecordOnly: () =>
      isOne
        ? `${field}: ${values} is not carried over: it only means something inside its own record.`
        : `${field}: ${values} are not carried over: they only mean something inside their own records.`,
  })
}

/** What an identifier set aside lacks, for which the combination neither shows nor writes it. */
type IdentifierLack = 'system' | 'value' | 'system or value'

/**
 * The line of the values set aside for identifiers of other records that
 * lack a system, a value or both, which the combination neither shows nor
 * writes: "identifier: 12345 from Tyra Banks from b.har is not added: it
 * has no system."; of several, "… are not added: they have no system."
 */
const identifiersNotAddedLine = ({
  lacking,
  setAside,
}: {
  readonly lacking: IdentifierLack
  readonly setAside: Arr.NonEmptyReadonlyArray<SetAsideValueText>
}): string =>
  setAside.length === 1
    ? `identifier: ${setAsideValuesText('identifier', setAside)} is not added: it has no ${lacking}.`
    : `identifier: ${setAsideValuesText('identifier', setAside)} are not added: they have no ${lacking}.`

/** The disclosure under a line of values set aside that shows each value whole, as JSON. */
const SHOW_VALUES_LABEL = 'Show values'

/** Over the value that stands, as JSON, in a line's disclosure. */
const USED_VALUE_LABEL = 'Used'

/**
 * A record that states a value set aside by what it writes, which its file
 * alone does not show, when records were combined into it before: "Tyra
 * Banks from u.har and the records combined into it".
 */
const recordAndRecordsCombinedIntoItText = (record: string): string =>
  `${record} and the records combined into it`

/**
 * The kept record, stating a value set aside by what it writes into the
 * existing record it goes into: "Tyra Banks from a.har as it goes into the
 * existing record T. Banks".
 */
const recordGoingIntoExistingRecordText = (record: string, serverRecordTitle: string): string =>
  `${record} as it goes into the existing record ${serverRecordTitle}`

/** Over a value set aside, as JSON, in a line's disclosure: "From Tyra Banks from b.har". */
const fromRecordLabel = (record: string): string => `From ${record}`

/**
 * {@link fromRecordLabel} for one of several values of a line one record
 * states, named by `value` as the line shows it: "From Tyra Banks from
 * l.har: TYRA BANKS".
 */
const fromRecordValueLabel = (record: string, value: string): string =>
  `${fromRecordLabel(record)}: ${value}`

/** The disclosure that shows the rest of a long list of values set aside: "Show all 7". */
const showAllLabel = (lines: number): string => `Show all ${lines}`

/**
 * Closes what the combine dialog's second step says removes the JSON later.
 * The page asks first when that removes an edit
 * (`ReviewMachine.editsRemovedBy`), and the combination keeps the JSON as
 * an edit only when it is other than what the kept record writes without
 * one, the other records' identifiers apart (`editOfTerminalFrom`): when the
 * reviewer changed it, or the other records add more than their
 * identifiers. JSON left as it was seeded, of records that add nothing more,
 * is no edit, and goes without a question.
 */
const ASKED_FIRST_IF_CHANGED_LINE = 'You are asked first if you changed it.'

/**
 * Said under the combine dialog's second step's heading: the JSON is an edit
 * to the kept record, which stays when a record is taken back out of the
 * combination, and which choices for the kept record remove it later
 * (`PlanEntry.keepsEdit`): any but the existing record it goes into, or,
 * for one that goes into none, an existing record.
 */
const editRemovedByLaterChoiceLine = ({ keptRecord, whereItGoes }: CombinedRecordJson): string =>
  `This JSON is kept as an edit to ${keptRecord}. Taking a record back out of the combination leaves what it brought in this JSON. ${WhereKeptRecordGoes.$match(
    whereItGoes,
    {
      IntoServerRecord: ({ serverRecordTitle }) =>
        `Any choice for ${keptRecord} other than the existing record ${serverRecordTitle} removes the edit`,
      SavedAsNew: () => `Choosing an existing record for ${keptRecord} later removes the edit`,
      NotAdded: () => `Choosing an existing record for ${keptRecord} later removes the edit`,
      NotDecided: () => `Choosing an existing record for ${keptRecord} later removes the edit`,
    }
  )}. ${ASKED_FIRST_IF_CHANGED_LINE}`

/**
 * Over the combine dialog's second step's actions when a same-person
 * question's card opened it: changing the answer there takes the combined
 * record away.
 */
const ANSWER_CHANGE_REMOVES_LINE = `Changing your answer later removes the combined record. ${ASKED_FIRST_IF_CHANGED_LINE}`

/** The name of the combine dialog's editable text field. */
const COMBINED_RECORD_JSON_LABEL = 'Combined record JSON'

/**
 * Said in the combine dialog, above its actions, when some of the ticked
 * records are edited: "This JSON replaces your edits to 2 of these
 * records."
 */
const combinationReplacesEditsLine = (editedRecords: number): string =>
  `This JSON replaces your edits to ${editedRecords} of these records.`

/** The combine dialog's second step's action that goes back to the list, the ticks as they were. */
const BACK_LABEL = 'Back'

/**
 * Said in the combine dialog, above its actions, when combining removes edits
 * to other records, whose edits start from what the record not kept
 * brought to an existing record: "Combining removes your edits to 2 other
 * records that update the same existing record."
 */
const combinationRemovesOtherEditsLine = (otherRecords: number): string =>
  `Combining removes your edits to ${countOf(otherRecords, 'other record')} that ${otherRecords === 1 ? 'updates' : 'update'} the same existing record.`

/** The combine dialog's action that combines the records. */
const COMBINE_RECORDS_LABEL = 'Combine records'

/**
 * The title of the confirm asked before the editor or the combine dialog
 * closes over JSON the reviewer changed: by Cancel, Escape, its × or a
 * click outside it.
 */
const LOSE_TYPED_JSON_QUESTION = 'Close and lose what you typed?'

/** Said under {@link LOSE_TYPED_JSON_QUESTION} in the combine dialog: closing combines nothing. */
const LOSE_TYPED_COMBINED_JSON_LINE =
  "Nothing is combined, and what you typed in the combined record's JSON will be lost."

/** Said under {@link LOSE_TYPED_JSON_QUESTION} in the editor: closing leaves the record as it was. */
const LOSE_TYPED_RECORD_JSON_LINE = 'The record stays as it was, and what you typed will be lost.'

/** The action of the confirm asked before closing over JSON the reviewer changed. */
const CLOSE_AND_LOSE_LABEL = 'Close and lose changes'

/** The name of the editor's text field. */
const RECORD_JSON_LABEL = 'Record JSON'

/** The editor's action that keeps the edit. */
const KEEP_EDIT_LABEL = 'Keep edit'

/** The editor's action that goes back to the text, from the warning that a shortened value was edited. */
const GO_BACK_LABEL = 'Go back'

/** The editor's action that keeps the edit though a shortened value was edited. */
const KEEP_ANYWAY_LABEL = 'Keep anyway'

/**
 * What stands in the editor's text for a string value too long to show:
 * "[10,000 bytes]", or "[10,000 bytes #2]" for the second value of that
 * length (`nthOfLength`), so each stands for one value. Left as it is, the
 * value is kept whole.
 */
const shortenedValuePlaceholder = (length: number, nthOfLength: number): string =>
  `[${length.toLocaleString('en-US')} bytes${nthOfLength === 1 ? '' : ` #${nthOfLength}`}]`

/**
 * Said of an edit that changes `field`, which an edit cannot: "The id can't
 * be changed from pat-1. The edit has pat-2." Of an id given to a record
 * that has none: "This record has no id until it's written. Take the id out
 * of the edit."
 */
const fieldCannotBeChangedMessage = (
  field: 'resourceType' | 'id',
  from: string | null,
  to: string | null
): string =>
  from === null
    ? `This record has no ${field} until it's written. Take the ${field} out of the edit.`
    : `The ${field} can't be changed from ${from}. The edit has ${to ?? 'none'}.`

/**
 * Said of an edit that changes the record's identifiers, which the import
 * keeps to itself: it matches records by them.
 */
const IDENTIFIERS_CHANGED_MESSAGE = "The identifiers can't be changed. Put them back as they were."

/**
 * Said of an edit that is not JSON, with the line it stops being JSON at
 * when that is known: "The edit is not valid JSON near line 3: look for a
 * missing comma, quote or bracket." The parser's own words are under
 * {@link SHOW_DETAILS_LABEL}.
 */
const editNotJsonMessage = (line: Option.Option<number>): string =>
  `The edit is not valid JSON${Option.match(line, {
    onNone: () => '',
    onSome: (at) => ` near line ${at}`,
  })}: look for a missing comma, quote or bracket.`

/**
 * Said of an edit that is JSON but not a record FHIR allows: the field it
 * goes wrong at, by its path, "The edit is not a valid record: check
 * gender.", or, when it goes wrong at the top (`path` empty), "The edit is
 * not a valid record." What the decoder expected there is under
 * {@link SHOW_DETAILS_LABEL}.
 */
const editNotValidMessage = (path: string): string =>
  path === '' ? 'The edit is not a valid record.' : `The edit is not a valid record: check ${path}.`

/** The disclosure under why an edit was refused that shows what the parser or decoder said, in its own words. */
const SHOW_DETAILS_LABEL = 'Show details'

/**
 * Said of an edit that changes the text standing in for values too long to
 * show, by the path of each: "You edited 1 shortened value (name.0.family).
 * What you typed replaces the whole original value, not just what was
 * shown."
 */
const shortenedValuesEditedMessage = (paths: readonly string[]): string =>
  `You edited ${countOf(paths.length, 'shortened value')} (${paths.join(', ')}). What you typed replaces the whole original value, not just what was shown.`

/**
 * Said, above the write bar, of the reviewer's edits a read again did not
 * carry over: "2 edits were not kept: the files were read again under the new
 * settings."
 */
const editsNotCarriedOverLine = (edits: number): string =>
  `${countOf(edits, 'edit')} ${edits === 1 ? 'was' : 'were'} not kept: the files were read again under the new settings.`

/**
 * Said, above the write bar, of the reviewer's choices a read again could
 * not carry over (`carryChoicesOver`): a record's key changed, for example,
 * or the server now holds a record the reviewer chose to save as new.
 * "2 choices were not kept when the files were read again under the new
 * settings."
 */
const choicesNotCarriedOverLine = (choices: number): string =>
  `${countOf(choices, 'choice')} ${choices === 1 ? 'was' : 'were'} not kept when the files were read again under the new settings.`

/** The line under the complete heading: "47 new, 2 updated, 65 linked." */
const completeLine = (counts: PlanTotals.Counts): string => `${writtenCounts(counts)}.`

/**
 * What was said when the transaction was refused: each distinct issue
 * message, in the order the outcomes give them, or an outcome's status when
 * it carries no message.
 */
const refusalMessagesOf = (outcomes: readonly EntryOutcome.Type[]): readonly string[] =>
  Arr.dedupe(
    outcomes.flatMap(({ issues, status }) => {
      const messages = issues.map(({ text }) => text).filter((text) => text !== '')
      return messages.length === 0 ? [status] : messages
    })
  )

export {
  ADDS_IDENTIFIER_LEAD,
  ALL_SAME_AS_EXISTING_SENTENCE,
  andMoreLine,
  ANSWER_CHANGE_REMOVES_LINE,
  applySettingsToAllLabel,
  BACK_LABEL,
  CANCEL_IMPORT_LABEL,
  CANCEL_LABEL,
  CANNOT_BE_COMBINED_LINE,
  CHANGE_EDIT_LABEL,
  CHANGE_EXISTING_LABEL,
  CHANGED_CHIP,
  CHANGED_FIELDS_HEADING,
  changedFieldsHeadline,
  CHECK_COMBINED_RECORD_LABEL,
  choiceChangeConfirmWording,
  choicesNotCarriedOverLine,
  CHOOSE_A_RECORD_LABEL,
  CHOOSE_AN_EXISTING_LABEL,
  CHOOSE_ANOTHER_EXISTING_LABEL,
  chooseExistingForLine,
  chooseExistingHeading,
  CLOSE_AND_LOSE_LABEL,
  combinationRemovesOtherEditsLine,
  combinationReplacesEditsLine,
  COMBINE_EXPLANATION,
  COMBINE_INTO_IMPORTED_LABEL,
  COMBINE_RECORDS_LABEL,
  COMBINE_RECORDS_TITLE,
  COMBINED_CHIP,
  COMBINED_INTO_THIS_HEADING,
  COMBINED_RECORD_HEADING,
  COMBINED_RECORD_JSON_LABEL,
  combinedIntoItText,
  combinedIntoText,
  combinedRecordJsonLine,
  combineIntoImportedOptionLabel,
  combineRecordsLabel,
  combineWithAnotherLabel,
  COMPLETE_HEADING,
  completeLine,
  COPIED_DECODE_DIAGNOSTICS_LABEL,
  COPY_DECODE_DIAGNOSTICS_LABEL,
  COPY_DECODE_DIAGNOSTICS_REFUSED,
  countOf,
  createAllLabel,
  DECIDED_AUTOMATICALLY_HEADING,
  DECIDED_AUTOMATICALLY_KICKER,
  decidedAutomaticallyLine,
  decisionMetaLine,
  DecisionReason,
  decisionsToMakeLabel,
  DECODE_DIAGNOSTICS_COPIED_ANNOUNCEMENT,
  DECODE_DIAGNOSTICS_PURPOSE,
  DECODE_DIAGNOSTICS_TITLE,
  DETAILS_LABEL,
  dicomSettingsLine,
  DIFFERENCES_HEADING,
  differentEntitiesWarning,
  disagreementLine,
  DISPLAY_ONLY_STATE,
  DONT_ADD_ANY_LABEL,
  DONT_ADD_LABEL,
  dontAddConsequence,
  dontAddOutcome,
  EDIT_DECIDES_LINE,
  EDIT_JSON_LABEL,
  EDIT_KEPT_RECORD_LINE,
  EDIT_TITLE,
  editChipOf,
  editConsequenceOf,
  EDITED_CHIP,
  editNotJsonMessage,
  editNotValidMessage,
  editRemovedByLaterChoiceLine,
  editsNotCarriedOverLine,
  EXISTING_NEXT_PAGE_FAILED_MESSAGE,
  EXISTING_RECORDS_CUT_OFF_LINE,
  EXISTING_RECORDS_TITLE,
  EXISTING_SEARCH_FAILED_MESSAGE,
  EXISTING_VALUE_LABEL,
  existingKicker,
  existingRecordConsequence,
  existingRecordLabel,
  existingRecordOutcome,
  fieldCannotBeChangedMessage,
  fileSetLine,
  FROM_FILES_PREFIX,
  fromRecordLabel,
  fromRecordValueLabel,
  GAINS_WORD,
  GO_BACK_LABEL,
  GRADE_LABELS,
  GRADED_ON_LINES,
  HIDE_LABEL,
  IDENTIFIERS_CHANGED_MESSAGE,
  identifiersNotAddedLine,
  IDENTITY_MATCH_ADDS_TAG,
  identityMatchTag,
  IMPORT_MORE_FILES_LABEL,
  IMPORT_PLAN_KICKER,
  IMPORT_PLAN_LABEL,
  IMPORT_THESE_RECORDS_HEADING,
  IMPORT_THESE_RECORDS_LINE,
  IMPORTED_KICKER,
  IMPORTED_VALUE_LABEL,
  IMPORTING_LABEL,
  IMPORTING_PLAN_KICKER,
  isCountedOnSummaryCard,
  JSON_UNREADABLE_LINE,
  KEEP_ANYWAY_LABEL,
  KEEP_EDIT_LABEL,
  KEPT_RECORD_TAG,
  KICKER_SEPARATOR,
  LABEL_WORDING,
  lifeLabsSettingsLine,
  LOSE_TYPED_COMBINED_JSON_LINE,
  LOSE_TYPED_JSON_QUESTION,
  LOSE_TYPED_RECORD_JSON_LINE,
  MADE_FROM_HEADING,
  madeFromLine,
  mayBeOnePersonLine,
  NEEDS_A_DECISION_HEADING,
  NEEDS_A_DECISION_LINE,
  NEW_RECORD_EDIT_CONSEQUENCE,
  NO_FIELDS_DIFFER,
  NO_IDENTIFIER,
  NO_MATCH_TAG,
  NO_RECORDS_READ_SENTENCE,
  NO_REFERENCE_LINE,
  noExistingRecords,
  noLinkedPatientWarning,
  NONE_NEW_OR_UPDATED_SENTENCE,
  noRecordsMatch,
  NOT_RECOGNISED_LINE,
  NOT_RECORDED,
  NOT_USED_HEADING,
  notCombinedLine,
  ON_IMPORT_HEADING,
  onImportLabel,
  openLine,
  OTHER_EXISTING_RECORDS_HEADING,
  otherFieldsText,
  patientDetail,
  PEOPLE_HEADING,
  PEOPLE_LINE,
  personReasonLine,
  READ_SERVER_AGAIN_LABEL,
  READING_AGAIN_MESSAGE,
  RECORD_JSON_LABEL,
  recordAndRecordsCombinedIntoItText,
  recordCountLine,
  recordFromFileText,
  recordGoingIntoExistingRecordText,
  recordGroupHeading,
  recordGroupLine,
  recordList,
  recordReasonLine,
  REFERENCED_BY_HEADING,
  referencedByField,
  referenceFieldLabel,
  referencePart,
  REFERENCES_HEADING,
  referencesDetail,
  REFERENCING_RECORDS_HEADING,
  referencingRecordLine,
  refusalMessagesOf,
  REFUSED_MESSAGE,
  REMOVE_EDIT_LABEL,
  REMOVE_EDIT_LOSS_LINE,
  REMOVE_EDIT_QUESTION,
  REMOVED_VALUE_LABEL,
  RESET_LABEL,
  RESET_TO_SUGGESTED_LABEL,
  routineNotesLine,
  sameAsExistingLine,
  SAVE_AS_NEW_LABEL,
  saveAsNewConsequence,
  saveAsNewOutcome,
  SEARCH_LABEL,
  SEARCH_PLACEHOLDERS,
  SEARCHING_EXISTING_MESSAGE,
  SELECT_PLACEHOLDER,
  selectedIsAnotherRecords,
  selectRecordLead,
  selectRecordTitle,
  setEveryLabel,
  SETTINGS_LABEL,
  settingsNotAppliedMessage,
  shortenedValuePlaceholder,
  shortenedValuesEditedMessage,
  SHOW_DETAILS_LABEL,
  SHOW_JSON_LABEL,
  SHOW_LABEL,
  SHOW_VALUES_LABEL,
  showAllLabel,
  showMoreLabel,
  SIMILAR_RECORDS_HEADING,
  skippedAsSameFileLine,
  SUGGESTED_CHIP,
  SUMMARY_FIELD_LABELS,
  SUMMARY_IDENTIFIERS_LABEL,
  SUMMARY_LABEL,
  SUMMARY_OTHER_FIELDS_LABEL,
  summaryHeadingOf,
  summaryTitle,
  TAKE_LABEL,
  TAKE_OUT_OF_COMBINATION_LINE,
  takeFieldLabel,
  TICK_CHANGE_REPLACES_TYPED_LINE,
  TICK_TWO_OR_MORE_LABEL,
  tickRecordsHeading,
  TRY_AGAIN_LABEL,
  UNREADABLE_LINE,
  updatedOnText,
  updateWithImportLabel,
  updatingReferencesMessage,
  USE_EXISTING_LABEL,
  USE_EXISTING_LINK_LABEL,
  USE_THIS_RECORD_LABEL,
  USED_VALUE_LABEL,
  useRecordLabel,
  valuesSetAsideLine,
  whereCombinedRecordGoesLine,
  whereItGoesText,
  WhereKeptRecordGoes,
  whereRecordGoesNowText,
  WOULD_REPLACE_STORED_RECORDS_MESSAGE,
  WRITE_BUTTON_LABEL,
  writeFailureMessage,
  YOUR_EDIT_SOURCE,
}
export type { ChoiceChangeConfirmWording, IdentifierLack }
