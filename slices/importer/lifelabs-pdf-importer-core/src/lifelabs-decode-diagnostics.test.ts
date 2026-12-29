import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import type { Document, Page, Run } from '@wildflowerhealthio/positioned-text'
import { DateTime, Effect, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { decodeLifeLabsPdfDocument } from './decode.ts'
import * as PageHeader from './document/page-header.ts'
import * as LifeLabsDecodeDiagnostics from './lifelabs-decode-diagnostics.ts'
import * as LabNumber from './models/lab-number.ts'
import { arbitrary as reportArbitrary } from './models/report-arbitrary.ts'
import * as Report from './models/report.ts'
import type * as TestTableRow from './models/test-table-row.ts'
import { makeLifeLabsPdfSettings } from './settings.ts'
import { layoutDocument, layoutReport } from './test-helpers.ts'

/**
 * Each question is asked of a document `layoutDocument` prints and the
 * reports the parser reads off it, as the decode asks it: the sample as
 * printed answers as expected, and one change to the print or the report
 * answers otherwise.
 */

const SETTINGS = makeLifeLabsPdfSettings({
  timeZone: DateTime.zoneUnsafeMakeNamed('America/Toronto'),
  healthCardProvince: 'ON',
})

/** A result row with nothing but its name: the base each test row is spelled from. */
const row = (name: string, printed: Partial<TestTableRow.Type> = {}): TestTableRow.Type => ({
  name,
  flag: '',
  result: '',
  referenceRange: '',
  unit: '',
  labLicence: '#5687',
  comments: [],
  ...printed,
})

/** A one-page report of three results, every header field printed. */
const sample: Report.Type = {
  labNo: LabNumber.make('2024-JJ6330780'),
  referenceNumber: '',
  referringSiteId: '',
  patient: {
    name: 'OKAFOR, DANA MARIE',
    age: '45 years',
    sex: 'F',
    dateOfBirth: 'Aug 13 1981',
    healthCardNumber: '1234567890 AB',
    phone: '',
  },
  orderedBy: 'HAMILTON-REYES DR. SAM',
  copyTo: [],
  dateOfService: 'Aug 13 2026 13:02',
  reportedOn: 'Aug 14 2026 18:21',
  lab: { addressLines: ['100 International Blvd.'], telephone: '', tollFree: '', fax: '' },
  status: 'FINAL RESULTS',
  pageNumbers: [1],
  sections: [
    {
      name: 'Hematology',
      comments: [],
      groups: [
        {
          name: '',
          rows: [
            row('WBC', { result: '8.0', referenceRange: '4.0 - 11.0', unit: 'x E9/L' }),
            row('Hemoglobin', {
              flag: 'LO',
              result: '118',
              referenceRange: '120 - 160',
              unit: 'g/L',
            }),
            row('Urine Colour', { result: 'YELLOW' }),
          ],
        },
      ],
    },
  ],
}

/** `sample` with `rows` in place of its results. */
const sampleWithRows = (...rows: readonly TestTableRow.Type[]): Report.Type => ({
  ...sample,
  sections: [{ name: 'Hematology', comments: [], groups: [{ name: '', rows }] }],
})

const documentOf = (pages: readonly Page.Type[]): Document.Type => ({
  format: 'wildflower-positioned-text',
  version: 1,
  fileName: 'Reports.pdf',
  pages,
})

/** What the decode holds of `document`: its pages as the parser cuts them, the reports they read to, and Ontario's health cards. */
const readOf = (document: Document.Type): LifeLabsDecodeDiagnostics.Read => {
  const pages = Report.pagePartsOf(document)
  return {
    pages,
    reports: Effect.runSync(Report.tryFromPageParts(pages)).reports,
    healthCardProvince: SETTINGS.healthCardProvince,
  }
}

/** The question `id`. */
const questionOf = (id: string): LifeLabsDecodeDiagnostics.LifeLabsQuestion => {
  const question = LifeLabsDecodeDiagnostics.questions.find((candidate) => candidate.id === id)
  if (question === undefined) throw new Error(`no LifeLabs question ${id}`)
  return question
}

/** The answer the question `id` gives of `document`, as the decode asks it. */
const answerOf = (id: string, document: Document.Type): DecodeDiagnosticQuestion.Answer =>
  questionOf(id).answerOf(readOf(document))

/** The answer the question `id` gives of `reports`, printed. */
const answerOfReports = (
  id: string,
  reports: readonly Report.Type[]
): DecodeDiagnosticQuestion.Answer => answerOf(id, layoutDocument(reports))

const yesAndNo = (yes: number, no: number): DecodeDiagnosticQuestion.Answer =>
  new Map([
    ...(yes > 0 ? [[DecodeDiagnosticQuestion.YES, yes] as const] : []),
    ...(no > 0 ? [[DecodeDiagnosticQuestion.NO, no] as const] : []),
  ])

const NOTHING_LOOKED_AT: DecodeDiagnosticQuestion.Answer = new Map()

/** `pages` with each run `text` prints changed by `change`, or split into several runs. */
const withRun = (
  pages: readonly Page.Type[],
  text: string,
  change: (run: Run.Type) => readonly Run.Type[]
): readonly Page.Type[] =>
  pages.map((page) => ({
    ...page,
    runs: page.runs.flatMap((printed) => (printed.text === text ? change(printed) : [printed])),
  }))

/** `pages` with no run printing `text`. */
const withoutRun = (pages: readonly Page.Type[], text: string): readonly Page.Type[] =>
  withRun(pages, text, () => [])

/** `pages` with `added` printed on the first. */
const withRunsAdded = (
  pages: readonly Page.Type[],
  ...added: readonly Run.Type[]
): readonly Page.Type[] =>
  pages.map((page, index) => (index === 0 ? { ...page, runs: [...page.runs, ...added] } : page))

const runAt = (text: string, x: number, y: number): Run.Type => ({
  text,
  x,
  y,
  width: text.length * 5,
  fontSize: 9.94,
})

/** A page printing `runs` and no results-grid heading. */
const pageWithNoGrid = (pageNumber: number, ...runs: readonly Run.Type[]): Page.Type => ({
  pageNumber,
  width: 612,
  height: 792,
  runs,
})

const samplePages = layoutReport(sample)

describe('lifelabs/cells-sit-inside-their-columns', () => {
  const id = 'lifelabs/cells-sit-inside-their-columns'
  const WELL_INSIDE = 'well inside its column'

  it('counts each run read by its column: one within three points of an edge under the column it is read as and the one it nearly is', () => {
    const resultNearTheRangeColumn = withRun(samplePages, '8.0', (printed) => [
      { ...printed, x: 386 },
    ])
    const nameNearTheGroupColumn = withRun(samplePages, 'WBC', (printed) => [{ ...printed, x: 21 }])

    expect([
      answerOf(id, documentOf(samplePages)),
      answerOf(id, documentOf(resultNearTheRangeColumn)),
      answerOf(id, documentOf(nameNearTheGroupColumn)),
      answerOfReports(id, [{ ...sample, sections: [] }]),
    ]).toEqual([
      new Map([[WELL_INSIDE, 13]]),
      new Map([
        [WELL_INSIDE, 12],
        ['read as range, nearly result', 1],
      ]),
      new Map([
        [WELL_INSIDE, 12],
        ['read as group, nearly name', 1],
      ]),
      NOTHING_LOOKED_AT,
    ])
  })

  it('counts as near one 2.9 points from an edge, not 3.1, and as read alike one the other column would read the same', () => {
    const at = (text: string, x: number): DecodeDiagnosticQuestion.Answer =>
      answerOf(id, documentOf(withRun(samplePages, text, (printed) => [{ ...printed, x }])))
    const headingInTwoRuns = withRunsAdded(
      samplePages,
      runAt('Differential', 14, 230),
      runAt('Count', 246, 230)
    )
    const commentNearTheFlags = withRunsAdded(samplePages, runAt('Fasting', 276, 230))

    expect([
      at('8.0', 382.1),
      at('8.0', 381.9),
      answerOf(id, documentOf(headingInTwoRuns)),
      answerOf(id, documentOf(commentNearTheFlags)),
    ]).toEqual([
      new Map([
        [WELL_INSIDE, 12],
        ['read as result, nearly range', 1],
      ]),
      new Map([[WELL_INSIDE, 13]]),
      new Map([
        [WELL_INSIDE, 14],
        ['near an edge, read the same either side', 1],
      ]),
      new Map([
        [WELL_INSIDE, 13],
        ['near an edge, read the same either side', 1],
      ]),
    ])
  })

  it('leaves out the runs of a comment after its first, which no column is read from', () => {
    const withComment = withRunsAdded(
      samplePages,
      runAt('Follicular:', 283, 230),
      runAt('77-921', 384, 230)
    )

    expect(answerOf(id, documentOf(withComment))).toEqual(new Map([[WELL_INSIDE, 14]]))
  })
})

describe('lifelabs/header-labels-are-found', () => {
  const id = 'lifelabs/header-labels-are-found'

  it('counts each label every report has something for, on each page: yes as a run of its own, no split over runs, run on into its value or not printed', () => {
    const splitLabel = withRun(samplePages, 'Date of Service:', (printed) => [
      { ...printed, text: 'Date of' },
      { ...printed, text: 'Service:', x: printed.x + 40 },
    ])
    const runOnLabel = withRun(samplePages, 'Reported on:', (printed) => [
      { ...printed, text: `Reported on:${sample.reportedOn}` },
    ])
    const missingLabel = withoutRun(samplePages, 'Ordered by:')
    const nobodyCopied = withoutRun(samplePages, 'Copy To:')

    expect([
      answerOf(id, documentOf(samplePages)),
      answerOf(id, documentOf(splitLabel)),
      answerOf(id, documentOf(runOnLabel)),
      answerOf(id, documentOf(missingLabel)),
      answerOf(id, documentOf(nobodyCopied)),
      answerOf(id, documentOf([])),
    ]).toEqual([
      yesAndNo(6, 0),
      yesAndNo(5, 1),
      yesAndNo(5, 1),
      yesAndNo(5, 1),
      yesAndNo(6, 0),
      NOTHING_LOOKED_AT,
    ])
  })
})

describe('lifelabs/header-labels-are-known', () => {
  const id = 'lifelabs/header-labels-are-known'

  it('counts each run at a label column ending in a colon: yes for a label the parser knows, leaving out other runs and pages with no grid', () => {
    const unknownLabel = withRunsAdded(samplePages, runAt('Collection Site:', 213, 126))
    const awayFromTheLabelColumns = withRunsAdded(samplePages, runAt('Note:', 216, 126))
    const noGrid = [
      ...samplePages,
      pageWithNoGrid(2, runAt('Lab No:', 213, 15), runAt('Note:', 0, 30)),
    ]

    expect([
      answerOf(id, documentOf(samplePages)),
      answerOf(id, documentOf(unknownLabel)),
      answerOf(id, documentOf(awayFromTheLabelColumns)),
      answerOf(id, documentOf(noGrid)),
      answerOf(id, documentOf([])),
    ]).toEqual([
      yesAndNo(18, 0),
      yesAndNo(18, 1),
      yesAndNo(18, 0),
      yesAndNo(18, 0),
      NOTHING_LOOKED_AT,
    ])
  })
})

describe('lifelabs/pages-have-a-grid', () => {
  const id = 'lifelabs/pages-have-a-grid'

  it('counts each page: no for one whose grid heading does not read', () => {
    expect([
      answerOf(id, documentOf(samplePages)),
      answerOf(id, documentOf(withoutRun(samplePages, 'Flag'))),
      answerOf(id, documentOf([])),
    ]).toEqual([yesAndNo(1, 0), yesAndNo(0, 1), NOTHING_LOOKED_AT])
  })
})

describe('lifelabs/footer-lines', () => {
  const id = 'lifelabs/footer-lines'

  it('counts each line of the footer band under what it is, only one laid out as a row with a value unexpected', () => {
    const footer = documentOf([
      pageWithNoGrid(
        1,
        runAt('Lab No:', 213, 15),
        runAt(sample.labNo, 250, 13),
        runAt('Lab - 5687: LifeLabs', 14, 716),
        runAt('Page 1 of 1', 269, 728),
        runAt('FINAL RESULTS', 14, 740),
        runAt('This report is confidential.', 28, 752),
        runAt('Printed for the patient', 300, 764)
      ),
    ])
    const rowInTheFooter = documentOf(
      withRunsAdded(samplePages, runAt('Sodium', 28, 716), runAt('140', 283, 716))
    )
    const question = questionOf(id)

    expect({
      footer: answerOf(id, footer),
      row: answerOf(id, rowInTheFooter).get('a name and a value'),
      unexpected: [footer, rowInTheFooter].map((document) =>
        DecodeDiagnosticQuestion.hasUnexpectedAnswer(
          DecodeDiagnosticQuestion.ask(question, readOf(document))
        )
      ),
      noPages: answerOf(id, documentOf([])),
    }).toEqual({
      footer: new Map([
        ['footer note', 1],
        ['page number', 1],
        ['status line', 1],
        ['text at the name column', 1],
        ['other text', 1],
      ]),
      row: 1,
      unexpected: [false, true],
      noPages: NOTHING_LOOKED_AT,
    })
  })
})

describe('lifelabs/footer-lines, sharing a line', () => {
  it('counts a row with any value that shares the line of the status or the page number as a name and a value', () => {
    const footerOf = (...runs: readonly Run.Type[]): DecodeDiagnosticQuestion.Answer =>
      answerOf(
        'lifelabs/footer-lines',
        documentOf([
          pageWithNoGrid(1, runAt('Lab No:', 213, 15), runAt(sample.labNo, 250, 13), ...runs),
        ])
      )
    const pageNumber = [
      runAt('Page', 269, 740),
      runAt('1', 297, 740),
      runAt('of', 312, 740),
      runAt('2', 326, 740),
    ]
    const nameAndValue = new Map([['a name and a value', 1]])

    expect([
      footerOf(...pageNumber, runAt('Sodium', 28, 738), runAt('140', 285, 738)),
      footerOf(runAt('FINAL RESULTS', 14, 740), runAt('Sodium', 28, 738), runAt('HI', 255, 738)),
      footerOf(runAt('Sodium', 28, 738), runAt('135 - 145', 391, 738)),
      footerOf(runAt('Sodium', 28, 738), runAt('mmol/L', 485, 738)),
      footerOf(runAt('DRUG SCREEN RESULTS', 28, 738), runAt('NEGATIVE', 283, 738)),
      footerOf(
        runAt('Lab - 5687: LifeLabs', 14, 716),
        runAt('Sodium', 28, 718),
        runAt('140', 283, 718)
      ),
      footerOf(...pageNumber, runAt('Confidential', 28, 738)),
      footerOf(runAt('Confidential', 28, 738), runAt('Report Page 1 of 2', 269, 738)),
    ]).toEqual([
      ...Array.from({ length: 6 }, () => nameAndValue),
      ...Array.from({ length: 2 }, () => new Map([['page number', 1]])),
    ])
  })

  it('counts a note printed in several runs as a footer note', () => {
    const noteInRuns = pageWithNoGrid(
      1,
      runAt('Lab No:', 213, 15),
      runAt(sample.labNo, 250, 13),
      runAt('Lab - 5687:', 14, 716),
      runAt('LifeLabs, 100 International Blvd.,', 70, 716),
      runAt('Toronto, Ontario.', 290, 716)
    )

    expect(answerOf('lifelabs/footer-lines', documentOf([noteInRuns]))).toEqual(
      new Map([['footer note', 1]])
    )
  })
})

describe('lifelabs/page-sizes', () => {
  const id = 'lifelabs/page-sizes'

  it('counts each page under its size to the nearest point', () => {
    const a4 = samplePages.map((page) => ({ ...page, width: 595.28, height: 841.89 }))

    expect([
      answerOf(id, documentOf([...samplePages, ...a4])),
      answerOf(id, documentOf([])),
    ]).toEqual([
      new Map([
        ['612 × 792 points', 1],
        ['595 × 842 points', 1],
      ]),
      NOTHING_LOOKED_AT,
    ])
  })
})

describe('lifelabs/rows-hold-something', () => {
  const id = 'lifelabs/rows-hold-something'

  it('counts each row: yes with a result, a flag, a range or a comment, no with a name alone', () => {
    const wrappedName = sampleWithRows(
      row('Glomerular Filtration Rate'),
      row('(eGFR)', { result: '100' }),
      row('Hemoglobin', { flag: 'LO' }),
      row('Lipemia', { referenceRange: 'See below' }),
      row('Note', { comments: ['Fasting'] })
    )

    expect([
      answerOfReports(id, [sample]),
      answerOfReports(id, [wrappedName]),
      answerOfReports(id, [sampleWithRows()]),
    ]).toEqual([yesAndNo(3, 0), yesAndNo(4, 1), NOTHING_LOOKED_AT])
  })
})

describe('lifelabs/header-labels', () => {
  const id = 'lifelabs/header-labels'

  it('counts each run at a label column ending in a colon under the label the parser knows, else under unknown label', () => {
    const unknownLabels = withRunsAdded(
      samplePages,
      runAt('Specimen:', 213, 126),
      runAt('Collection Site:', 300, 126)
    )

    expect([answerOf(id, documentOf(unknownLabels)), answerOf(id, documentOf([]))]).toEqual([
      new Map([
        ...[...PageHeader.LABELS].map((label): readonly [string, number] => [label, 1]),
        ['unknown label', 1],
      ]),
      NOTHING_LOOKED_AT,
    ])
  })
})

describe('lifelabs/header-dates-parse', () => {
  const id = 'lifelabs/header-dates-parse'

  it('counts each printed header date: no for a masked one or another shape, nothing for none printed', () => {
    const masked = { ...sample, patient: { ...sample.patient, dateOfBirth: 'Xxx 00 0000' } }
    const otherShape = { ...sample, reportedOn: '2026-08-14 18:21' }
    const noDates = {
      ...sample,
      dateOfService: '',
      reportedOn: '',
      patient: { ...sample.patient, dateOfBirth: '' },
    }

    expect([
      answerOfReports(id, [sample]),
      answerOfReports(id, [masked]),
      answerOfReports(id, [otherShape]),
      answerOfReports(id, [noDates]),
    ]).toEqual([yesAndNo(3, 0), yesAndNo(2, 1), yesAndNo(2, 1), NOTHING_LOOKED_AT])
  })
})

describe('lifelabs/collection-dates-match-the-header', () => {
  const id = 'lifelabs/collection-dates-match-the-header'

  it('counts each Collection Date row printing a date, by its date part: yes on the day of service in either printed shape, no on another day', () => {
    const collected = (...results: readonly string[]): Report.Type =>
      sampleWithRows(...results.map((result) => row('Collection Date', { result })))

    expect([
      answerOfReports(id, [collected('13-AUG-2026', '13-AUG-2026 08:15', 'Aug 13 2026 08:15')]),
      answerOfReports(id, [collected('13-AUG-2026', '12-AUG-2026', 'pending')]),
      answerOfReports(id, [sample]),
      answerOfReports(id, [{ ...collected('13-AUG-2026'), dateOfService: 'Xxx 00 0000 00:00' }]),
    ]).toEqual([yesAndNo(3, 0), yesAndNo(1, 1), NOTHING_LOOKED_AT, NOTHING_LOOKED_AT])
  })
})

describe('lifelabs/lab-numbers-are-printed-once', () => {
  const id = 'lifelabs/lab-numbers-are-printed-once'
  const other = { ...sample, labNo: LabNumber.make('2024-JJ0000001') }
  const longReport = sampleWithRows(
    ...Array.from({ length: 60 }, (_, index) => row(`Analyte ${index}`, { result: String(index) }))
  )
  const twoPages = layoutReport(longReport)
  const [first, second] = twoPages
  const [otherPage] = layoutReport(other, { firstPageNumber: 2 })
  if (first === undefined || second === undefined || otherPage === undefined) {
    throw new Error('the long report prints on two pages, the other on one')
  }

  it('counts each lab number: in order when its pages follow one another among the pages printing a Lab No, their page numbers rising, else by what is off', () => {
    const pageWithoutLabNo = withoutRun([otherPage], other.labNo)
    const footerIndexMissing = [first, ...withoutRun([second], 'Page')]

    expect([
      answerOf(id, layoutDocument([sample, other])),
      answerOf(id, documentOf(twoPages)),
      answerOf(id, documentOf([first, ...pageWithoutLabNo, { ...second, pageNumber: 3 }])),
      answerOf(id, documentOf(footerIndexMissing)),
      answerOf(id, documentOf([second])),
      answerOf(id, documentOf([])),
    ]).toEqual([
      new Map([['once, in order', 2]]),
      new Map([['once, in order', 1]]),
      new Map([['once, in order', 1]]),
      new Map([['some page without a page number', 1]]),
      new Map([['once, in order', 1]]),
      NOTHING_LOOKED_AT,
    ])
  })

  it('counts a lab number that prints a page number twice as repeated, and one only apart or out of order as printed once', () => {
    const printedTwice = [...twoPages, ...layoutReport(longReport, { firstPageNumber: 3 })]

    expect([
      answerOf(id, documentOf(printedTwice)),
      answerOf(id, layoutDocument([sample, sample])),
      answerOf(id, layoutDocument([sample, other, sample])),
      answerOf(id, documentOf([first, otherPage, { ...second, pageNumber: 3 }])),
      answerOf(
        id,
        documentOf([
          { ...second, pageNumber: 1 },
          { ...first, pageNumber: 2 },
        ])
      ),
    ]).toEqual([
      new Map([['a page number more than once', 1]]),
      new Map([['a page number more than once', 1]]),
      new Map([
        ['a page number more than once', 1],
        ['once, in order', 1],
      ]),
      new Map([
        ['once, apart or out of order', 1],
        ['once, in order', 1],
      ]),
      new Map([['once, apart or out of order', 1]]),
    ])
  })
})

describe('lifelabs/reports-are-final', () => {
  const id = 'lifelabs/reports-are-final'

  it('counts each report: yes for a status line starting with FINAL, and tells the reviewer nothing of its own', () => {
    const partial = {
      ...sample,
      labNo: LabNumber.make('2024-JJ0000001'),
      status: 'PARTIAL RESULTS',
    }
    const none = { ...sample, labNo: LabNumber.make('2024-JJ0000002'), status: '' }

    expect({
      answers: [
        answerOfReports(id, [sample]),
        answerOfReports(id, [sample, partial, none]),
        answerOfReports(id, []),
      ],
      reviewerNote: Option.flatMap(questionOf(id).expectation, ({ reviewerNote }) => reviewerNote),
    }).toEqual({
      answers: [yesAndNo(1, 0), yesAndNo(1, 2), NOTHING_LOOKED_AT],
      reviewerNote: Option.none(),
    })
  })
})

describe('lifelabs/patients-are-identified', () => {
  const id = 'lifelabs/patients-are-identified'

  it('counts each report: yes printing a health card number', () => {
    const noCard = {
      ...sample,
      labNo: LabNumber.make('2024-JJ0000002'),
      patient: { ...sample.patient, healthCardNumber: '' },
    }

    expect([
      answerOfReports(id, [sample, noCard]),
      answerOfReports(id, [noCard]),
      answerOfReports(id, []),
    ]).toEqual([yesAndNo(1, 1), yesAndNo(0, 1), NOTHING_LOOKED_AT])
  })
})

describe('lifelabs/cards-have-one-birth-date', () => {
  const id = 'lifelabs/cards-have-one-birth-date'

  it('counts each health card number: no when its reports print two birth dates, a reissued card being one number', () => {
    const reportsOf = (
      ...patients: readonly Partial<Report.Type['patient']>[]
    ): readonly Report.Type[] =>
      patients.map((patient, index) => ({
        ...sample,
        labNo: LabNumber.make(`2024-JJ000000${index}`),
        patient: { ...sample.patient, ...patient },
      }))
    const reissued = '1234-567-890 CD'

    expect([
      answerOfReports(id, reportsOf({}, { healthCardNumber: reissued })),
      answerOfReports(id, reportsOf({}, { healthCardNumber: reissued, dateOfBirth: 'May 2 1960' })),
      answerOfReports(
        id,
        reportsOf({}, { healthCardNumber: '9876543210', dateOfBirth: 'May 2 1960' })
      ),
      answerOfReports(id, reportsOf({}, { dateOfBirth: '' })),
      answerOfReports(id, reportsOf({ healthCardNumber: '' })),
    ]).toEqual([yesAndNo(1, 0), yesAndNo(0, 1), yesAndNo(2, 0), yesAndNo(1, 0), NOTHING_LOOKED_AT])
  })

  it('reads the number as the import does: trailing letters are a version code in Ontario, part of the number elsewhere', () => {
    const read = readOf(
      layoutDocument([
        { ...sample, patient: { ...sample.patient, healthCardNumber: '1234567890 AB' } },
        {
          ...sample,
          labNo: LabNumber.make('2024-JJ0000001'),
          patient: {
            ...sample.patient,
            healthCardNumber: '1234567890 CD',
            dateOfBirth: 'May 2 1960',
          },
        },
      ])
    )

    expect([
      questionOf(id).answerOf({ ...read, healthCardProvince: 'ON' }),
      questionOf(id).answerOf({ ...read, healthCardProvince: 'Other' }),
    ]).toEqual([yesAndNo(0, 1), yesAndNo(2, 0)])
  })
})

describe('lifelabs/patients-without-a-card-have-name-and-birth-date', () => {
  const id = 'lifelabs/patients-without-a-card-have-name-and-birth-date'

  it('counts each report with no health card number: no when its name is missing or its birth date is missing or masked', () => {
    const withoutCard = (patient: Partial<Report.Type['patient']>): Report.Type => ({
      ...sample,
      patient: { ...sample.patient, healthCardNumber: '', ...patient },
    })

    expect([
      answerOfReports(id, [withoutCard({})]),
      answerOfReports(id, [withoutCard({ name: '' })]),
      answerOfReports(id, [withoutCard({ dateOfBirth: '' })]),
      answerOfReports(id, [withoutCard({ dateOfBirth: 'Xxx 00 0000' })]),
      answerOfReports(id, [sample]),
    ]).toEqual([yesAndNo(1, 0), yesAndNo(0, 1), yesAndNo(0, 1), yesAndNo(0, 1), NOTHING_LOOKED_AT])
  })
})

describe('lifelabs/patient-id-is-the-lab-number', () => {
  const id = 'lifelabs/patient-id-is-the-lab-number'
  const PRINTED = '2024JJ6330780'

  it('counts each page printing both: yes for the lab number with its hyphen or without, no for another number', () => {
    const printing = (text: string): Document.Type =>
      documentOf(withRun(samplePages, PRINTED, (printed) => [{ ...printed, text }]))

    expect([
      answerOf(id, documentOf(samplePages)),
      answerOf(id, printing('2024-JJ6330780')),
      answerOf(id, printing('P-77')),
      answerOf(id, documentOf(withoutRun(samplePages, PRINTED))),
      answerOf(id, documentOf([])),
    ]).toEqual([
      yesAndNo(1, 0),
      yesAndNo(1, 0),
      yesAndNo(0, 1),
      NOTHING_LOOKED_AT,
      NOTHING_LOOKED_AT,
    ])
  })
})

describe('lifelabs/flag-words', () => {
  const id = 'lifelabs/flag-words'

  it('counts each printed flag under itself when it is on the list, else under other, a short test name included', () => {
    const flagged = sampleWithRows(
      ...['HI', 'HI', 'LO', '**', 'Smith', 'HIV'].map((flag, index) =>
        row(`Test ${index}`, { flag, result: '1' })
      )
    )

    expect([
      answerOfReports(id, [flagged]),
      answerOfReports(id, [sampleWithRows(row('A'))]),
    ]).toEqual([
      new Map([
        ['HI', 2],
        ['LO', 1],
        ['other', 3],
      ]),
      NOTHING_LOOKED_AT,
    ])
  })
})

describe('lifelabs/status-lines', () => {
  const id = 'lifelabs/status-lines'

  it('counts each report under its status line when it is one known status word and RESULTS, none when it prints none, else other, a test name included', () => {
    const reports = [
      'FINAL RESULTS',
      'PARTIAL RESULTS',
      'AMENDED FINAL RESULTS',
      '',
      'HIV RESULTS',
    ].map((status, index) => ({
      ...sample,
      labNo: LabNumber.make(`2024-JJ000000${index}`),
      status,
    }))

    expect([answerOfReports(id, reports), answerOfReports(id, [])]).toEqual([
      new Map([
        ['FINAL RESULTS', 1],
        ['PARTIAL RESULTS', 1],
        ['other', 2],
        ['none', 1],
      ]),
      NOTHING_LOOKED_AT,
    ])
  })
})

describe('lifelabs/units-the-table-lists', () => {
  const id = 'lifelabs/units-the-table-lists'

  it('counts each printed unit as listed when the unit table gives it a code, else not listed, showing no spelling', () => {
    const units = sampleWithRows(
      ...['x E9/L', 'g/L', 'hours', 'mEq/L'].map((unit, index) =>
        row(`Test ${index}`, { result: '1', unit })
      )
    )

    expect([answerOfReports(id, [units]), answerOfReports(id, [sampleWithRows(row('A'))])]).toEqual(
      [
        new Map([
          ['listed', 2],
          ['not listed', 2],
        ]),
        NOTHING_LOOKED_AT,
      ]
    )
  })
})

describe('lifelabs/rows-by-kind-of-result', () => {
  const id = 'lifelabs/rows-by-kind-of-result'

  it('counts each row under what its result reads as: a number, a date, other text or nothing', () => {
    const kinds = sampleWithRows(
      ...['8.0', '<0.1', '04-SEP-2024', 'NEGATIVE', '08:11', ''].map((result, index) =>
        row(`Test ${index}`, { result, referenceRange: 'See below' })
      )
    )

    expect([answerOfReports(id, [kinds]), answerOfReports(id, [sampleWithRows()])]).toEqual([
      new Map([
        ['number', 2],
        ['date', 1],
        ['other text', 2],
        ['nothing', 1],
      ]),
      NOTHING_LOOKED_AT,
    ])
  })
})

describe('LifeLabsDecodeDiagnostics.ask', () => {
  it('property: a report as the print lays it out answers every layout question as expected', () => {
    const layoutIds = [
      'lifelabs/cells-sit-inside-their-columns',
      'lifelabs/header-labels-are-found',
      'lifelabs/header-labels-are-known',
      'lifelabs/pages-have-a-grid',
      'lifelabs/footer-lines',
      'lifelabs/lab-numbers-are-printed-once',
    ]
    fc.assert(
      fc.property(
        fc.uniqueArray(reportArbitrary, {
          minLength: 1,
          maxLength: 2,
          selector: ({ labNo }) => labNo,
        }),
        (reports) => {
          const answered = LifeLabsDecodeDiagnostics.ask(readOf(layoutDocument(reports)))

          expect(
            answered
              .filter(({ id }) => layoutIds.includes(id))
              .filter(DecodeDiagnosticQuestion.hasUnexpectedAnswer)
              .map(({ id }) => id)
          ).toEqual([])
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('copies no name, test name, result, comment or clinician from the report into any answer, whatever column it lands in', () => {
    const distinctive: Report.Type = {
      ...sample,
      patient: { ...sample.patient, name: 'Quillfeather' },
      orderedBy: 'Casimir',
      sections: [
        {
          name: 'Hematology',
          comments: [],
          groups: [
            {
              name: '',
              rows: [
                row('Zephyrine', { result: 'Odalys', comments: ['Vanterpool'] }),
                row('Assay', { flag: 'Gladeview', result: '1', unit: 'Kemptville' }),
              ],
            },
          ],
        },
      ],
    }
    const pages = [
      ...withRunsAdded(layoutReport(distinctive), runAt('Abernathy:', 0, 126)),
      pageWithNoGrid(
        2,
        runAt('Lab No:', 213, 15),
        runAt(sample.labNo, 250, 13),
        runAt('Temperance:', 0, 30)
      ),
    ]

    const words = LifeLabsDecodeDiagnostics.ask(readOf(documentOf(pages))).flatMap(({ answer }) => [
      ...answer.keys(),
    ])

    expect({
      hasWords: words.length > 0,
      hasOther: words.includes('other'),
      copied: words.filter((word) =>
        /quillfeather|casimir|zephyrine|odalys|vanterpool|gladeview|kemptville|abernathy|temperance/i.test(
          word
        )
      ),
    }).toEqual({ hasWords: true, hasOther: true, copied: [] })
  })

  it('is what the decode gives as the file set’s answered questions', () => {
    const document = layoutDocument([sample])

    const decoded = Effect.runSync(decodeLifeLabsPdfDocument(document, SETTINGS))

    expect(decoded.answeredDecodeDiagnosticQuestions).toEqual(
      LifeLabsDecodeDiagnostics.ask(readOf(document))
    )
  })
})
