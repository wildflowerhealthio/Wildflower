// oxlint-disable import/max-dependencies -- the picker searches the server over the plan's values and the review's possible merges, each importer-core sub-path its own module
import { type MatchGrade, MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResource,
  literalReferenceOf,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  type BatchAsRead,
  ExistingRecord,
  type ImportPlan,
  PlanEntry,
  RecordReviewed,
  RecordKeyed,
} from '@wildflowerhealthio/importer-core/domain'
import {
  existingToMergeInto,
  mergeTakingNoField,
  newRecordsToMergeInto,
  type PossibleMerge,
  otherRecordCollidingWith,
  possibleMergeIntoPicked,
  possibleMergeIntoPickedIncoming,
  type RecordToMergeInto,
} from '@wildflowerhealthio/importer-core/review'
import { cn, useElementEntersViewListener } from '@wildflowerhealthio/react-kitchen-sink'
import {
  Dialog,
  Notice,
  type StatusTone,
  StatusBadge,
  TextField,
  widestLabel,
} from '@wildflowerhealthio/react-tundraish'
import { Array as Arr, type DateTime, Match, Option } from 'effect'
import { type JSX, useCallback, useId, useLayoutEffect, useMemo, useState } from 'react'

import type { ChoiceChangeOutcome } from '../../use-import-machine.ts'
import { DifferenceList } from '../differences-tray.tsx'
import * as MergeDifferences from '../merge-differences.ts'
import {
  ADDS_IDENTIFIER_LEAD,
  CANCEL_LABEL,
  CHOOSE_A_RECORD_LABEL,
  chooseRecordForLine,
  chooseRecordHeading,
  DIFFERENCES_HEADING,
  EXISTING_NEXT_PAGE_FAILED_MESSAGE,
  OTHER_RECORDS_TITLE,
  EXISTING_SEARCH_FAILED_MESSAGE,
  EXISTING_RECORDS_CUT_OFF_LINE,
  GRADE_LABELS,
  GRADED_ON_LINES,
  importedFromText,
  NO_FIELDS_DIFFER,
  noOtherRecords,
  noRecordsMatch,
  OTHER_EXISTING_RECORDS_HEADING,
  OTHER_IMPORTED_RECORDS_HEADING,
  SEARCH_LABEL,
  SEARCHING_EXISTING_MESSAGE,
  SEARCH_PLACEHOLDERS,
  selectedIsAnotherRecords,
  SIMILAR_RECORDS_HEADING,
  TRY_AGAIN_LABEL,
  updatedOnText,
  USE_THIS_RECORD_LABEL,
} from '../wording/plan-text.ts'
import * as RecordText from '../wording/record-text.ts'
import {
  existingRecordSubtitleIfAny,
  nameIfAny,
  rowTitleOf,
  titleOfRecordToMergeInto,
} from '../wording/row-text.ts'
import * as ExistingRecordQuery from './existing-record-query.ts'
import {
  type ExistingRecordSearch,
  LIST_PAGING,
  ListEnd,
  type ListPaging,
  useExistingRecordSearch,
} from './use-existing-record-search.ts'
import styles from './existing-picker.module.css'

/** What {@link ExistingPicker} picks for and does. */
interface ExistingPickerProps {
  /**
   * How the server records are read, so many to a page, so many pages at
   * most: the picker's own (`LIST_PAGING`) unless a test reads fewer.
   */
  readonly paging?: ListPaging
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.Zoned
  /** The plan under review, in which a merge's differences are measured. */
  readonly plan: ImportPlan.Type
  /** The file sets of the batch, whose titles say which files a record of the import is from. */
  readonly fileSets: BatchAsRead['fileSets']
  /** The entry a record is picked for, one of `plan`'s. */
  readonly entry: PlanEntry.Type
  /** The title of the file its record is listed under (`RecordText.fileTitleOf`). */
  readonly fileTitle: string
  /** Its type, one an existing-record query can be made for. */
  readonly resourceType: ExistingRecordQuery.QueriableResourceType
  /** Merge the record into the one picked, a server record or another of the import; `Cancelled` when the reviewer cancelled the page's confirm. */
  readonly onPick: (picked: RecordToMergeInto) => Promise<ChoiceChangeOutcome>
  /**
   * The dialog has closed, by a pick, Cancel, Escape or its ×, and focus is
   * back on what opened it when that is still on the page: the opener
   * unmounts the picker.
   */
  readonly onClosed: () => void
}

/**
 * A grade's badge tone, none of them one `StatusBadge` announces as a
 * success or a warning: a grade says how alike two records are, not that
 * something went well. `certainly-not` is in the grade's value set, so the
 * table holds it, though Find candidates never gives it.
 */
const GRADE_TONES: Readonly<Record<MatchGrade.Type, StatusTone>> = {
  certain: 'info',
  probable: 'info',
  possible: 'neutral',
  'certainly-not': 'neutral',
}

/** The grade `record` was matched at, when it matches the incoming record (`ExistingRecord.gradeIfMatched`). */
const gradeIfMatched = ({ knownBy }: RecordToMergeInto): Option.Option<MatchGrade.Type> =>
  knownBy._tag === 'SavedAsNewByThisImport' ? Option.none() : ExistingRecord.gradeIfMatched(knownBy)

/** Whether `record` is a record of the import, saved as new, not a server record. */
const isOfTheImport = ({ knownBy }: RecordToMergeInto): boolean =>
  knownBy._tag === 'SavedAsNewByThisImport'

/**
 * Whether two listed records are one: the same resource, both on the server
 * or both of the import. The server can come to hold a record under the id
 * one of the import is saved as new under, and the two are listed apart.
 */
const isSameListedRecord = (first: RecordToMergeInto, second: RecordToMergeInto): boolean =>
  sameStoredResource(first.into, second.into) && isOfTheImport(first) === isOfTheImport(second)

/** Every resource a listed record comes from: a server record's own, or that of a record of the import and of each one merged into it. */
const resourcesOf = ({ into, knownBy }: RecordToMergeInto): readonly FhirResource[] =>
  knownBy._tag === 'SavedAsNewByThisImport'
    ? [into, ...knownBy.alsoMergedInto.map(RecordReviewed.reviewedResourceOf)]
    : [into]

/** The values of the qualified identifiers `record` carries, those of the records merged into it too, each once. */
const identifierValuesOf = (record: RecordToMergeInto): readonly string[] =>
  Arr.dedupe(
    resourcesOf(record).flatMap((resource) =>
      MatchQuery.qualifiedIdentifiersOf(resource).map(({ value }) => value)
    )
  )

/** The text `resource` is searched in: its name, its subtitle if any and its identifiers' values. */
const searchedTextOf = (now: DateTime.Zoned, resource: FhirResource): string =>
  [
    ...Option.toArray(nameIfAny(now, resource)),
    ...Option.toArray(existingRecordSubtitleIfAny(now, resource)),
    ...MatchQuery.qualifiedIdentifiersOf(resource).map(({ value }) => value),
  ].join(' ')

/**
 * Those of `records` that `query` finds: one a resource of which holds every
 * word. So a record of the import is found by any record merged into it.
 */
const foundBy = (
  now: DateTime.Zoned,
  query: ExistingRecordQuery.Type,
  records: readonly RecordToMergeInto[]
): readonly RecordToMergeInto[] => {
  const words = ExistingRecordQuery.wordsOf(query)
  return records.filter((record) =>
    resourcesOf(record).some((resource) =>
      ExistingRecordQuery.holdsEveryWord(words, searchedTextOf(now, resource))
    )
  )
}

/** One record's radio: its title, its grade, its subtitle if any, its identifiers, and when it was updated or, for a record of the import, the files it is from. */
const RecordOption = ({
  now,
  fileSets,
  name,
  record,
  checked,
  onSelect,
}: {
  readonly now: DateTime.Zoned
  readonly fileSets: BatchAsRead['fileSets']
  readonly name: string
  readonly record: RecordToMergeInto
  readonly checked: boolean
  readonly onSelect: () => void
}): JSX.Element => {
  const { into, knownBy } = record
  const identifiers = identifierValuesOf(record)
  return (
    <label className={styles['existing-picker__record']}>
      <input
        type="radio"
        className="radio-3"
        name={name}
        value={literalReferenceOf(into)}
        checked={checked}
        onChange={onSelect}
      />
      <span className={styles['existing-picker__record-text']}>
        <span className={styles['existing-picker__record-title']}>
          {titleOfRecordToMergeInto(now, record)}
          {gradeIfMatched(record).pipe(
            Option.map((grade) => (
              <StatusBadge key="grade" tone={GRADE_TONES[grade]}>
                {GRADE_LABELS[grade]}
              </StatusBadge>
            )),
            Option.getOrNull
          )}
        </span>
        {existingRecordSubtitleIfAny(now, into).pipe(
          Option.map((subtitle) => (
            <span key="subtitle" className={styles['existing-picker__record-subtitle']}>
              {subtitle}
            </span>
          )),
          Option.getOrNull
        )}
        {identifiers.length === 0 ? null : (
          <span className={styles['existing-picker__record-identifiers']}>
            {identifiers.map((value) => (
              <span key={value} className={styles['existing-picker__identifier']}>
                {value}
              </span>
            ))}
          </span>
        )}
        {(knownBy._tag === 'SavedAsNewByThisImport'
          ? Option.some(
              importedFromText(
                RecordText.fileTitlesOf({ fileSets }, [
                  knownBy.savedAsNew,
                  ...knownBy.alsoMergedInto,
                ])
              )
            )
          : Option.map(RecordText.updatedOnOf(into), updatedOnText)
        ).pipe(
          Option.map((origin) => (
            <span key="origin" className={styles['existing-picker__record-origin']}>
              {origin}
            </span>
          )),
          Option.getOrNull
        )}
      </span>
    </label>
  )
}

/** A group of records under its heading, one radio each; nothing for no records. */
const RecordGroup = ({
  heading,
  records,
  now,
  fileSets,
  name,
  selected,
  onSelect,
}: {
  readonly heading: string
  readonly records: readonly RecordToMergeInto[]
  readonly now: DateTime.Zoned
  readonly fileSets: BatchAsRead['fileSets']
  readonly name: string
  readonly selected: Option.Option<RecordToMergeInto>
  readonly onSelect: (record: RecordToMergeInto) => void
}): JSX.Element | null => {
  const headingDomId = useId()
  if (records.length === 0) return null
  return (
    <section className={styles['existing-picker__group']} aria-labelledby={headingDomId}>
      <h3 id={headingDomId} className={cn('text-label-2', styles['existing-picker__subheading'])}>
        {heading}
      </h3>
      <div
        role="radiogroup"
        aria-labelledby={headingDomId}
        className={styles['existing-picker__records']}
      >
        {records.map((record) => (
          <RecordOption
            key={literalReferenceOf(record.into)}
            now={now}
            fileSets={fileSets}
            name={name}
            record={record}
            checked={Option.exists(selected, (picked) => isSameListedRecord(picked, record))}
            onSelect={() => {
              onSelect(record)
            }}
          />
        ))}
      </div>
    </section>
  )
}

/**
 * The end of a list read a page at a time: an element that reads the next
 * page as it scrolls into view, while there is one to read.
 */
const NextPageListEnd = ({
  readNextPage,
  isReading,
  pagesRead,
}: {
  readonly readNextPage: () => void
  readonly isReading: boolean
  readonly pagesRead: number
}): JSX.Element => {
  const [listEndIntersectionTarget, setListEndIntersectionTarget] = useState<HTMLDivElement | null>(
    null
  )
  const handleListEndEntersView = useCallback((): void => {
    if (!isReading) readNextPage()
  }, [isReading, readNextPage])
  useElementEntersViewListener(listEndIntersectionTarget, handleListEndEntersView)
  // A new element once each page lands, observed afresh, so a list end still
  // in view then reads the next one: a filter that lists none of a page keeps
  // reading, however fast the page came.
  return <div key={pagesRead} ref={setListEndIntersectionTarget} aria-hidden="true" />
}

/**
 * Where a list of existing records ends: nothing at its last record, the
 * element that reads the next page while there is one, that the next page
 * could not be read, with Try again, or that it was cut off. Try again takes
 * itself away as the page is read again, so it moves focus to the status line
 * after it (`statusLineDomId`), which stays at the list's end.
 */
const ListEndLine = ({
  listEnd,
  statusLineDomId,
}: {
  readonly listEnd: ListEnd
  readonly statusLineDomId: string
}): JSX.Element | null =>
  ListEnd.$match(listEnd, {
    Complete: () => null,
    MorePages: ({ readNextPage, isReading, pagesRead }) => (
      <NextPageListEnd readNextPage={readNextPage} isReading={isReading} pagesRead={pagesRead} />
    ),
    NextPageFailed: ({ readNextPage }) => (
      <Notice
        tone="danger"
        action={{
          label: TRY_AGAIN_LABEL,
          onClick: () => {
            document.getElementById(statusLineDomId)?.focus()
            readNextPage()
          },
        }}
      >
        {EXISTING_NEXT_PAGE_FAILED_MESSAGE}
      </Notice>
    ),
    CutOff: () => (
      <p className={styles['existing-picker__line']}>{EXISTING_RECORDS_CUT_OFF_LINE}</p>
    ),
  })

/**
 * What merging into the existing record selected would change, measured in
 * the plan, as a card's tray shows it. It lists each field the import
 * differs on, or "No fields differ" when none does. Then it lists each
 * identifier the merge adds.
 */
const SelectedDifferences = ({
  now,
  incoming,
  possibleMerge,
}: {
  readonly now: DateTime.Zoned
  /** The incoming record's resource as reviewed once this choice is made (`PlanEntry.reviewedResourceIfChosen`). */
  readonly incoming: FhirResource
  readonly possibleMerge: PossibleMerge
}): JSX.Element => {
  const headingDomId = useId()
  return (
    <section aria-labelledby={headingDomId} className={styles['existing-picker__differences']}>
      <h3 id={headingDomId} className={cn('text-label-2', styles['existing-picker__subheading'])}>
        {DIFFERENCES_HEADING}
      </h3>
      {possibleMerge.differences.length === 0 ? (
        <p className={styles['existing-picker__line']}>{NO_FIELDS_DIFFER}</p>
      ) : (
        <DifferenceList now={now} incoming={incoming} possibleMerge={possibleMerge} />
      )}
      {MergeDifferences.identifiersAddedBy(incoming, possibleMerge).map(({ system, value }) => (
        <p key={`${system}|${value}`} className={styles['existing-picker__line']}>
          {ADDS_IDENTIFIER_LEAD}{' '}
          <span className={styles['existing-picker__identifier']}>{value}</span>
        </p>
      ))}
    </section>
  )
}

/**
 * What the status line says: that the records are being read, while
 * nothing is read yet, while a new search is read under the last one's
 * records, or while more pages are read for a list that lists none yet;
 * else nothing.
 */
const statusTextOf = (search: ExistingRecordSearch, listsNone: boolean): string =>
  Match.value(search).pipe(
    Match.tag('Searching', () => SEARCHING_EXISTING_MESSAGE),
    Match.tag('Failed', () => ''),
    Match.tag('Found', ({ isUpdating, listEnd }) =>
      isUpdating || (listsNone && listEnd._tag === 'MorePages') ? SEARCHING_EXISTING_MESSAGE : ''
    ),
    Match.exhaustive
  )

/**
 * Pick a record for one incoming record to merge into, in a `Dialog`: a search
 * field, the records the plan already knows of for it under Similar records
 * (each search match with its grade), then the other records of the import
 * that are saved as new under Other imported records, each once, with every
 * file it now comes from, then the other server records of its
 * type the search finds under Other existing records, one radio each, what
 * merging into the record selected would change, and Use this record,
 * disabled while none is selected.
 *
 * @remarks
 * The search field has focus once the dialog opens; the `Dialog` puts focus
 * back on what opened it once it closes. Picking a record calls `onPick`,
 * and closes the dialog once that resolves `Changed`; Cancel, Escape and
 * the × close it with the
 * entry's choice as it was. A pick that removes the record's edit asks
 * first (`ImportActionsProvider`), and Cancel there leaves the picker
 * open. While a search is read the last one's records
 * stay listed, the selection with them; a record the search no longer lists
 * once it lands is not selected, nor is it once a later search lists it
 * again. "No records match" is said only once the
 * list is read to its end. One status line, always there, says while the
 * records are read.
 */
const ExistingPicker = ({
  paging = LIST_PAGING,
  now,
  plan,
  fileSets,
  entry,
  fileTitle,
  resourceType,
  onPick,
  onClosed,
}: ExistingPickerProps): JSX.Element => {
  const [open, setOpen] = useState(true)
  const [selected, setSelected] = useState<Option.Option<RecordToMergeInto>>(Option.none())
  const searchDomId = useId()
  const statusLineDomId = useId()
  const radioName = useId()
  const { searchText, changeSearchText, searchedText, searchQuery, serverSearch } =
    useExistingRecordSearch(paging, now, resourceType)

  useLayoutEffect(() => {
    // After the dialog's own layout effect has shown it, which focuses its
    // first control (the ×): the search field is where a reviewer starts.
    document.getElementById(searchDomId)?.focus()
  }, [searchDomId])

  const known = useMemo(
    () => PlanEntry.existingRecordsToMergeInto(entry).map(existingToMergeInto),
    [entry]
  )
  const similar = useMemo(() => foundBy(now, searchQuery, known), [now, searchQuery, known])
  const ofTheImport = useMemo(() => newRecordsToMergeInto(plan, entry), [plan, entry])
  const otherImported = useMemo(
    () => foundBy(now, searchQuery, ofTheImport),
    [now, searchQuery, ofTheImport]
  )
  const found = serverSearch._tag === 'Found' ? serverSearch.resources : null
  const others = useMemo(
    () =>
      (found ?? [])
        .filter((resource) => !known.some(({ into }) => sameStoredResource(into, resource)))
        .map((resource) =>
          existingToMergeInto({ resource, knownBy: ExistingRecord.ChosenByReviewer() })
        ),
    [found, known]
  )
  const selectedListed = Option.filter(selected, (picked) =>
    [...similar, ...otherImported, ...others].some((record) => isSameListedRecord(record, picked))
  )
  const isLanded = serverSearch._tag === 'Found' && !serverSearch.isUpdating
  if (isLanded && Option.isSome(selected) && Option.isNone(selectedListed))
    setSelected(Option.none())
  const selectedRecord = Option.getOrNull(selectedListed)
  const selectedPossibleMerge = useMemo(
    () =>
      Option.flatMap(Option.fromNullable(selectedRecord), ({ into, knownBy }) =>
        knownBy._tag === 'SavedAsNewByThisImport'
          ? possibleMergeIntoPickedIncoming(
              plan,
              RecordKeyed.keyOf(entry),
              RecordKeyed.keyOf(knownBy.savedAsNew)
            )
          : possibleMergeIntoPicked(plan, RecordKeyed.keyOf(entry), into)
      ),
    [plan, entry, selectedRecord]
  )
  const collidingRecord = useMemo(
    () =>
      Option.fromNullable(selectedRecord).pipe(
        Option.filter((record) => !isOfTheImport(record)),
        Option.flatMap(({ into }) => otherRecordCollidingWith(plan, RecordKeyed.keyOf(entry), into))
      ),
    [plan, entry, selectedRecord]
  )
  const listsNone = similar.length + otherImported.length + others.length === 0
  const isReadToEnd =
    serverSearch._tag === 'Found' &&
    !serverSearch.isUpdating &&
    serverSearch.listEnd._tag === 'Complete'

  const handleSelect = (record: RecordToMergeInto): void => {
    setSelected(Option.some(record))
  }
  const handleUse = (): void => {
    if (Option.isNone(selectedListed)) {
      setOpen(false)
      return
    }
    void onPick(selectedListed.value).then((outcome) => {
      if (outcome === 'Changed') setOpen(false)
    })
  }
  const handleCancel = (): void => {
    setOpen(false)
  }

  return (
    <Dialog open={open} onClose={onClosed} title={OTHER_RECORDS_TITLE} width="column">
      <div className={styles['existing-picker__heading']}>
        <p className={styles['existing-picker__title']}>{chooseRecordHeading(resourceType)}</p>
        <p className={styles['existing-picker__for']}>
          {chooseRecordForLine({
            title: rowTitleOf(now, entry),
            fileTitle,
          })}
        </p>
      </div>
      <TextField
        id={searchDomId}
        type="search"
        label={SEARCH_LABEL}
        placeholder={SEARCH_PLACEHOLDERS[resourceType]}
        value={searchText}
        onChange={changeSearchText}
      />
      <div className={styles['existing-picker__list']}>
        <RecordGroup
          heading={SIMILAR_RECORDS_HEADING}
          records={similar}
          now={now}
          fileSets={fileSets}
          name={radioName}
          selected={selectedListed}
          onSelect={handleSelect}
        />
        <RecordGroup
          heading={OTHER_IMPORTED_RECORDS_HEADING}
          records={otherImported}
          now={now}
          fileSets={fileSets}
          name={radioName}
          selected={selectedListed}
          onSelect={handleSelect}
        />
        <RecordGroup
          heading={OTHER_EXISTING_RECORDS_HEADING}
          records={others}
          now={now}
          fileSets={fileSets}
          name={radioName}
          selected={selectedListed}
          onSelect={handleSelect}
        />
        {serverSearch._tag === 'Found' ? (
          <ListEndLine listEnd={serverSearch.listEnd} statusLineDomId={statusLineDomId} />
        ) : null}
        <p
          id={statusLineDomId}
          role="status"
          tabIndex={-1}
          className={styles['existing-picker__status']}
        >
          {statusTextOf(serverSearch, listsNone)}
        </p>
        {serverSearch._tag === 'Failed' ? (
          <Notice tone="danger">{EXISTING_SEARCH_FAILED_MESSAGE}</Notice>
        ) : null}
        {isReadToEnd && listsNone ? (
          <p className={styles['existing-picker__line']}>
            {searchQuery._tag === 'Everything'
              ? noOtherRecords(resourceType)
              : noRecordsMatch(searchedText)}
          </p>
        ) : null}
      </div>
      <div className={styles['existing-picker__footer']}>
        {collidingRecord.pipe(
          Option.map((colliding) => (
            <Notice key="is-another-records" tone="warning">
              {selectedIsAnotherRecords(rowTitleOf(now, colliding))}
            </Notice>
          )),
          Option.getOrNull
        )}
        {Option.filter(selectedPossibleMerge, () => Option.isNone(collidingRecord)).pipe(
          Option.map((possibleMerge) => (
            <SelectedDifferences
              key="differences"
              now={now}
              incoming={PlanEntry.reviewedResourceIfChosen(
                entry,
                mergeTakingNoField(possibleMerge)
              )}
              possibleMerge={possibleMerge}
            />
          )),
          Option.getOrNull
        )}
        {Arr.findFirst(similar, (record) => Option.isSome(gradeIfMatched(record))).pipe(
          Option.map(() => (
            <p key="graded-on" className={styles['existing-picker__footnote']}>
              {GRADED_ON_LINES[resourceType]}
            </p>
          )),
          Option.getOrNull
        )}
        <div className={styles['existing-picker__buttons']}>
          <button type="button" className="button-3 outline" onClick={handleCancel}>
            {CANCEL_LABEL}
          </button>
          <button
            type="button"
            className="button-3 filled"
            disabled={Option.isNone(selectedListed) || Option.isSome(collidingRecord)}
            onClick={handleUse}
            {...widestLabel({ labels: [USE_THIS_RECORD_LABEL, CHOOSE_A_RECORD_LABEL] })}
          >
            {Option.isSome(selectedListed) ? USE_THIS_RECORD_LABEL : CHOOSE_A_RECORD_LABEL}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

export { ExistingPicker }
export type { ExistingPickerProps }
