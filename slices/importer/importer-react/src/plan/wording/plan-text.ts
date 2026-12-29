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
import { ExistingRecord, RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import { PlanningFailure } from '@wildflowerhealthio/importer-core/planning'
import {
  type PlanResolution,
  PlanTotals,
  type ReferenceTarget,
} from '@wildflowerhealthio/importer-core/review'
import { WriteFailure } from '@wildflowerhealthio/importer-core/writing'
import { sentenceJoin } from '@wildflowerhealthio/kitchen-sink'
import type { LifeLabsPdfSettings } from '@wildflowerhealthio/lifelabs-pdf-importer-core'
import { Array as Arr, Data, Match, Option, String as Str, Struct } from 'effect'

import type { ChoiceChangeConfirmScope } from '../choice-change-confirm-scope.ts'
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

/** `count` beside `noun`, singular for one, else `nouns` (`noun` + "s" by default). */
const countOf = (count: number, noun: string, nouns = `${noun}s`): string =>
  `${count} ${count === 1 ? noun : nouns}`

/** The summary card's title: "47 records from 3 files". */
const summaryTitle = (records: number, files: number): string =>
  `${countOf(records, 'record')} from ${countOf(files, 'file')}`

/** Under the Needs a decision count: how many records still have no choice. */
const openLine = (open: number): string => `${open} open`

/** How many records of `counts` carry `label`, and its count word ({@link LABEL_WORDING}): "12 new". */
const labelPartOf = (counts: PlanTotals.Counts, label: PlanResolution.Label): string =>
  `${counts.byLabel[label]} ${LABEL_WORDING[label].countWord}`

/**
 * What `counts` says of each label: "12 new", "2 updated", "55 linked", then
 * what is not added, not needed and open, each part only when it counts a
 * record.
 */
const labelPartsOf = (counts: PlanTotals.Counts): readonly string[] =>
  Struct.keys(LABEL_WORDING)
    .filter((label) => counts.byLabel[label] > 0)
    .map((label) => labelPartOf(counts, label))

/** How many records `counts` counts: "69 records". The write bar's first line, over the plan's counts. */
const recordCountLine = (counts: PlanTotals.Counts): string =>
  countOf(PlanTotals.recordsOf(counts), 'record')

/**
 * A file set's status line: "69 records · 12 new · 2 updated · 55 linked",
 * then what is not added, not needed and open, each part only when it counts
 * a record.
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
 * The write bar's action beside a waiting Import while a record has no
 * choice, which scrolls to the first such record: "2 records need a
 * decision".
 */
const needsADecisionLabel = (undecided: number): string =>
  `${countOf(undecided, 'record')} ${undecided === 1 ? 'needs' : 'need'} a decision`

/** The line under the Needs a decision heading: why these records are asked about. */
const NEEDS_A_DECISION_LINE =
  'These records were matched on their contents rather than an identifier, had an identifier that matched more than one existing record, one for another patient, one for a patient who is not a certain match or a Patient with another birth date, or named no Patient record.'

/** Why a clinical record that names no patient needs a decision, on its card and in its sheet. */
const NAMES_NO_PATIENT = 'names no Patient record'

/**
 * Why a record needs a decision, as its card's meta line says it: it has
 * several identity matches (`IdentityMatches`), there is evidence its one
 * identity match is another entity's (`IdentityMatchOfDifferentEntity`,
 * holding that evidence), its one identity match is a record of a patient
 * who is not certainly its own (`IdentityMatchOfPatientNotCertain`), it is a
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
}>

const DecisionReason = Data.taggedEnum<DecisionReason>()

/**
 * Why a record merged into the record titled `title` has nothing decided
 * for it now, within a card's meta line: "was merged into Tyra Banks, which
 * is no longer saved as new".
 */
const wasMergedIntoText = (title: string): string =>
  `was merged into ${title}, which is no longer saved as new`

/** {@link wasMergedIntoText} as a row's reason tag, with its capital. */
const wasMergedIntoTag = (title: string): string => Str.capitalize(wasMergedIntoText(title))

/**
 * What a card says of a record's one identity match there is evidence is
 * another entity's: "identifier match, but another patient" for a record of
 * another patient, "identifier match, but another birth date" for a Patient
 * born on another day.
 */
const identityMatchOfDifferentEntityText: (evidence: EvidenceOfDifferentEntities.Type) => string =
  EvidenceOfDifferentEntities.$match({
    OfDifferentPatients: () => 'identifier match, but another patient',
    BornOnDifferentDays: () => 'identifier match, but another birth date',
  })

/** What a card says of a record's one identity match whose patient is not certainly the record's own. */
const IDENTITY_MATCH_OF_PATIENT_NOT_CERTAIN =
  'identifier match, but its patient is not a certain match'

/**
 * A Needs a decision card's meta line: "Not selected · 2 name matches ·
 * referenced by 22 records · same name, birthDate". "Not selected" only
 * while nothing is decided, followed by {@link wasMergedIntoText} when that
 * is why; "N identifier matches" for a record with several
 * identity matches, "identifier match, but another patient" or "identifier
 * match, but another birth date" for one there is evidence is another
 * entity's, "identifier match, but its patient is not a certain match" for
 * one whose patient is not certainly the record's own, "names no Patient
 * record" for one that names no patient,
 * "N name matches" and the fields they agree on, when any, for a record
 * matched by name only; "N name matches" too after an identity match's
 * part, when existing records also match the record by name only; the
 * referrers only when a record references it.
 */
const decisionMetaLine = ({
  isOpen,
  mergedInto,
  reason,
  referrers,
}: {
  /** Whether nothing is chosen for the record. */
  readonly isOpen: boolean
  /** The title of the record it was merged into, once that one is no longer saved as new. */
  readonly mergedInto: Option.Option<string>
  readonly reason: DecisionReason
  readonly referrers: number
}): string =>
  [
    isOpen ? 'Not selected' : null,
    ...Option.toArray(Option.map(mergedInto, wasMergedIntoText)),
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

/** The radio label of the option of another record of the import, which this import saves as new. */
const MERGE_INTO_IMPORTED_LABEL = 'Merge into this imported record'

/** A record of the import as a sentence names it: "Tyra Ashford from lifelabs.pdf". */
const recordFromFileText = ({ title, fileTitle }: Omit<RecordToSelect, 'resourceType'>): string =>
  `${title} from ${fileTitle}`

/**
 * On the option of a record that a record this one was to merge into went
 * into instead: "Tyra Ashford from lifelabs.pdf was merged into this".
 */
const mergedIntoThisLine = (record: Omit<RecordToSelect, 'resourceType'>): string =>
  `${recordFromFileText(record)} was merged into this`

/**
 * On the option of a record of the import the reviewer edited, in place of
 * the fields a merge into it would take: "Your edit decides what is written
 * for Tyra Ashford. This record adds only its identifiers."
 */
const editDecidesMergeLine = (title: string): string =>
  `Your edit decides what is written for ${title}. This record adds only its identifiers.`

/**
 * The heading over the records merged into a record of the import, on its
 * card and in its sheet: "Merged into this record"; once the record is no
 * longer saved as new, "1 record that was merged into this one needs a
 * decision".
 */
const mergingRecordsHeading = ({
  isInForce,
  records,
}: {
  /** Whether the merges are in force: the record is saved as new. */
  readonly isInForce: boolean
  readonly records: number
}): string => {
  if (isInForce) return 'Merged into this record'
  return records === 1
    ? '1 record that was merged into this one needs a decision'
    : `${records} records that were merged into this one need a decision`
}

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

/** The label of the checkbox that takes the import's fields into an existing record, before {@link takenCountText}. */
const UPDATE_WITH_IMPORT_LABEL = 'Update with import details'

/**
 * The label of the checkbox that takes the record's fields into another
 * record of the import, before the file they are from and
 * {@link takenCountText}: "Update with details from b.har · 1 of 2". Both
 * records' details are the import's, so it says whose.
 */
const UPDATE_WITH_DETAILS_FROM_LEAD = 'Update with details from'

/**
 * At the end of either label, how many of the fields that differ are taken:
 * " · 1 of 2", when more than one field differs, else nothing.
 *
 * @remarks
 * With one differing field the checkbox's own state says all a count
 * would ("1 of 1" or "0 of 1"), so, as in the design's prototype, the count
 * is shown only when there is more than one.
 */
const takenCountText = ({
  taken,
  differing,
}: {
  readonly taken: number
  readonly differing: number
}): string => (differing > 1 ? ` · ${taken} of ${differing}` : '')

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
 * chosen: a record merged into another of the import that is no longer saved
 * as new.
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
  MergedIntoNewRecord: {
    countWord: 'merged',
    isCountedOnSummaryCard: false,
    referencedState: 'Merged',
  },
  LinkToExisting: { countWord: 'linked', isCountedOnSummaryCard: true, referencedState: 'Linked' },
  DontAdd: { countWord: 'not added', isCountedOnSummaryCard: false, referencedState: 'Not added' },
  Unneeded: {
    countWord: 'not needed',
    isCountedOnSummaryCard: false,
    referencedState: 'Not needed',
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

/** A row's option that merges into another record of the import: "Merge into Tyra Banks". */
const mergeIntoImportedOptionLabel = (title: string): string => `Merge into ${title}`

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
 * A row's last line: its tag, then, for a record that is not needed,
 * {@link UNNEEDED_LINE}.
 */
const recordReasonLine = ({
  tag,
  isUnneeded,
}: {
  readonly tag: string
  readonly isUnneeded: boolean
}): string => [tag, isUnneeded ? UNNEEDED_LINE : null].filter((part) => part !== null).join(' · ')

/**
 * A person's row's last line: "a.har · New · no match · referenced by 22
 * records", the referrers only when a record references it. For a person
 * that is not needed, {@link UNNEEDED_LINE} in place of the referrers: none
 * of them is written naming it, so a count of them beside it would say it
 * is referenced where nothing written does.
 */
const personReasonLine = ({
  fileTitle,
  tag,
  referrers,
  isUnneeded,
}: {
  /** The title of the file set it is listed under. */
  readonly fileTitle: string
  readonly tag: string
  readonly referrers: number
  readonly isUnneeded: boolean
}): string =>
  [fileTitle, tag, isUnneeded ? UNNEEDED_LINE : referredText(referrers)]
    .filter((part) => part !== null)
    .join(' · ')

/** A Patient's detail: "1990-01-02 · female", "No birthDate" when it states none. */
const patientDetail = ({
  birthDate,
  gender,
}: {
  readonly birthDate: Option.Option<string>
  readonly gender: Option.Option<string>
}): string =>
  [Option.getOrElse(birthDate, () => 'No birthDate'), ...Option.toArray(gender)].join(' · ')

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

/** The radio label of a record's sheet's option to use another record, while none is chosen to use. */
const USE_ANOTHER_RECORD_LABEL = 'Use another record'

/** A row's link that opens the existing-record picker, for a person with no record to merge into. */
const USE_ANOTHER_RECORD_LINK_LABEL = 'Use another record…'

/**
 * The link that opens the existing-record picker, for a person with an
 * existing record: a row's, and a card's under its options.
 */
const CHOOSE_ANOTHER_RECORD_LABEL = 'Choose another record…'

/** The heading over a record's choice in its sheet, which names the choice's radio group. */
const ON_IMPORT_HEADING = 'On import'

/** The chip on the option of a record's sheet that its suggestion chose. */
const SUGGESTED_CHIP = 'Suggested'

/**
 * Said under "Use this existing record" in a record's sheet: "22 records
 * will reference it instead."; "Linked to it." when no record references
 * the record; {@link UNNEEDED_LINE} for a record that is not needed; and
 * "Select a record." under {@link USE_ANOTHER_RECORD_LABEL}, while there is
 * none to use.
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
    Match.when({ hasExisting: false }, () => 'Select a record.'),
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

/**
 * Said under "Merge into this imported record" in a record's sheet: "22
 * records will reference it instead."; "Merged into it." when no record
 * references the record; {@link UNNEEDED_LINE} for a record that is not
 * needed.
 */
const mergeIntoImportedConsequence = ({
  referrers,
  isUnneeded,
}: {
  readonly referrers: number
  /** Whether the record is not needed: no record written references it, so nothing is written for it. */
  readonly isUnneeded: boolean
}): string => {
  if (isUnneeded) return `${UNNEEDED_LINE}.`
  return referrers > 0
    ? `${countOf(referrers, 'record')} will reference it instead.`
    : 'Merged into it.'
}

/** The record of the import a record's sheet says its choice merges into: "Tyra Banks · imported from a.pdf and b.har". */
const importedRecordLabel = (title: string, fileTitles: readonly string[]): string =>
  `${title} · ${importedFromText(fileTitles)}`

/** Which files a record of the import comes from, its own and those merged into it: "imported from a.pdf and b.har". */
const importedFromText = (fileTitles: readonly string[]): string =>
  `imported from ${sentenceJoin(fileTitles)}`

/** The existing record a record's sheet says its choice uses: "Tyra Banks · existing record". */
const existingRecordLabel = (title: string): string => `${title} · existing record`

/** The link of a record's sheet that opens the existing-record picker to use another existing record. */
const CHANGE_EXISTING_LABEL = 'Change'

/** The button of a record's sheet that opens the existing-record picker while the record has no existing record. */
const CHOOSE_A_RECORD_LINK_LABEL = 'Choose a record…'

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
 * none. "from b.har", the record's file, for a merge into another record of
 * the import.
 */
const changedFieldsHeadline = ({
  taken,
  differing,
  isIntoImported,
  fileTitle,
}: {
  readonly taken: number
  readonly differing: number
  /** Whether the record merged into is one this import saves as new. */
  readonly isIntoImported: boolean
  /** The title of the file the record merged is from. */
  readonly fileTitle: string
}): string => {
  const source = isIntoImported ? fileTitle : 'the import'
  return Match.value({ taken, differing }).pipe(
    Match.when({ taken: 0 }, () => `No fields taken from ${source}.`),
    Match.when({ differing: 1 }, () => `Takes 1 field from ${source}.`),
    Match.orElse(() => `Takes ${taken} of ${differing} fields from ${source}.`)
  )
}

/** The label of a changed field's checkbox in a record's sheet. */
const TAKE_LABEL = 'Take'

/** The name of a changed field's checkbox: "Take birthDate". */
const takeFieldLabel = (field: string): string => `${TAKE_LABEL} ${field}`

/** Over a changed field's value in the existing record. */
const EXISTING_VALUE_LABEL = 'Existing'

/** Over a changed field's value in the import. */
const IMPORTED_VALUE_LABEL = 'Imported'

/** Over a changed field's value in the record of the import a record merges into. */
const MERGED_INTO_VALUE_LABEL = 'Merged into'

/** Over a changed field's value in a record that merges into another of the import. */
const THIS_RECORD_VALUE_LABEL = 'This record'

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
const OTHER_RECORDS_TITLE = 'Other records'

/** The existing-record picker's heading: "Choose a Patient record". */
const chooseRecordHeading = (resourceType: string): string => `Choose a ${resourceType} record`

/** Under the picker's heading, the record it chooses for: "For Tyra Banks from a.har". */
const chooseRecordForLine = ({ title, fileTitle }: Omit<RecordToSelect, 'resourceType'>): string =>
  `For ${title} from ${fileTitle}`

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

/** The picker's group of the other records of the import that are saved as new. */
const OTHER_IMPORTED_RECORDS_HEADING = 'Other imported records'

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

/** Said when the server holds no record of the type: "There are no other Patient records.". */
const noOtherRecords = (resourceType: string): string =>
  `There are no other ${resourceType} records.`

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

/** The chip on a record the reviewer edited, on its row and in its sheet. */
const EDITED_CHIP = 'Edited'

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

/**
 * What the confirm says before a choice change removes edits, naming the
 * loss first, and in the plural: an edit can change many fields. For one
 * record's change, "Remove your edits to this record?", "Your edits were made
 * for this record's current choice, so changing it removes them. What
 * you typed will be lost." and **Change and remove edits**. For a change
 * of several records, by how many lose their edits: "Remove your edits to 2
 * records?" and "2 of these records have edits made for their current
 * choice, so changing it removes them. What you typed in them will be
 * lost."; for 1, "Remove your edits to 1 record?" and "1 of these records has
 * edits made for its current choice, so changing it removes them. What
 * you typed in it will be lost." For a change that removes edits of later
 * records into the same record, or of records merged into one it changes,
 * however many records it changes,
 * "Remove your edits to 2 records?" and "Your edits were made for the
 * current choices of their records and of the records merged with them, so
 * this change removes them. What you
 * typed will be lost."
 */
const choiceChangeConfirmWording = (
  scope: ChoiceChangeConfirmScope,
  editsRemoved: number
): ChoiceChangeConfirmWording =>
  Match.value(scope).pipe(
    Match.when('Record', () => ({
      title: 'Remove your edits to this record?',
      line: "Your edits were made for this record's current choice, so changing it removes them. What you typed will be lost.",
      confirmLabel: 'Change and remove edits',
    })),
    Match.when('Records', () => ({
      title: `Remove your edits to ${countOf(editsRemoved, 'record')}?`,
      line:
        editsRemoved === 1
          ? '1 of these records has edits made for its current choice, so changing it removes them. What you typed in it will be lost.'
          : `${editsRemoved} of these records have edits made for their current choice, so changing it removes them. What you typed in them will be lost.`,
      confirmLabel: 'Change and remove edits',
    })),
    Match.when('RecordsAndLaterRecords', () => ({
      title: `Remove your edits to ${countOf(editsRemoved, 'record')}?`,
      line: 'Your edits were made for the current choices of their records and of the records merged with them, so this change removes them. What you typed will be lost.',
      confirmLabel: 'Change and remove edits',
    })),
    Match.exhaustive
  )

/**
 * What the confirm says before keeping an edit of one record removes the
 * edits of `editsRemoved` records merged with it: "Remove your edits to 1
 * other record?", over what keeping this one does to them.
 */
const editRemovesEditsConfirmWording = (editsRemoved: number): ChoiceChangeConfirmWording => ({
  title: `Remove your edits to ${countOf(editsRemoved, 'other record')}?`,
  line: 'They were made from this record as it was, so keeping this edit removes them. What you typed in them will be lost.',
  confirmLabel: 'Keep edit and remove the others',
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

/** {@link MERGE_EDIT_CONSEQUENCE}, of a record that merges into another record of the import. */
const MERGE_INTO_INCOMING_EDIT_CONSEQUENCE =
  "Written as is over the imported record it is merged into. Its resourceType, id and identifiers can't be changed."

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

/** What keeping an edit does to the record, said under its title in its editor, by its choice in force (`ImportPlan.choiceInForceOf`). */
const editConsequenceOf = (choice: Option.Option<RecordChoice.Type>): string =>
  Option.match(choice, {
    onNone: () => NOT_ADDED_EDIT_CONSEQUENCE,
    onSome: RecordChoice.match({
      MergeIntoExistingRecord: () => MERGE_EDIT_CONSEQUENCE,
      MergeIntoIncomingRecord: () => MERGE_INTO_INCOMING_EDIT_CONSEQUENCE,
      SaveAsNewRecord: () => NEW_RECORD_EDIT_CONSEQUENCE,
      DontAdd: () => NOT_ADDED_EDIT_CONSEQUENCE,
    }),
  })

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
 * Said of an edit that is JSON but not a record FHIR allows: the field it
 * goes wrong at, by its path, and what was expected there. "The edit is not
 * a valid record. gender: Expected "male" | "female", actual "x"". `path` is
 * empty when it goes wrong at the top.
 */
const editNotValidMessage = (path: string, expectation: string): string =>
  `The edit is not a valid record. ${path === '' ? '' : `${path}: `}${expectation}`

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
 * keep: "2 edits were not kept: the files were read again under the new
 * settings."
 */
const editsNotKeptLine = (edits: number): string =>
  `${countOf(edits, 'edit')} ${edits === 1 ? 'was' : 'were'} not kept: the files were read again under the new settings.`

/**
 * Said, above the write bar, of the reviewer's choices a read again could
 * not keep: a record's key changed, a record saved as new or merged into
 * another of the import now matches one on the server, another record's id
 * now collides with the server record chosen, or a record saved as new
 * names no patient without its edit. "2 choices were not kept when the
 * files were read again under the new settings."
 */
const choicesNotKeptLine = (choices: number): string =>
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
  editDecidesMergeLine,
  importedFromText,
  importedRecordLabel,
  MERGE_INTO_IMPORTED_LABEL,
  mergeIntoImportedConsequence,
  mergeIntoImportedOptionLabel,
  MERGED_INTO_VALUE_LABEL,
  mergedIntoThisLine,
  mergingRecordsHeading,
  OTHER_IMPORTED_RECORDS_HEADING,
  recordFromFileText,
  THIS_RECORD_VALUE_LABEL,
  ADDS_IDENTIFIER_LEAD,
  COPIED_DECODE_DIAGNOSTICS_LABEL,
  COPY_DECODE_DIAGNOSTICS_LABEL,
  COPY_DECODE_DIAGNOSTICS_REFUSED,
  DECODE_DIAGNOSTICS_COPIED_ANNOUNCEMENT,
  DECODE_DIAGNOSTICS_PURPOSE,
  DECODE_DIAGNOSTICS_TITLE,
  applySettingsToAllLabel,
  CANCEL_IMPORT_LABEL,
  CANCEL_LABEL,
  CHANGE_EXISTING_LABEL,
  CHANGED_CHIP,
  CHOOSE_A_RECORD_LABEL,
  CHOOSE_A_RECORD_LINK_LABEL,
  CHOOSE_ANOTHER_RECORD_LABEL,
  chooseRecordForLine,
  chooseRecordHeading,
  choicesNotKeptLine,
  EDITED_CHIP,
  EDIT_JSON_LABEL,
  CHANGE_EDIT_LABEL,
  REMOVE_EDIT_LABEL,
  REMOVE_EDIT_QUESTION,
  REMOVE_EDIT_LOSS_LINE,
  choiceChangeConfirmWording,
  editRemovesEditsConfirmWording,
  EDIT_DECIDES_LINE,
  EDIT_TITLE,
  NEW_RECORD_EDIT_CONSEQUENCE,
  RECORD_JSON_LABEL,
  KEEP_EDIT_LABEL,
  GO_BACK_LABEL,
  KEEP_ANYWAY_LABEL,
  shortenedValuePlaceholder,
  fieldCannotBeChangedMessage,
  IDENTIFIERS_CHANGED_MESSAGE,
  editNotValidMessage,
  shortenedValuesEditedMessage,
  editConsequenceOf,
  editsNotKeptLine,
  COMPLETE_HEADING,
  completeLine,
  createAllLabel,
  DECIDED_AUTOMATICALLY_HEADING,
  DECIDED_AUTOMATICALLY_KICKER,
  decidedAutomaticallyLine,
  DecisionReason,
  decisionMetaLine,
  DETAILS_LABEL,
  DIFFERENCES_HEADING,
  DONT_ADD_ANY_LABEL,
  DONT_ADD_LABEL,
  dicomSettingsLine,
  dontAddConsequence,
  dontAddOutcome,
  EXISTING_NEXT_PAGE_FAILED_MESSAGE,
  OTHER_RECORDS_TITLE,
  EXISTING_SEARCH_FAILED_MESSAGE,
  selectedIsAnotherRecords,
  existingKicker,
  existingRecordConsequence,
  existingRecordLabel,
  EXISTING_RECORDS_CUT_OFF_LINE,
  fileSetLine,
  GAINS_WORD,
  GRADED_ON_LINES,
  GRADE_LABELS,
  HIDE_LABEL,
  IDENTITY_MATCH_ADDS_TAG,
  identityMatchTag,
  IMPORT_MORE_FILES_LABEL,
  IMPORT_PLAN_KICKER,
  IMPORT_PLAN_LABEL,
  IMPORT_THESE_RECORDS_HEADING,
  IMPORT_THESE_RECORDS_LINE,
  IMPORTING_LABEL,
  IMPORTING_PLAN_KICKER,
  IMPORTED_KICKER,
  KICKER_SEPARATOR,
  isCountedOnSummaryCard,
  LABEL_WORDING,
  lifeLabsSettingsLine,
  NEEDS_A_DECISION_HEADING,
  NEEDS_A_DECISION_LINE,
  NO_FIELDS_DIFFER,
  NO_IDENTIFIER,
  NO_MATCH_TAG,
  NO_RECORDS_READ_SENTENCE,
  NONE_NEW_OR_UPDATED_SENTENCE,
  NO_REFERENCE_LINE,
  noOtherRecords,
  noRecordsMatch,
  NOT_RECOGNISED_LINE,
  NOT_RECORDED,
  ALL_SAME_AS_EXISTING_SENTENCE,
  ON_IMPORT_HEADING,
  onImportLabel,
  openLine,
  OTHER_EXISTING_RECORDS_HEADING,
  patientDetail,
  PEOPLE_HEADING,
  PEOPLE_LINE,
  personReasonLine,
  recordGroupHeading,
  recordCountLine,
  recordGroupLine,
  recordReasonLine,
  referencePart,
  referencesDetail,
  REFUSED_MESSAGE,
  READING_AGAIN_MESSAGE,
  READ_SERVER_AGAIN_LABEL,
  updatingReferencesMessage,
  wasMergedIntoTag,
  refusalMessagesOf,
  RESET_LABEL,
  RESET_TO_SUGGESTED_LABEL,
  routineNotesLine,
  sameAsExistingLine,
  SAVE_AS_NEW_LABEL,
  saveAsNewConsequence,
  saveAsNewOutcome,
  SEARCH_LABEL,
  SEARCHING_EXISTING_MESSAGE,
  SEARCH_PLACEHOLDERS,
  SELECT_PLACEHOLDER,
  selectRecordLead,
  selectRecordTitle,
  setEveryLabel,
  SETTINGS_LABEL,
  settingsNotAppliedMessage,
  SHOW_LABEL,
  showMoreLabel,
  SIMILAR_RECORDS_HEADING,
  SUGGESTED_CHIP,
  SUMMARY_LABEL,
  skippedAsSameFileLine,
  summaryHeadingOf,
  summaryTitle,
  TRY_AGAIN_LABEL,
  needsADecisionLabel,
  UNREADABLE_LINE,
  updatedOnText,
  takenCountText,
  UPDATE_WITH_DETAILS_FROM_LEAD,
  UPDATE_WITH_IMPORT_LABEL,
  USE_EXISTING_LABEL,
  USE_ANOTHER_RECORD_LABEL,
  USE_ANOTHER_RECORD_LINK_LABEL,
  WOULD_REPLACE_STORED_RECORDS_MESSAGE,
  USE_THIS_RECORD_LABEL,
  useRecordLabel,
  existingRecordOutcome,
  writeFailureMessage,
  WRITE_BUTTON_LABEL,
  CHANGED_FIELDS_HEADING,
  changedFieldsHeadline,
  TAKE_LABEL,
  takeFieldLabel,
  EXISTING_VALUE_LABEL,
  IMPORTED_VALUE_LABEL,
  REMOVED_VALUE_LABEL,
  REFERENCING_RECORDS_HEADING,
  noLinkedPatientWarning,
  referencingRecordLine,
  andMoreLine,
  REFERENCED_BY_HEADING,
  referencedByField,
  REFERENCES_HEADING,
  referenceFieldLabel,
  DISPLAY_ONLY_STATE,
}
export type { ChoiceChangeConfirmWording }
