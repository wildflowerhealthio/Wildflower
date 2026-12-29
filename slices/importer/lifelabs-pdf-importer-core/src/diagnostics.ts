/**
 * The diagnostic questions of a LifeLabs report, and {@link ask}, which
 * answers them for the decode.
 *
 * @remarks
 * The parser reads a page by where its text sits, and was written against
 * anonymized reports whose lab numbers, names and dates were all masked
 * alike. Each question is answered from what the decode still holds before
 * it writes FHIR ({@link Read}): the pages as the parser cut them, and the
 * parsed reports, which still hold the printed words.
 *
 * Nearly everything a lab report prints is about a person. An answer copies
 * a word only from a flag of the flag's shape and from a status line of one
 * status word, and a number only from the page's size; everything else,
 * header labels and units included, is counted under a word written here.
 *
 * @packageDocumentation
 */
import { CopiedName, DiagnosticQuestion } from '@wildflowerhealthio/import-diagnostics'
import { Array as Arr, Match, Option, pipe } from 'effect'

import * as Column from './document/column.ts'
import * as Grid from './document/grid.ts'
import * as PageFooter from './document/page-footer.ts'
import * as PageHeader from './document/page-header.ts'
import type * as PageParts from './document/page-parts.ts'
import * as Table from './document/table.ts'
import { parsePrintedDate } from './fhir/dates.ts'
import { parseResultValue } from './fhir/result-value.ts'
import { ucumCodeFor } from './fhir/units.ts'
import { reportStatus } from './fhir/wire/shared.ts'
import type * as LabNumber from './models/lab-number.ts'
import * as Report from './models/report.ts'
import type * as TestTableRow from './models/test-table-row.ts'

/** What the decode still holds when it asks: the pages as the parser cut them, and the reports they read to. */
interface Read {
  /** The document's pages in page order, as `Report.pagePartsOf` cuts them. */
  readonly pages: readonly PageParts.Type[]
  readonly reports: readonly Report.Type[]
}

/** A LifeLabs question: answered from the cut pages and the parsed reports. */
type LifeLabsQuestion = DiagnosticQuestion.Answerable<Read>

/** Whether the grid reads `line` as a result row: its leftmost cell is in the name column. */
const isRowLine = (line: Table.Line): boolean => Option.contains(Grid.lineKindOf(line), 'name')

/** Every result row of `reports`, in print order. */
const rowsOf = (reports: readonly Report.Type[]): readonly TestTableRow.Type[] =>
  reports.flatMap(({ sections }) =>
    sections.flatMap(({ groups }) => groups.flatMap(({ rows }) => rows))
  )

/** The runs of `page`'s header, left to right and top to bottom. */
const headerCellsOf = (page: PageParts.Type): readonly Table.Cell[] =>
  page.headerLines.flatMap(({ cells }) => cells)

/** How far, in page points, a run may sit from a label the parser knows and still be at its column. */
const LABEL_COLUMN_TOLERANCE = 2

/**
 * The runs of `page`'s header that end in a colon and sit at one of its
 * label columns, the `x` of a label the parser knows; none on a page with no
 * grid, whose every line is read as header.
 */
const labelCellsOf = (page: PageParts.Type): readonly Table.Cell[] => {
  if (!page.hasGrid) return []
  const cells = headerCellsOf(page)
  const labelColumns = cells.filter(PageHeader.isLabel).map(({ x }) => x)
  return cells.filter(
    ({ text, x }) =>
      text.endsWith(':') &&
      labelColumns.some((column) => Math.abs(x - column) <= LABEL_COLUMN_TOLERANCE)
  )
}

/** The text of `line` from each of its runs on: `Date of Service:` and `Service:` for two runs. */
const textsFromEachRunOf = (line: Table.Line): readonly string[] =>
  line.cells.map((_, index) => Table.lineText({ ...line, cells: line.cells.slice(index) }))

/**
 * Whether the parser finds each label printed at the start of a run on
 * `page`, as a run of its own: one per label so printed.
 */
const labelsFoundOn = (page: PageParts.Type): readonly boolean[] => {
  const textsFromRuns = page.headerLines.flatMap(textsFromEachRunOf)
  const cells = headerCellsOf(page)
  return [...PageHeader.LABELS]
    .filter((label) => textsFromRuns.some((text) => text.startsWith(label)))
    .map((label) => cells.some(({ text }) => text === label))
}

/** The word a run at a label column that the parser does not know is counted under; its text may be a value. */
const UNKNOWN_LABEL = 'unknown label'

/** The word a run of the grid is counted under when no other column is near. */
const WELL_INSIDE = 'well inside its column'

/** The word a run of the grid is counted under: the column it is read as, and the one it nearly is. */
const columnPlacementWordOf = (cell: Table.Cell): string =>
  Option.match(Column.neighbourIfNearEdge(cell), {
    onNone: () => WELL_INSIDE,
    onSome: (neighbour) => `read as ${Column.fromCell(cell)}, nearly ${neighbour}`,
  })

/** A page's size to the nearest point: `612 × 792 points` for US Letter. */
const pageSizeWordOf = ({ width, height }: PageParts.Type): string =>
  `${Math.round(width)} × ${Math.round(height)} points`

/** The columns that hold what a result row says of its test. */
const VALUE_COLUMNS: ReadonlySet<Column.Column> = new Set(['flag', 'result', 'range', 'unit'])

/** Whether `line` would read as a result row that says something of its test. */
const isRowWithValue = (line: Table.Line): boolean =>
  isRowLine(line) && line.cells.some((cell) => VALUE_COLUMNS.has(Column.fromCell(cell)))

/** The words a footer line that is no result is counted under. */
const FOOTER_NOTE = 'footer note'
const PAGE_NUMBER = 'page number'
const STATUS_LINE = 'status line'
const NAME_COLUMN_TEXT = 'text at the name column'
const OTHER_TEXT = 'other text'

/** The word a footer line laid out as a result row is counted under. */
const ROW_WITH_VALUE = 'a name and a value'

/** The word a footer line is counted under: what the footer prints there, or how it is laid out. */
const footerLineWordOf = (line: Table.Line): string =>
  Match.value(line).pipe(
    Match.when(PageFooter.isNote, () => FOOTER_NOTE),
    Match.when(
      (printed) => Option.isSome(PageFooter.pageIndexFromLines([printed])),
      () => PAGE_NUMBER
    ),
    Match.when(
      (printed) => PageFooter.statusFromLines([printed]) !== '',
      () => STATUS_LINE
    ),
    Match.when(isRowWithValue, () => ROW_WITH_VALUE),
    Match.when(isRowLine, () => NAME_COLUMN_TEXT),
    Match.orElse(() => OTHER_TEXT)
  )

/** A page that prints a `Lab No`: where it sits among such pages, and the page index its footer prints. */
interface LabNumberPage {
  readonly position: number
  readonly labNumber: LabNumber.Type
  readonly printedIndex: Option.Option<number>
}

/** The pages that print a `Lab No`, each with its position among them. */
const labNumberPagesOf = (pages: readonly PageParts.Type[]): readonly LabNumberPage[] =>
  Arr.filterMap(pages, (page) =>
    Option.map(Report.labNumberIfPrinted(page), (labNumber) => ({
      labNumber,
      printedIndex: PageFooter.pageIndexFromLines(page.footerLines),
    }))
  ).map((page, position) => ({ ...page, position }))

/** Whether each of `indices` is above the one before it. */
const isRising = (indices: readonly number[]): boolean =>
  indices.every((index, offset) => offset === 0 || index > (indices[offset - 1] ?? index))

/**
 * Whether one lab number's pages follow one another among the pages that
 * print a `Lab No`, and the page indices their footers print rise, none
 * printed twice; a footer that prints none is left out.
 */
const isPrintedTogetherInRisingOrder = (
  pages: Arr.NonEmptyReadonlyArray<LabNumberPage>
): boolean => {
  const first = Arr.headNonEmpty(pages).position
  return (
    pages.every(({ position }, offset) => position === first + offset) &&
    isRising(Arr.getSomes(pages.map(({ printedIndex }) => printedIndex)))
  )
}

/** About the page's layout. */
const layoutQuestions: readonly LifeLabsQuestion[] = [
  // `document/column.ts` sorts a run into a column by fixed x positions.
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/cells-sit-inside-their-columns',
      asks: 'Does each run the grid reads by its column start well inside it, and if not, which column is it nearly in?',
      tells:
        'One near an edge may be a result in the range column, a unit in the result, or a test name read as a group heading. The runs of a comment after its first are left out: no column is read from them.',
      expecting: {
        only: [WELL_INSIDE],
        reviewerNote:
          'Some text of this report is printed between two columns and may be read in the wrong one, so check its results against the PDF.',
      },
    }),
    ({ pages }) =>
      DiagnosticQuestion.countByWord(
        pages.flatMap(({ body }) => body.flatMap(Grid.cellsReadByColumn)),
        columnPlacementWordOf
      )
  ),
  // `document/page-header.ts` finds a field by its label as a run of its own.
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/header-labels-are-found',
      asks: 'Is each of the header’s labels, page by page, printed as a run of its own?',
      tells: 'A label not found reads as an empty field; without `Lab No:` the page is skipped.',
      expecting: {
        only: [DiagnosticQuestion.YES],
        reviewerNote:
          'Some details at the top of this report could not be found, such as its dates or who ordered it.',
      },
    }),
    ({ pages }) =>
      DiagnosticQuestion.countYesOrNo(pages.flatMap(labelsFoundOn), (isFound) => isFound)
  ),
  // `document/page-header.ts` runs a value on until the next label it knows.
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/header-labels-are-known',
      asks: 'Is each run at the header’s label columns that ends in a colon a label the parser knows?',
      tells: 'An unknown label and its value are appended to the field before it.',
      expecting: { only: [DiagnosticQuestion.YES] },
    }),
    ({ pages }) => DiagnosticQuestion.countYesOrNo(pages.flatMap(labelCellsOf), PageHeader.isLabel)
  ),
  // `document/page-parts.ts` takes everything from y 715 down as the footer.
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/footer-lines',
      asks: 'What is each line at or below the footer line?',
      tells:
        'Everything there is dropped but the status: a name and a value may be a result, or a sentence printed at the name column in several runs.',
      expecting: {
        only: [FOOTER_NOTE, PAGE_NUMBER, STATUS_LINE, NAME_COLUMN_TEXT, OTHER_TEXT],
        reviewerNote: 'Results near the bottom of a page of this report may be missing.',
      },
    }),
    ({ pages }) =>
      DiagnosticQuestion.countByWord(
        pages.flatMap(({ footerLines }) => footerLines),
        footerLineWordOf
      )
  ),
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/page-sizes',
      asks: 'What size is each page?',
      tells:
        'Whether the columns and the footer line, at fixed distances from the left and top of the page, suit the paper: they were measured taking it to be US Letter, 612 × 792 points.',
    }),
    ({ pages }) => DiagnosticQuestion.countByWord(pages, pageSizeWordOf)
  ),
  // `document/grid.ts` makes a row of any line whose leftmost cell is in the name column.
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/rows-hold-something',
      asks: 'Does each row have a result, a flag, a range or a comment?',
      tells:
        'A row with none is a test name that wrapped, or a note printed at the name column, read as a result.',
      expecting: {
        only: [DiagnosticQuestion.YES],
        reviewerNote:
          'Some lines of this report were read as results but hold no value; they may be notes or the second line of a long test name.',
      },
    }),
    ({ reports }) =>
      DiagnosticQuestion.countYesOrNo(
        rowsOf(reports),
        ({ result, flag, referenceRange, comments }) =>
          result !== '' || flag !== '' || referenceRange !== '' || comments.length > 0
      )
  ),
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/header-labels',
      asks: 'Which labels does each page’s header print?',
      tells:
        'How often each label the parser knows is printed, and how many runs at its label columns end in a colon but are no label it knows, counted under `unknown label` without their text.',
    }),
    ({ pages }) =>
      DiagnosticQuestion.countByWord(pages.flatMap(labelCellsOf), (cell) =>
        PageHeader.isLabel(cell) ? cell.text : UNKNOWN_LABEL
      )
  ),
]

/** The name of the row that states when the specimen was collected. */
const COLLECTION_DATE_ROW = 'Collection Date'

/** A row's date as the grid prints it, with or without a time: `04-SEP-2024`, `04-SEP-2024 08:11`. */
const PRINTED_ROW_DATE = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})((?: \d{1,2}:\d{2})?)$/

/**
 * The calendar date a result prints, as an ISO date: the header's
 * `Mon D YYYY` shape or the grid's `DD-MON-YYYY`, either with a time. The
 * synthesis reads neither from a row; a row's date is written as text.
 */
const printedDateOfResult = (result: string): Option.Option<string> =>
  pipe(
    Option.fromNullable(PRINTED_ROW_DATE.exec(result.trim())),
    Option.map(
      ([, day = '', month = '', year = '', time = '']) => `${month} ${day} ${year}${time}`
    ),
    Option.getOrElse(() => result),
    parsePrintedDate
  )

/** A `Collection Date` row's date beside its report's date of service, both ISO calendar dates. */
interface CollectionDate {
  readonly dateOfService: string
  readonly collected: string
}

/** The `Collection Date` rows of `report` that print a date, when its header's date of service reads. */
const collectionDatesOf = (report: Report.Type): readonly CollectionDate[] =>
  pipe(
    parsePrintedDate(report.dateOfService),
    Option.map((dateOfService) =>
      Arr.filterMap(
        rowsOf([report]).filter(({ name }) => name === COLLECTION_DATE_ROW),
        ({ result }) =>
          Option.map(printedDateOfResult(result), (collected) => ({ dateOfService, collected }))
      )
    ),
    Option.getOrElse((): readonly CollectionDate[] => [])
  )

/** A flag as the grid prints one: `HI`, `LO`, `A`. */
const FLAG_SHAPE = /^[A-Z]{1,3}$/

/** The word a printed flag is counted under: itself when it has a flag's shape, else `other`. */
const flagWordOf = (flag: string): string => (FLAG_SHAPE.test(flag) ? flag : CopiedName.OTHER)

/** The status line of a report printed as one word and `RESULTS`: `FINAL RESULTS`, `PARTIAL RESULTS`. */
const ONE_WORD_STATUS = /^([A-Z]+) RESULTS$/

/**
 * The word a report's status line is counted under: `none` when it prints
 * none, the line itself when it is one status word
 * (`CopiedName.statusWordOf`) and `RESULTS`, else `other`.
 */
const statusLineWordOf = (status: string): string =>
  Match.value(status).pipe(
    Match.when('', () => 'none'),
    Match.orElse((printed) =>
      pipe(
        Option.fromNullable(ONE_WORD_STATUS.exec(printed)?.[1]),
        Option.filter((qualifier) => CopiedName.statusWordOf(qualifier) !== CopiedName.OTHER),
        Option.match({ onNone: () => CopiedName.OTHER, onSome: () => printed })
      )
    )
  )

/** The word a printed unit is counted under: whether the unit table gives it a UCUM code. */
const unitWordOf = (unit: string): string =>
  ucumCodeFor(unit) === undefined ? 'not listed' : 'listed'

/** The word a row's result is counted under: what the synthesis reads it as, a date beside text. */
const resultKindOf = (result: string): string =>
  Match.value(result).pipe(
    Match.when('', () => 'nothing'),
    Match.when(
      (printed) => parseResultValue(printed)._tag === 'quantity',
      () => 'number'
    ),
    Match.when(
      (printed) => Option.isSome(printedDateOfResult(printed)),
      () => 'date'
    ),
    Match.orElse(() => 'other text')
  )

/** What joins the reports of one person, as printed: spacing, hyphens and an Ontario card's version code left out. */
const personOf = ({ patient }: Report.Type): string =>
  patient.healthCardNumber === ''
    ? `${patient.name}, ${patient.dateOfBirth}`
    : patient.healthCardNumber.replaceAll(/[\s-]/g, '').replace(/[A-Z]{1,2}$/i, '')

const SAME_PATIENT_ID = 'the same on every report'

/** The word a person is counted under: how the patient ids their reports print repeat. */
const patientIdWordOf = (reportsOfPerson: readonly Report.Type[]): string =>
  Match.value(new Set(reportsOfPerson.map(({ patient }) => patient.patientId)).size).pipe(
    Match.when(1, () => SAME_PATIENT_ID),
    Match.when(reportsOfPerson.length, () => 'different on every report'),
    Match.orElse(() => 'different on some reports')
  )

/** About what the printed text means. */
const meaningQuestions: readonly LifeLabsQuestion[] = [
  // `fhir/dates.ts` reads `Mon D YYYY[ HH:MM]` and drops anything else.
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/header-dates-parse',
      asks: 'Is each date in the header printed as `Mon D YYYY`, with a 24-hour time or none?',
      tells: 'Any other leaves out the collection date, the reported date or the birth date.',
      expecting: {
        only: [DiagnosticQuestion.YES],
        reviewerNote: 'A date on this report could not be read and is left out.',
      },
    }),
    ({ reports }) =>
      DiagnosticQuestion.countYesOrNo(
        reports
          .flatMap(({ dateOfService, reportedOn, patient }) => [
            dateOfService,
            reportedOn,
            patient.dateOfBirth,
          ])
          .filter((printed) => printed !== ''),
        (printed) => Option.isSome(parsePrintedDate(printed))
      )
  ),
  // `fhir/wire/shared.ts` gives every result the header’s date of service.
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/collection-dates-match-the-header',
      asks: 'Does each `Collection Date` row state the header’s date of service?',
      tells: 'Results collected on another day carry the header’s date.',
      expecting: {
        only: [DiagnosticQuestion.YES],
        reviewerNote:
          'This report holds results collected at different times; the importer dates them all alike.',
      },
    }),
    ({ reports }) =>
      DiagnosticQuestion.countYesOrNo(
        reports.flatMap(collectionDatesOf),
        ({ dateOfService, collected }) => collected === dateOfService
      )
  ),
  // `models/report.ts` makes one report of every page with one lab number.
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/lab-numbers-are-printed-once',
      asks: 'Are each lab number’s pages printed together, the page numbers their footers print rising?',
      tells:
        'A page number printed twice, or another lab number between its pages, is a partial and a final version in one file, merged with their rows doubled.',
      expecting: {
        only: [DiagnosticQuestion.YES],
        reviewerNote:
          'This file holds more than one version of a report; their results are combined.',
      },
    }),
    ({ pages }) =>
      DiagnosticQuestion.countYesOrNo(
        Object.values(Arr.groupBy(labNumberPagesOf(pages), ({ labNumber }) => labNumber)),
        isPrintedTogetherInRisingOrder
      )
  ),
  // `fhir/wire/shared.ts` reads a status starting `FINAL` as final and any other as unknown.
  // No reviewer note: `unknown` is a status R4 has, so such a report imports as it is.
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/reports-are-final',
      asks: 'Does each report have a status line starting with `FINAL`?',
      tells: 'Any other report, and every result in it, has the status `unknown`.',
      expecting: { only: [DiagnosticQuestion.YES] },
    }),
    ({ reports }) =>
      DiagnosticQuestion.countYesOrNo(reports, (report) => reportStatus(report) === 'final')
  ),
  // `fhir/wire/patient.ts` keys a patient with no identifier by printed name and birth date.
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/patients-are-identified',
      asks: 'Does each report print a patient id or a health card number?',
      tells:
        'A patient with neither is keyed by printed name and birth date, so two people whose details are blank or masked alike become one.',
      expecting: { only: [DiagnosticQuestion.YES] },
    }),
    ({ reports }) =>
      DiagnosticQuestion.countYesOrNo(
        reports,
        ({ patient }) => patient.patientId !== '' || patient.healthCardNumber !== ''
      )
  ),
  // `fhir/wire/patient.ts` keys a patient by the patient id before the health card number.
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/patient-ids-of-one-person',
      asks: 'Is each person’s patient id the same on every report, taking reports with one health card number, or with one name and birth date where none is printed, as one person’s?',
      tells:
        'A person whose patient id differs between reports becomes a patient for each id. One that differs on every report numbers the visit, not the person.',
      expecting: {
        only: [SAME_PATIENT_ID],
        reviewerNote:
          'This file prints more than one patient ID for what looks like the same person, so they are listed as more than one patient.',
      },
    }),
    ({ reports }) =>
      DiagnosticQuestion.countByWord(Object.values(Arr.groupBy(reports, personOf)), patientIdWordOf)
  ),
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/flag-words',
      asks: 'Which flags are printed?',
      tells:
        'The flags beyond `HI` and `LO`. Anything in the flag column that is not one to three capital letters is counted under `other`.',
    }),
    ({ reports }) =>
      DiagnosticQuestion.countByWord(
        rowsOf(reports).filter(({ flag }) => flag !== ''),
        ({ flag }) => flagWordOf(flag)
      )
  ),
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/status-lines',
      asks: 'Which status lines are printed?',
      tells:
        'Whether partial and amended reports occur, and how they are worded. A line of more than one word before `RESULTS` is counted under `other`.',
    }),
    ({ reports }) =>
      DiagnosticQuestion.countByWord(reports, ({ status }) => statusLineWordOf(status))
  ),
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/units-the-table-lists',
      asks: 'How many printed units does the unit table list, and how many does it not?',
      tells:
        'How many quantities carry a unit with no UCUM code. Spellings are not shown: the unit column can hold other text.',
    }),
    ({ reports }) =>
      DiagnosticQuestion.countByWord(
        rowsOf(reports).filter(({ unit }) => unit !== ''),
        ({ unit }) => unitWordOf(unit)
      )
  ),
  DiagnosticQuestion.answerable(
    DiagnosticQuestion.make({
      id: 'lifelabs/rows-by-kind-of-result',
      asks: 'What is each row’s result: a number, a date, other text, or nothing?',
      tells:
        'How many rows are not results at all, such as `Collection Date`, and how many results the grammar reads as text.',
    }),
    ({ reports }) =>
      DiagnosticQuestion.countByWord(rowsOf(reports), ({ result }) => resultKindOf(result))
  ),
]

/** Every LifeLabs question: the page's layout, then what the printed text means. */
const questions: readonly LifeLabsQuestion[] = [...layoutQuestions, ...meaningQuestions]

/** Every LifeLabs question asked of `read`. */
const ask = (read: Read): readonly DiagnosticQuestion.Answered[] =>
  questions.map((question) => DiagnosticQuestion.ask(question, read))

export { ask, questions }
export type { LifeLabsQuestion, Read }
