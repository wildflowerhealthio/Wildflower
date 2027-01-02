import { CopiedName, DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
/**
 * The decode diagnostic questions of a LifeLabs report, and {@link ask}, which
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
 * a word only from a flag the list here names and from a status line of one
 * status word, and a number only from the page's size; everything else,
 * header labels and units included, is counted under a word written here.
 *
 * @packageDocumentation
 */
import { HealthCardIdentifier, type HealthCardProvince } from '@wildflowerhealthio/fhir-ca-infoway'
import { Array as Arr, Match, Option, pipe, Schema } from 'effect'

import * as Column from './document/column.ts'
import * as Grid from './document/grid.ts'
import * as PageFooter from './document/page-footer.ts'
import * as PageHeader from './document/page-header.ts'
import type * as PageParts from './document/page-parts.ts'
import type * as Table from './document/table.ts'
import { parsePrintedDate } from './fhir/dates.ts'
import { parseResultValue } from './fhir/result-value.ts'
import { ucumCodeFor } from './fhir/units.ts'
import { reportStatus } from './fhir/wire/shared.ts'
import * as Report from './models/report.ts'
import type * as TestTableRow from './models/test-table-row.ts'

/** What the decode still holds when it asks: the pages as the parser cut them, the reports they read to, and the province their health cards are read by. */
interface Read {
  /** The document's pages in page order, as `Report.pagePartsOf` cuts them. */
  readonly pages: readonly PageParts.Type[]
  readonly reports: readonly Report.Type[]
  /** The province the import's settings name, whose rule reads a printed `HC #`. */
  readonly healthCardProvince: HealthCardProvince.Type
}

/** A LifeLabs question: answered from the cut pages and the parsed reports. */
type LifeLabsQuestion = DecodeDiagnosticQuestion.Answerable<Read>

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

/**
 * The labels every report has something to print for. The others may be left
 * off a report with nothing beside them, such as no one copied.
 */
const LABELS_OF_EVERY_REPORT = [
  'Patient:',
  'Lab No:',
  'Date of Birth:',
  'Date of Service:',
  'Reported on:',
  'Ordered by:',
]

/** Whether `page` prints each of {@link LABELS_OF_EVERY_REPORT} as a run of its own: one per label. */
const labelsFoundOn = (page: PageParts.Type): readonly boolean[] => {
  const printed = new Set(headerCellsOf(page).map(({ text }) => text))
  return LABELS_OF_EVERY_REPORT.map((label) => printed.has(label))
}

/** The word a run at a label column that the parser does not know is counted under; its text may be a value. */
const UNKNOWN_LABEL = 'unknown label'

/** The word a run of the grid is counted under when no other column is near. */
const WELL_INSIDE = 'well inside its column'

/** The word a run near another column is counted under when that column would read it the same. */
const READ_ALIKE = 'near an edge, read the same either side'

/** The word a run of the grid is counted under: the column it is read as, and the one it nearly is. */
const columnPlacementWordOf = ({ cell, readingIn }: Grid.PlacedCell): string =>
  Option.match(Column.neighbourIfNearEdge(cell), {
    onNone: () => WELL_INSIDE,
    onSome: (neighbour) => {
      const column = Column.fromCell(cell)
      return readingIn(column) === readingIn(neighbour)
        ? READ_ALIKE
        : `read as ${column}, nearly ${neighbour}`
    },
  })

/** A page's size to the nearest point: `612 × 792 points` for US Letter. */
const pageSizeWordOf = ({ width, height }: PageParts.Type): string =>
  `${Math.round(width)} × ${Math.round(height)} points`

/** The columns that hold what a result row says of its test. */
const VALUE_COLUMNS: ReadonlySet<Column.Column> = new Set(['flag', 'result', 'range', 'unit'])

/**
 * Whether a footer line holds a result row with something said of its test,
 * on its own or sharing the line of a note, the status or the page index.
 */
const holdsRowWithValue = (line: Table.Line): boolean => {
  const besides = { ...line, cells: PageFooter.cellsBesideFooterText(line) }
  return (
    isRowLine(besides) && besides.cells.some((cell) => VALUE_COLUMNS.has(Column.fromCell(cell)))
  )
}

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
    Match.when(holdsRowWithValue, () => ROW_WITH_VALUE),
    Match.when(PageFooter.isNote, () => FOOTER_NOTE),
    Match.when(
      (printed) => Option.isSome(PageFooter.pageIndexFromLines([printed])),
      () => PAGE_NUMBER
    ),
    Match.when(
      (printed) => PageFooter.statusFromLines([printed]) !== '',
      () => STATUS_LINE
    ),
    Match.when(isRowLine, () => NAME_COLUMN_TEXT),
    Match.orElse(() => OTHER_TEXT)
  )

/** A page that prints a `Lab No`: where it sits among such pages, and the page index its footer prints. */
interface LabNumberPage {
  readonly position: number
  readonly labNumber: Report.Type['labNo']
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

/** The words a lab number is counted under, by its pages and the page numbers they print. */
const PRINTED_ONCE = 'once, in order'
const PAGE_NUMBERS_MISSING = 'some page without a page number'
const APART_OR_OUT_OF_ORDER = 'once, apart or out of order'
const PAGE_REPEATED = 'a page number more than once'

/** Whether one lab number's pages follow one another among the pages that print a `Lab No`, their page numbers rising. */
const isTogetherInOrder = (
  pages: Arr.NonEmptyReadonlyArray<LabNumberPage>,
  indices: readonly number[]
): boolean => {
  const first = Arr.headNonEmpty(pages).position
  return (
    pages.every(({ position }, offset) => position === first + offset) &&
    indices.every((index, offset) => index === indices.toSorted((a, b) => a - b)[offset])
  )
}

/** The word one lab number is counted under. */
const labNumberWordOf = (pages: Arr.NonEmptyReadonlyArray<LabNumberPage>): string => {
  const indices = Arr.getSomes(pages.map(({ printedIndex }) => printedIndex))
  if (new Set(indices).size < indices.length) return PAGE_REPEATED
  if (pages.length > 1 && indices.length < pages.length) return PAGE_NUMBERS_MISSING
  return isTogetherInOrder(pages, indices) ? PRINTED_ONCE : APART_OR_OUT_OF_ORDER
}

/** About the page's layout. */
const layoutQuestions: readonly LifeLabsQuestion[] = [
  // `document/column.ts` sorts a run into a column by fixed x positions.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/cells-sit-inside-their-columns',
      asks: 'Does each run the grid reads by its column start well inside it, and if not, which column is it nearly in?',
      tells:
        'One nearly in another column may be a result in the range column, a unit in the result, or a test name read as a group heading. The runs of a comment after its first are left out: no column is read from them.',
      expecting: {
        only: [WELL_INSIDE, READ_ALIKE],
        reviewerNote:
          'Some text of this report is printed between two columns and may be read in the wrong one, so check its results against the PDF.',
      },
    }),
    ({ pages }) =>
      DecodeDiagnosticQuestion.countByWord(
        pages.flatMap(({ body }) => body.flatMap(Grid.placedCellsOf)),
        columnPlacementWordOf
      )
  ),
  // `document/page-header.ts` finds a field by its label as a run of its own.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/header-labels-are-found',
      asks: 'Does each page print each header label every report has something for, as a run of its own?',
      tells:
        'A label missing, reworded or split reads as an empty field; without `Lab No:` the page is skipped.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote:
          'Some details at the top of this report could not be found, such as its dates or who ordered it.',
      },
    }),
    ({ pages }) =>
      DecodeDiagnosticQuestion.countYesOrNo(pages.flatMap(labelsFoundOn), (isFound) => isFound)
  ),
  // `document/page-header.ts` runs a value on until the next label it knows.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/header-labels-are-known',
      asks: 'Is each run at the header’s label columns that ends in a colon a label the parser knows?',
      tells:
        'An unknown label and its value are appended to the field before it on the line, or dropped when none is.',
      expecting: { only: [DecodeDiagnosticQuestion.YES] },
    }),
    ({ pages }) =>
      DecodeDiagnosticQuestion.countYesOrNo(pages.flatMap(labelCellsOf), PageHeader.isLabel)
  ),
  // `document/page-parts.ts` reads a page with no `Test`, `Flag` and `Result` heading as all header.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/pages-have-a-grid',
      asks: 'Does each page print the heading of the results grid?',
      tells: 'No row is read from a page without it.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote:
          'The importer found no table of results on a page of this report, so any results on it are missing.',
      },
    }),
    ({ pages }) => DecodeDiagnosticQuestion.countYesOrNo(pages, ({ hasGrid }) => hasGrid)
  ),
  // `document/page-parts.ts` takes everything from y 715 down as the footer.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/footer-lines',
      asks: 'What is each line at or below the footer line?',
      tells:
        'Everything there is dropped but the status: a name and a value may be a result, or a sentence printed at the name column in several runs. Other text may be a result’s comment.',
      expecting: {
        only: [FOOTER_NOTE, PAGE_NUMBER, STATUS_LINE, NAME_COLUMN_TEXT, OTHER_TEXT],
        reviewerNote: 'Results near the bottom of a page of this report may be missing.',
      },
    }),
    ({ pages }) =>
      DecodeDiagnosticQuestion.countByWord(
        pages.flatMap(({ footerLines }) => footerLines),
        footerLineWordOf
      )
  ),
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/page-sizes',
      asks: 'What size is each page?',
      tells:
        'Whether the columns and the footer line, at fixed distances from the left and top of the page, suit the paper: they were measured taking it to be US Letter, 612 × 792 points.',
    }),
    ({ pages }) => DecodeDiagnosticQuestion.countByWord(pages, pageSizeWordOf)
  ),
  // `document/grid.ts` makes a row of any line whose leftmost cell is in the name column.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/rows-hold-something',
      asks: 'Does each row have a result, a flag, a range or a comment?',
      tells:
        'A row with none is a test name that wrapped, or a note printed at the name column, read as a result.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote:
          'Some lines of this report were read as results but hold no value; they may be notes or the second line of a long test name.',
      },
    }),
    ({ reports }) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        rowsOf(reports),
        ({ result, flag, referenceRange, comments }) =>
          result !== '' || flag !== '' || referenceRange !== '' || comments.length > 0
      )
  ),
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/header-labels',
      asks: 'Which labels does each page’s header print?',
      tells:
        'How often each label the parser knows is printed, and how many runs at its label columns end in a colon but are no label it knows, counted under `unknown label` without their text.',
    }),
    ({ pages }) =>
      DecodeDiagnosticQuestion.countByWord(pages.flatMap(labelCellsOf), (cell) =>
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

/**
 * The flags an answer shows. A list and not a shape: a long test name can
 * reach the flag column, and `HIV` has the shape of a flag.
 */
const SHOWN_FLAGS: ReadonlySet<string> = new Set(['HI', 'LO', 'H', 'L', 'HH', 'LL', 'ABN'])

/** The word a printed flag is counted under: itself when {@link SHOWN_FLAGS} names it, else `other`. */
const flagWordOf = (flag: string): string => (SHOWN_FLAGS.has(flag) ? flag : CopiedName.OTHER)

/** The status line of a report printed as one word and `RESULTS`: `FINAL RESULTS`, `PARTIAL RESULTS`. */
const ONE_WORD_STATUS = /^([A-Z]+) RESULTS$/

/**
 * The word a report's status line is counted under: `none` when it prints
 * none, the line itself when it is one of `PageFooter.REPORT_STATUS_WORDS`
 * and `RESULTS`, else `other`. A list and not a shape: a test's name printed
 * in the footer, such as `HIV RESULTS`, can be read as the status.
 */
const statusLineWordOf = (status: string): string =>
  Match.value(status).pipe(
    Match.when('', () => 'none'),
    Match.orElse((printed) =>
      pipe(
        Option.fromNullable(ONE_WORD_STATUS.exec(printed)?.[1]),
        Option.filter((word) => PageFooter.REPORT_STATUS_WORDS.includes(word)),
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

/** A birth date beside the health card number it is printed with, the number as the import keys a patient by it. */
interface CardBirthDate {
  readonly cardNumber: string
  readonly dateOfBirth: string
}

/** The health card number and birth date of each report that prints both, the number read by the province's rule: only Ontario's drops a version code. */
const cardBirthDatesOf = ({ reports, healthCardProvince }: Read): readonly CardBirthDate[] => {
  const readCard = Schema.decodeOption(HealthCardIdentifier.FromPrinted(healthCardProvince))
  return Arr.filterMap(
    reports.filter(({ patient }) => patient.dateOfBirth !== ''),
    ({ patient: { healthCardNumber, dateOfBirth } }) =>
      Option.map(readCard(healthCardNumber), ({ value }) => ({ cardNumber: value, dateOfBirth }))
  )
}

/** The birth dates printed under each health card number, of the reports that print both. */
const birthDatesByCard = (read: Read): readonly ReadonlySet<string>[] =>
  Object.values(Arr.groupBy(cardBirthDatesOf(read), ({ cardNumber }) => cardNumber)).map(
    (sharing) => new Set(sharing.map(({ dateOfBirth }) => dateOfBirth))
  )

/** Whether the name and birth date that tell apart the patients with no health card number are both there. */
const hasNameAndBirthDate = ({ patient }: Report.Type): boolean =>
  patient.name !== '' && Option.isSome(parsePrintedDate(patient.dateOfBirth))

/** What a page's header prints beside `Patient ID:` and `Lab No:`. */
interface PrintedIds {
  readonly patientId: string
  readonly labNumber: string
}

/** The ids of each page that prints both. */
const printedIdsOf = (pages: readonly PageParts.Type[]): readonly PrintedIds[] =>
  pages
    .map(({ header }) => ({
      patientId: PageHeader.get(header, 'Patient ID:'),
      labNumber: PageHeader.get(header, 'Lab No:'),
    }))
    .filter(({ patientId, labNumber }) => patientId !== '' && labNumber !== '')

/** Whether a page's `Patient ID` is its `Lab No`, hyphens aside. */
const isLabNumberAgain = ({ patientId, labNumber }: PrintedIds): boolean =>
  patientId.replaceAll('-', '') === labNumber.replaceAll('-', '')

/** About what the printed text means. */
const meaningQuestions: readonly LifeLabsQuestion[] = [
  // `fhir/dates.ts` reads `Mon D YYYY[ HH:MM]` and drops anything else.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/header-dates-parse',
      asks: 'Is each date in the header printed as `Mon D YYYY`, with a 24-hour time or none?',
      tells: 'Any other leaves out the collection date, the reported date or the birth date.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote: 'A date on this report could not be read and is left out.',
      },
    }),
    ({ reports }) =>
      DecodeDiagnosticQuestion.countYesOrNo(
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
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/collection-dates-match-the-header',
      asks: 'Does each `Collection Date` row state the header’s date of service?',
      tells: 'Results collected on another day carry the header’s date.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote:
          'This report prints a collection date that is not its date of service; the importer dates every result by the date of service.',
      },
    }),
    ({ reports }) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        reports.flatMap(collectionDatesOf),
        ({ dateOfService, collected }) => collected === dateOfService
      )
  ),
  // `models/report.ts` makes one report of every page with one lab number.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/lab-numbers-are-printed-once',
      asks: 'Are each lab number’s pages printed once, together and in order, by the page numbers their footers print?',
      tells:
        'A page number printed twice is a second copy or version of the report in one file, merged with its rows doubled. A copy whose footers print no page number cannot be told.',
      expecting: {
        only: [PRINTED_ONCE, PAGE_NUMBERS_MISSING, APART_OR_OUT_OF_ORDER],
        reviewerNote:
          'This file prints the same page number of a report more than once, so some of its results may be listed twice.',
      },
    }),
    ({ pages }) =>
      DecodeDiagnosticQuestion.countByWord(
        Object.values(Arr.groupBy(labNumberPagesOf(pages), ({ labNumber }) => labNumber)),
        labNumberWordOf
      )
  ),
  // `fhir/wire/shared.ts` reads a status starting `FINAL` as final and any other as unknown.
  // No reviewer note: `unknown` is a status R4 has, so such a report imports as it is.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/reports-are-final',
      asks: 'Does each report have a status line starting with `FINAL`?',
      tells: 'Any other report, and every result in it, has the status `unknown`.',
      expecting: { only: [DecodeDiagnosticQuestion.YES] },
    }),
    ({ reports }) =>
      DecodeDiagnosticQuestion.countYesOrNo(reports, (report) => reportStatus(report) === 'final')
  ),
  // `fhir/to-fhir.ts` tells apart patients with no health card number by printed name and birth date.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/patients-are-identified',
      asks: 'Does each report print a health card number?',
      tells:
        'Patients without one are told apart by printed name and birth date, so two people whose details are blank or masked alike, or of one name with no birth date printed, become one, and a person with one on some reports only becomes two.',
      expecting: { only: [DecodeDiagnosticQuestion.YES] },
    }),
    ({ reports }) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        reports,
        ({ patient }) => patient.healthCardNumber !== ''
      )
  ),
  // `fhir/to-fhir.ts` tells apart patients with no card by whatever of the two is printed, even neither.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/patients-without-a-card-have-name-and-birth-date',
      asks: 'Does each report with no health card number print a name and a birth date that reads?',
      tells:
        'Where not, every report alike in what it does print is one patient, whoever it is about.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote:
          'A report here prints no health card number and is missing a name or a birth date, so one patient may hold the results of more than one person.',
      },
    }),
    ({ reports }) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        reports.filter(({ patient }) => patient.healthCardNumber === ''),
        hasNameAndBirthDate
      )
  ),
  // `fhir/to-fhir.ts` writes one Patient for every report with one health card number.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/cards-have-one-birth-date',
      asks: 'Do the reports with one health card number all print one birth date?',
      tells: 'Where not, a shared or misprinted card makes one patient of two people.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote:
          'This file prints more than one birth date under one health card number, so one patient may hold the results of more than one person.',
      },
    }),
    (read) =>
      DecodeDiagnosticQuestion.countYesOrNo(birthDatesByCard(read), ({ size }) => size === 1)
  ),
  // `models/patient.ts` leaves the `Patient ID` out as the `Lab No` printed again.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/patient-id-is-the-lab-number',
      asks: 'Is each page’s `Patient ID` its `Lab No`, hyphens aside?',
      tells: 'Any other may number the patient after all, and the import leaves it out.',
      expecting: { only: [DecodeDiagnosticQuestion.YES] },
    }),
    ({ pages }) => DecodeDiagnosticQuestion.countYesOrNo(printedIdsOf(pages), isLabNumberAgain)
  ),
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/flag-words',
      asks: 'Which flags are printed?',
      tells:
        'The flags beyond `HI` and `LO`. Only flags on a list written in code are shown; anything else in the flag column is counted under `other`.',
    }),
    ({ reports }) =>
      DecodeDiagnosticQuestion.countByWord(
        rowsOf(reports).filter(({ flag }) => flag !== ''),
        ({ flag }) => flagWordOf(flag)
      )
  ),
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/status-lines',
      asks: 'Which status lines are printed?',
      tells:
        'Whether partial and amended reports occur, and how they are worded. A line of more than one word before `RESULTS` is counted under `other`.',
    }),
    ({ reports }) =>
      DecodeDiagnosticQuestion.countByWord(reports, ({ status }) => statusLineWordOf(status))
  ),
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/units-the-table-lists',
      asks: 'How many printed units does the unit table list, and how many does it not?',
      tells:
        'How many rows with a unit have one with no UCUM code. Spellings are not shown: the unit column can hold other text.',
    }),
    ({ reports }) =>
      DecodeDiagnosticQuestion.countByWord(
        rowsOf(reports).filter(({ unit }) => unit !== ''),
        ({ unit }) => unitWordOf(unit)
      )
  ),
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'lifelabs/rows-by-kind-of-result',
      asks: 'What is each row’s result: a number, a date, other text, or nothing?',
      tells:
        'How many rows are not results at all, such as `Collection Date`, and how many results the grammar reads as text.',
    }),
    ({ reports }) =>
      DecodeDiagnosticQuestion.countByWord(rowsOf(reports), ({ result }) => resultKindOf(result))
  ),
]

/** Every LifeLabs question: the page's layout, then what the printed text means. */
const questions: readonly LifeLabsQuestion[] = [...layoutQuestions, ...meaningQuestions]

/** Every LifeLabs question asked of `read`. */
const ask = (read: Read): readonly DecodeDiagnosticQuestion.Answered[] =>
  questions.map((question) => DecodeDiagnosticQuestion.ask(question, read))

export { ask, questions }
export type { LifeLabsQuestion, Read }
