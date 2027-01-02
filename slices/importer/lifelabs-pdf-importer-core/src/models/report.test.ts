import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import type { Document, Page, Run } from '@wildflowerhealthio/positioned-text'
import { Effect, FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { layoutDocument, layoutReport } from '../test-helpers.ts'
import * as LabNumber from './lab-number.ts'
import { arbitrary as reportArbitrary } from './report-arbitrary.ts'
import * as Report from './report.ts'

/**
 * The dialect is pinned as the inverse of the printed layout: any report the
 * print can carry, laid out and parsed back, is the same report. The example
 * tests below then document the layout facts the property leans on — the
 * page break inside a section, the shared footer line, the pages of one lab
 * number printed apart, the page that prints no lab number — and the
 * one failure: a document that isn't a LifeLabs report at all.
 */

const document = (pages: Document.Type['pages']): Document.Type => ({
  format: 'wildflower-positioned-text',
  version: 1,
  fileName: 'Reports.pdf',
  pages,
})

/** Run the parse of a recognized document, surfacing the reports and the pages skipped. */
const read = (doc: Document.Type): Report.DocumentReports =>
  Effect.runSync(Report.tryFromDocument(doc))

/** Run the parse of a recognized document, surfacing the reports. */
const run = (doc: Document.Type): readonly Report.Type[] => read(doc).reports

/** `page` with the `Lab No` value `labNo` left unprinted. */
const withoutLabNo = (page: Page.Type, labNo: string): Page.Type => ({
  ...page,
  runs: page.runs.filter((printed) => printed.text !== labNo),
})

/** A report with everything filled in, for the example tests. */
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
    phone: '(416) 555-0100',
  },
  orderedBy: 'HAMILTON-REYES DR. SAM',
  copyTo: ['NGUYEN DR. LEE'],
  dateOfService: 'Aug 13 2026 13:02',
  reportedOn: 'Aug 14 2026 18:21',
  lab: {
    addressLines: ['100 International Blvd.', 'Toronto, Ontario', 'Canada M9W 6J6'],
    telephone: '(416) 849-3637',
    tollFree: '(877) 849-3637',
    fax: '(905) 795-9891',
  },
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
            {
              name: 'WBC',
              flag: '',
              result: '8.0',
              referenceRange: '4.0 - 11.0',
              unit: 'x E9/L',
              labLicence: '#5687',
              comments: [],
            },
            {
              name: 'Hemoglobin',
              flag: 'LO',
              result: '118',
              referenceRange: '120- 160',
              unit: 'g/L',
              labLicence: '#5687',
              comments: [],
            },
          ],
        },
        {
          name: 'Differential',
          rows: [
            {
              name: 'Neutrophils',
              flag: '',
              result: '5.5',
              referenceRange: '2.0 - 7.5',
              unit: 'x E9/L',
              labLicence: '#5687',
              comments: [],
            },
          ],
        },
      ],
    },
    {
      name: 'General Chemistry',
      comments: [],
      groups: [
        {
          name: '',
          rows: [
            {
              name: 'Glomerular Filtration Rate (eGFR)',
              flag: '',
              result: '100',
              referenceRange: 'See below',
              unit: '',
              labLicence: '#5687',
              comments: [
                'Results rule out CKD stage 3-5.',
                'Reference interval: =>60 mL/min/1.73m2',
              ],
            },
          ],
        },
      ],
    },
  ],
}

/** The parsed report with `pageNumbers` set aside — the layout decides those. */
const withoutPages = (report: Report.Type): Omit<Report.Type, 'pageNumbers'> => {
  const { pageNumbers: _pageNumbers, ...rest } = report
  return rest
}

describe('Report.tryFromDocument', () => {
  it('property: is the inverse of the printed layout, report by report', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(reportArbitrary, {
          minLength: 1,
          maxLength: 3,
          selector: (report) => report.labNo,
        }),
        (reports) => {
          const { reports: parsed, pagesWithoutLabNo } = read(layoutDocument(reports))

          expect(parsed.map(withoutPages)).toEqual(reports.map(withoutPages))
          expect(pagesWithoutLabNo).toEqual([])
          // Pages are numbered consecutively across the document, none skipped.
          expect(parsed.flatMap((report) => report.pageNumbers)).toEqual(
            Array.from({ length: parsed.flatMap((r) => r.pageNumbers).length }, (_, i) => i + 1)
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('reads the sample report back, header and grid alike', () => {
    const [report, ...rest] = run(document(layoutReport(sample)))

    expect(rest).toEqual([])
    expect(report).toEqual(sample)
  })

  it('reads each provider a Copy To line names, the line printing them with commas between', () => {
    const copiedToTwo = { ...sample, copyTo: ['NGUYEN DR. LEE', 'OKONKWO DR. ADA'] }

    const [report] = run(document(layoutReport(copiedToTwo)))

    expect(report?.copyTo).toEqual(['NGUYEN DR. LEE', 'OKONKWO DR. ADA'])
  })

  it('continues a section across a page break, attaching a carried-over comment to its row', () => {
    // Enough rows to push the eGFR comments onto a second page.
    const padding = Array.from({ length: 44 }, (_, i) => ({
      name: `Analyte ${i}`,
      flag: '',
      result: String(i),
      referenceRange: '',
      unit: '',
      labLicence: '#5687',
      comments: [],
    }))
    const long: Report.Type = {
      ...sample,
      sections: [
        { name: 'Hematology', comments: [], groups: [{ name: '', rows: padding }] },
        ...sample.sections.slice(1),
      ],
    }
    const pages = layoutReport(long)

    const [report] = run(document(pages))

    expect(pages.length).toBeGreaterThan(1)
    expect(report?.pageNumbers).toEqual(pages.map((page) => page.pageNumber))
    expect(report?.sections).toEqual(long.sections)
  })

  it('reads every page printing one lab number as one report, wherever each is printed', () => {
    const [hematology, chemistry] = sample.sections
    if (hematology === undefined || chemistry === undefined) {
      throw new Error('the sample prints two sections')
    }
    const other = { ...sample, labNo: LabNumber.make('2024-JJ0000001') }
    // Each laid-out report numbers its own pages from `Page 1 of N`, so the
    // second run of the sample's lab number restarts the page footer too.
    const reports = run(
      layoutDocument([
        { ...sample, sections: [hematology] },
        other,
        { ...sample, sections: [chemistry] },
      ])
    )

    expect(reports.map((report) => [report.labNo, report.pageNumbers])).toEqual([
      [sample.labNo, [1, 3]],
      [other.labNo, [2]],
    ])
    expect(reports[0]?.sections).toEqual(sample.sections)
  })

  it('keeps a left-column value out of the laboratory block sharing its line', () => {
    // `HC #:` and the address's second line print on one line; the health
    // card number must not swallow `Toronto, Ontario`.
    const [report] = run(document(layoutReport(sample)))

    expect(report?.patient.healthCardNumber).toBe('1234567890 AB')
    expect(report?.lab.addressLines).toEqual([
      '100 International Blvd.',
      'Toronto, Ontario',
      'Canada M9W 6J6',
    ])
  })

  it('reads the footer status off the line it shares with the page index', () => {
    const [withStatus] = run(document(layoutReport(sample, { withStatus: true })))
    const [without] = run(document(layoutReport(sample, { withStatus: false })))

    expect(withStatus?.status).toBe('FINAL RESULTS')
    expect(without?.status).toBe('')
  })

  it('yields a report with no sections for a page with no grid, and nothing for no pages', () => {
    const headerOnly = layoutReport({ ...sample, sections: [] })

    expect(run(document(headerOnly))[0]?.sections).toEqual([])
    expect(run(document([]))).toEqual([])
  })

  it('skips a page that prints no lab number, keeping the report open across it', () => {
    const padding = Array.from({ length: 100 }, (_, i) => ({
      name: `Analyte ${i}`,
      flag: '',
      result: String(i),
      referenceRange: '',
      unit: '',
      labLicence: '#5687',
      comments: [],
    }))
    const long: Report.Type = {
      ...sample,
      sections: [{ name: 'Hematology', comments: [], groups: [{ name: '', rows: padding }] }],
    }
    const [first, second, third, ...rest] = layoutReport(long)
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error('the long report prints on three pages')
    }

    const { reports, pagesWithoutLabNo } = read(
      document([first, withoutLabNo(second, long.labNo), third, ...rest])
    )

    expect(pagesWithoutLabNo).toEqual([2])
    expect(reports.map((report) => report.pageNumbers)).toEqual([
      [1, 3, ...rest.map((page) => page.pageNumber)],
    ])
  })

  it('reads a document whose every page prints no lab number to no reports, every page skipped', () => {
    const pages = layoutReport(sample).map((page) => withoutLabNo(page, sample.labNo))

    expect(read(document(pages))).toEqual({ reports: [], pagesWithoutLabNo: [1] })
  })

  it('fails when the document has pages but no LifeLabs structure at all', () => {
    // A page with neither a `Lab No` header nor a results-grid heading.
    const gibberish: Run.Type = {
      text: 'Some other document',
      x: 72,
      y: 72,
      width: 120,
      fontSize: 10,
    }
    const notLifeLabs = document([{ pageNumber: 1, width: 612, height: 792, runs: [gibberish] }])

    const error = Effect.runSync(Effect.flip(Report.tryFromDocument(notLifeLabs)))

    expect(error._tag).toBe('UnrecognizedLifeLabsDocument')
  })

  it('reads the status of a report, not a test named like one above it in the footer', () => {
    const [page] = layoutReport(sample)
    if (page === undefined) throw new Error('the sample prints a page')
    const testName = { text: 'DRUG SCREEN RESULTS', x: 28, y: 716, width: 95, fontSize: 9.94 }

    const reports = run(document([{ ...page, runs: [testName, ...page.runs] }]))

    expect(reports.map(({ status }) => status)).toEqual(['FINAL RESULTS'])
  })
})
