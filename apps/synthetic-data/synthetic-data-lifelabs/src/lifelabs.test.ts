import { SectionedList } from '@wildflowerhealthio/importer-fundamentals'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { decodeLifeLabsPdfDocument, Report } from '@wildflowerhealthio/lifelabs-pdf-importer-core'
import type {
  LifeLabsReport,
  ReportRow,
} from '@wildflowerhealthio/lifelabs-pdf-importer-core/synthesis'
import { layoutDocument } from '@wildflowerhealthio/lifelabs-pdf-importer-core/test-helpers'
import { type Story, StoryDay } from '@wildflowerhealthio/synthetic-data-fundamentals/story'
import { asOfArbitrary } from '@wildflowerhealthio/synthetic-data-fundamentals/test-helpers'
import { DateTime, Effect } from 'effect'
import * as fc from 'fast-check'
import { describe, expect, test } from 'vite-plus/test'

import * as LifeLabs from './lifelabs.ts'
import { Laboratory, PrintedRange } from './story/index.ts'
import { labStoryArbitrary, requisitionArbitrary } from './test-helpers.ts'

/**
 * The LifeLabs reports over generated laboratories and lab draws: one per day
 * drawn, each draw its row with its value, unit, range and flag; the same
 * for any instant of one as-of day, and moved by whole days with it; what
 * the importer reads back off their print; the person's one Ontario health
 * card number; and how a row's flag is read.
 */

const RUNS = numRunsFor({ base: 25 })

const inputsArbitrary = fc.record({
  asOf: asOfArbitrary,
  storyWithLaboratory: labStoryArbitrary,
  requisition: requisitionArbitrary,
})

/** The month abbreviations a report prints a date with, in calendar order. */
const PRINTED_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const

/** A report's printed date and clock (`Aug 3 2026 08:41`) as an ISO date and the clock. */
const printedDateAndClockOf = (printed: string): readonly [string, string] => {
  const [month = '', day = '', year = '', clock = ''] = printed.split(' ')
  const monthNumber = PRINTED_MONTHS.findIndex((name) => name === month) + 1
  return [`${year}-${String(monthNumber).padStart(2, '0')}-${day.padStart(2, '0')}`, clock]
}

/** Every row of `report`'s results grid, in print order. */
const rowsOf = (report: LifeLabsReport): readonly ReportRow[] =>
  report.sections.flatMap((section) => section.groups.flatMap((group) => group.rows))

/**
 * Each day's draws in the order their rows print, days in order: the order
 * the reports and their rows come in.
 */
const drawsInPrintOrder = (
  laboratory: Laboratory.Laboratory,
  story: Story.Story
): readonly Story.Story['labDraws'][] =>
  [...new Set(story.labDraws.map((draw) => draw.day))]
    .toSorted((left, right) => left - right)
    .map((day) =>
      story.labDraws
        .filter((draw) => draw.day === day)
        .toSorted(
          (left, right) =>
            laboratory.tests.findIndex((labTest) => labTest.storyTest === left.test) -
            laboratory.tests.findIndex((labTest) => labTest.storyTest === right.test)
        )
    )

type Inputs = typeof inputsArbitrary extends fc.Arbitrary<infer Generated> ? Generated : never

/** The reports of `inputs`. */
const reportsOfInputs = (inputs: Inputs): readonly LifeLabsReport[] =>
  Effect.runSync(
    LifeLabs.reportsOf(
      inputs.asOf,
      inputs.storyWithLaboratory.story,
      inputs.storyWithLaboratory.laboratory,
      inputs.requisition
    )
  )

/** A fixed person's story with only `draw`, for the example tests. */
const storyDrawing = (draw: Story.Story['labDraws'][number]): Story.Story => ({
  person: {
    key: 'alex',
    givenName: 'Alex',
    familyName: 'Rivera',
    gender: 'female',
    age: 40,
    daysSinceBirthday: 0,
    email: 'alex@example.com',
    postalCode: 'K7L 2V4',
  },
  prescriptions: [],
  labDraws: [draw],
})

describe('LifeLabs.reportsOf', () => {
  test("property: one report per day drawn, dated that day, each draw its row with the draw's value, unit, range and flag", () => {
    fc.assert(
      fc.property(inputsArbitrary, (inputs) => {
        const { laboratory, story } = inputs.storyWithLaboratory
        const reports = reportsOfInputs(inputs)
        const drawsByReport = drawsInPrintOrder(laboratory, story)
        expect(reports).toHaveLength(drawsByReport.length)
        reports.forEach((report, reportIndex) => {
          const draws = drawsByReport[reportIndex] ?? []
          const rows = rowsOf(report)
          expect(rows).toHaveLength(draws.length)
          draws.forEach((draw, rowIndex) => {
            const row = rows[rowIndex]
            const labTest = Laboratory.testOf(laboratory, draw.test)
            const range = labTest?.range[story.person.gender]
            if (row === undefined || labTest === undefined || range === undefined) {
              expect.fail(`no row for ${draw.test} on day ${draw.day}`)
            }
            const result = draw.value.toFixed(labTest.decimals)
            expect({
              dateOfService: printedDateAndClockOf(report.dateOfService)[0],
              name: row.name,
              result: row.result,
              unit: row.unit,
              referenceRange: row.referenceRange,
              flag: row.flag,
              labLicence: row.labLicence,
              comments: row.comments,
            }).toEqual({
              dateOfService: StoryDay.toIsoDate(inputs.asOf, draw.day),
              name: labTest.name,
              result,
              unit: draw.unit === null ? '' : draw.unit.replaceAll('µ', 'u'),
              referenceRange: PrintedRange.print(range),
              flag: PrintedRange.flagOf(Number(result), range),
              labLicence: laboratory.licence,
              comments: labTest.comments,
            })
          })
        })
      }),
      { numRuns: RUNS }
    )
  })

  test('property: are the same for any two instants on the same as-of day', () => {
    fc.assert(
      fc.property(inputsArbitrary, fc.integer({ min: 0, max: 86_399_999 }), (inputs, millis) => {
        const sameDay = DateTime.add(DateTime.startOf(inputs.asOf, 'day'), { millis })
        expect(reportsOfInputs({ ...inputs, asOf: sameDay })).toEqual(reportsOfInputs(inputs))
      }),
      { numRuns: RUNS }
    )
  })

  test('property: moving the as-of date moves every report by the same days, at the same clock time', () => {
    fc.assert(
      fc.property(inputsArbitrary, fc.integer({ min: -400, max: 400 }), (inputs, shiftDays) => {
        const shifted = reportsOfInputs({
          ...inputs,
          asOf: DateTime.add(inputs.asOf, { days: shiftDays }),
        })
        const original = reportsOfInputs(inputs)
        expect(shifted).toHaveLength(original.length)
        original.forEach((report, index) => {
          for (const printedOf of [
            (it: LifeLabsReport | undefined) => it?.dateOfService ?? '',
            (it: LifeLabsReport | undefined) => it?.reportedOn ?? '',
          ]) {
            const [date, clock] = printedDateAndClockOf(printedOf(report))
            const [shiftedDate, shiftedClock] = printedDateAndClockOf(printedOf(shifted[index]))
            expect(shiftedClock).toBe(clock)
            expect((Date.parse(shiftedDate) - Date.parse(date)) / 86_400_000).toBe(shiftDays)
          }
        })
      }),
      { numRuns: RUNS }
    )
  })

  test('property: are the reports the importer reads back off their print', () => {
    fc.assert(
      fc.property(inputsArbitrary, (inputs) => {
        const { laboratory, story } = inputs.storyWithLaboratory
        const reports = Effect.runSync(
          LifeLabs.reportsOf(inputs.asOf, story, laboratory, inputs.requisition)
        )
        const printed = layoutDocument(reports)
        const readBack = Effect.runSync(Report.tryFromDocument(printed))
        expect(readBack.reports.map((report) => ({ ...report, pageNumbers: [] }))).toEqual(
          reports.map((report) => ({ ...report, pageNumbers: [] }))
        )
        expect(readBack.pagesWithoutLabNo).toEqual([])
      }),
      { numRuns: RUNS }
    )
  })

  test("property: print the person's one Ontario health card number, read back as its number and version code", () => {
    fc.assert(
      fc.property(inputsArbitrary, (inputs) => {
        const { laboratory, story } = inputs.storyWithLaboratory
        const reports = Effect.runSync(
          LifeLabs.reportsOf(inputs.asOf, story, laboratory, inputs.requisition)
        )
        const printedNumbers = [
          ...new Set(reports.map((report) => report.patient.healthCardNumber)),
        ]
        expect(printedNumbers).toHaveLength(1)
        const [number, versionCode] = printedNumbers[0]?.split(' ') ?? []
        expect(number).toMatch(/^\d{10}$/)
        expect(versionCode).toMatch(/^[A-Z]{2}$/)

        const decoded = Effect.runSync(
          decodeLifeLabsPdfDocument(layoutDocument(reports), {
            timeZone: laboratory.timeZone,
            healthCardProvince: LifeLabs.HEALTH_CARD_PROVINCE,
          })
        )
        const patients = SectionedList.rows(decoded.sectionedList).flatMap(({ resource }) =>
          resource.resourceType === 'Patient' ? [resource] : []
        )
        expect(
          patients.map((patient) =>
            patient.identifier.map((identifier) => ({
              value: identifier.value,
              versionCodes: identifier.extension.map((extension) => extension.valueString),
            }))
          )
        ).toEqual([[{ value: number, versionCodes: [versionCode] }]])
      }),
      { numRuns: RUNS }
    )
  })

  test('fails when a draw names a test the laboratory does not print', () => {
    const laboratory: Laboratory.Laboratory = {
      addressLines: [],
      licence: '#5687',
      timeZone: DateTime.zoneUnsafeMakeNamed('America/Toronto'),
      tests: [],
    }
    const story = storyDrawing({ day: -1, test: 'Sodium', value: 140, unit: 'mmol/L' })
    const failure = Effect.runSync(
      Effect.flip(
        LifeLabs.reportsOf(DateTime.unsafeMake('2026-09-28T12:00:00Z'), story, laboratory, {
          orderedBy: 'ROY DR. ANNE',
          copyTo: [],
        })
      )
    )
    expect(failure).toBeInstanceOf(LifeLabs.UncataloguedLabTest)
    expect(failure.test).toBe('Sodium')
  })
})

describe('LifeLabs.reportsOf flag', () => {
  test('is read off the printed result when the value rounds onto a bound', () => {
    const laboratory: Laboratory.Laboratory = {
      addressLines: [],
      licence: '#5687',
      timeZone: DateTime.zoneUnsafeMakeNamed('America/Toronto'),
      tests: [
        {
          storyTest: 'TSH',
          name: 'TSH',
          section: 'Endocrinology',
          group: '',
          decimals: 2,
          range: PrintedRange.eitherSex(PrintedRange.between('0.32', '4.00')),
          comments: [],
        },
      ],
    }
    const story = storyDrawing({ day: -1, test: 'TSH', value: 4.004, unit: 'mIU/L' })
    const [report] = Effect.runSync(
      LifeLabs.reportsOf(DateTime.unsafeMake('2026-09-28T12:00:00Z'), story, laboratory, {
        orderedBy: 'ROY DR. ANNE',
        copyTo: [],
      })
    )
    const [row] = report?.sections[0]?.groups[0]?.rows ?? []
    expect({ result: row?.result, flag: row?.flag }).toEqual({ result: '4.00', flag: '' })
  })
})
