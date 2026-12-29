import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import type { FhirResourceWithoutId } from '@wildflowerhealthio/fhir-r4/resources'
import type { SourceDescriptor } from '@wildflowerhealthio/http-extraction-fundamentals'
import { makeHttpResponse } from '@wildflowerhealthio/http-extraction-fundamentals/test-helpers'
import { Array as Arr, Effect, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { prescriptionHistoryUrlOf, prescriptionStatusUrlOf } from './portal-url.ts'
import { shoppersDrugMartSource } from './source.ts'

/**
 * Covers the source's questions about its resources: each answered from the
 * responses the kinds parsed, before the merge or with it applied, and the
 * word each thing is counted under.
 */

type ShoppersResponse = SourceDescriptor.ResponseResources<FhirResourceWithoutId>

const ACCOUNT_ID = 'account-uuid-1'

/** What the source's kinds make of `payload` served at `url`, beside the request. */
const servedAt = (url: string, payload: object): ShoppersResponse => {
  const kind = Option.getOrThrowWith(
    Arr.findFirst(shoppersDrugMartSource.responseKinds, (candidate) =>
      Option.isSome(candidate.tryRecognize(url, Option.some('GET')))
    ),
    () => new Error(`no Shoppers kind claims ${url}`)
  )
  return {
    url,
    method: Option.some('GET'),
    resources: Effect.runSync(kind.parse(makeHttpResponse({ url, body: JSON.stringify(payload) }))),
  }
}

/** A prescription-status response for the prescription `id`, its fields `fields`. */
const statusFeed = (id: string, fields: object): ShoppersResponse =>
  servedAt(prescriptionStatusUrlOf(id), { id, patientId: 'person-1', ...fields })

/** The history response, listing `fills`. */
const historyFeed = (fills: readonly object[]): ShoppersResponse =>
  servedAt(prescriptionHistoryUrlOf(ACCOUNT_ID), { dispenses: fills })

/** A history fill of the prescription `prescriptionId`, its fields `fields`. */
const historyFill = (prescriptionId: string, dispenseId: string, fields: object): object => ({
  prescriptionId,
  dispenseId,
  ...fields,
})

/** The source's question `id` asked of `responses`. */
const askedOf = (
  id: string,
  responses: readonly ShoppersResponse[]
): DecodeDiagnosticQuestion.Answered =>
  DecodeDiagnosticQuestion.ask(
    Option.getOrThrowWith(
      Arr.findFirst(shoppersDrugMartSource.questions, (question) => question.id === id),
      () => new Error(`the source asks no ${id}`)
    ),
    responses
  )

/** The source's question `id` asked of `responses`, as its counts. */
const countsOf = (
  id: string,
  responses: readonly ShoppersResponse[]
): readonly (readonly [string, number])[] => [...askedOf(id, responses).answer]

/** A prescription whose latest fill, `disp-2`, the status feed states. */
const statusFeedOfLatestFill = (dispense: object): ShoppersResponse =>
  statusFeed('rx-1', {
    din: '02000017',
    refillQuantity: 30,
    lastFillDate: '2026-03-01T00:00:00Z',
    dispenses: [{ dispenseId: 'disp-2', status: 'COMPLETE', ...dispense }],
  })

describe('shoppers/fills-agree-across-feeds', () => {
  it('counts a fill both feeds state alike as yes, the date compared by day', () => {
    const answered = askedOf('shoppers/fills-agree-across-feeds', [
      statusFeedOfLatestFill({ quantityDispensed: 30, dispenseDate: '2026-03-01T00:00:00Z' }),
      historyFeed([
        historyFill('rx-1', 'disp-2', { quantityDispensed: 30, dispenseDate: '2026-03-01' }),
      ]),
    ])
    expect([...answered.answer]).toEqual([['yes', 1]])
    expect(DecodeDiagnosticQuestion.hasUnexpectedAnswer(answered)).toBe(false)
  })

  it('counts a fill whose quantity or day differs between the feeds as no', () => {
    const answered = askedOf('shoppers/fills-agree-across-feeds', [
      statusFeedOfLatestFill({ quantityDispensed: 30, dispenseDate: '2026-03-01T00:00:00Z' }),
      historyFeed([
        historyFill('rx-1', 'disp-2', { quantityDispensed: 90, dispenseDate: '2026-03-01' }),
      ]),
      statusFeed('rx-2', {
        dispenses: [{ dispenseId: 'disp-3', quantityDispensed: 30, dispenseDate: '2026-03-02' }],
      }),
      historyFeed([
        historyFill('rx-2', 'disp-3', { quantityDispensed: 30, dispenseDate: '2026-03-03' }),
      ]),
    ])
    expect([...answered.answer]).toEqual([['no', 2]])
    expect(DecodeDiagnosticQuestion.hasUnexpectedAnswer(answered)).toBe(true)
  })

  it('compares only what both feeds state, and a time of day as the day it can be in Canada', () => {
    const agreementOf = (inStatusFeed: object, inHistoryFeed: object): readonly unknown[] =>
      countsOf('shoppers/fills-agree-across-feeds', [
        statusFeedOfLatestFill(inStatusFeed),
        historyFeed([historyFill('rx-1', 'disp-2', inHistoryFeed)]),
      ])
    const quantityDispensed = 30
    const onTheFirst = { quantityDispensed, dispenseDate: '2026-03-01' }

    expect([
      agreementOf({ quantityDispensed, dispenseDate: '2026-03-01T21:00:00-05:00' }, onTheFirst),
      agreementOf({ quantityDispensed, dispenseDate: '2026-03-03T21:00:00-05:00' }, onTheFirst),
      agreementOf({ dispenseDate: '2026-03-01' }, onTheFirst),
      agreementOf({ quantityDispensed }, { dispenseDate: '2026-03-01' }),
    ]).toEqual([[['yes', 1]], [['no', 1]], [['yes', 1]], []])
  })

  it('looks at nothing where no fill is in both feeds', () => {
    expect(
      countsOf('shoppers/fills-agree-across-feeds', [
        statusFeedOfLatestFill({}),
        historyFeed([historyFill('rx-1', 'disp-1', {})]),
      ])
    ).toEqual([])
  })
})

describe('shoppers/fill-ids-name-one-fill', () => {
  it('counts the copies one feed holds under one id as yes when alike and no when not', () => {
    const answered = askedOf('shoppers/fill-ids-name-one-fill', [
      historyFeed([
        historyFill('rx-1', 'disp-1', { quantityDispensed: 30 }),
        historyFill('rx-1', 'disp-1', { quantityDispensed: 30 }),
        historyFill('rx-1', 'disp-2', { quantityDispensed: 30 }),
        historyFill('rx-1', 'disp-2', { quantityDispensed: 60 }),
      ]),
    ])
    expect([...answered.answer]).toEqual([
      ['yes', 1],
      ['no', 1],
    ])
    expect(DecodeDiagnosticQuestion.hasUnexpectedAnswer(answered)).toBe(true)
  })

  it('looks at nothing where each feed lists each fill once, the two feeds sharing one', () => {
    expect(
      countsOf('shoppers/fill-ids-name-one-fill', [
        statusFeedOfLatestFill({}),
        historyFeed([historyFill('rx-1', 'disp-1', {}), historyFill('rx-1', 'disp-2', {})]),
      ])
    ).toEqual([])
  })
})

describe('shoppers/fills-of-another-product', () => {
  it('compares the DIN of a fill both feeds hold, not of one only the history feed holds', () => {
    expect(
      countsOf('shoppers/fills-of-another-product', [
        statusFeedOfLatestFill({}),
        historyFeed([
          historyFill('rx-1', 'disp-1', { din: '99999999' }),
          historyFill('rx-1', 'disp-2', { din: '02000017' }),
        ]),
      ])
    ).toEqual([['yes', 1]])
  })

  it('counts a fill the feeds code differently as no, once however often the history repeats it', () => {
    const generic = historyFill('rx-1', 'disp-2', { din: '02000025' })
    expect(
      countsOf('shoppers/fills-of-another-product', [
        statusFeedOfLatestFill({}),
        historyFeed([generic]),
        historyFeed([generic]),
      ])
    ).toEqual([['no', 1]])
  })

  it('looks at nothing where the status feed states no DIN for the fill both hold', () => {
    expect(
      countsOf('shoppers/fills-of-another-product', [
        statusFeed('rx-1', { dispenses: [{ dispenseId: 'disp-2' }] }),
        historyFeed([historyFill('rx-1', 'disp-2', { din: '02000017' })]),
      ])
    ).toEqual([])
  })
})

/** A current prescription stating a 30-day supply, and its fills on `fillDates`. */
const thirtyDaySupplyFilledOn = (fillDates: readonly string[]): readonly ShoppersResponse[] => [
  statusFeed('rx-1', {
    refillQuantity: 30,
    lastFillDate: '2026-03-01T00:00:00Z',
    nextFillDate: '2026-03-31T00:00:00Z',
  }),
  historyFeed(
    fillDates.map((dispenseDate, index) =>
      historyFill('rx-1', `disp-${index}`, { dispenseDate, quantityDispensed: 30 })
    )
  ),
]

describe('shoppers/supply-matches-the-gap-between-fills', () => {
  it('counts a supply within a week of the days between the latest two fills as yes', () => {
    expect(
      countsOf(
        'shoppers/supply-matches-the-gap-between-fills',
        thirtyDaySupplyFilledOn(['2025-12-01', '2026-01-31', '2026-03-01'])
      )
    ).toEqual([['yes', 1]])
  })

  it('counts one further off as no, and expects nothing of it', () => {
    const answered = askedOf(
      'shoppers/supply-matches-the-gap-between-fills',
      thirtyDaySupplyFilledOn(['2026-01-01', '2026-03-01'])
    )
    expect([...answered.answer]).toEqual([['no', 1]])
    expect(DecodeDiagnosticQuestion.hasUnexpectedAnswer(answered)).toBe(false)
  })

  it('looks only at completed fills', () => {
    expect(
      countsOf('shoppers/supply-matches-the-gap-between-fills', [
        ...thirtyDaySupplyFilledOn(['2026-01-31', '2026-03-01']),
        statusFeed('rx-1', {
          refillQuantity: 30,
          lastFillDate: '2026-03-01T00:00:00Z',
          nextFillDate: '2026-03-31T00:00:00Z',
          dispenses: [{ dispenseId: 'disp-9', status: 'IN_PROGRESS', dispenseDate: '2026-03-10' }],
        }),
      ])
    ).toEqual([['yes', 1]])
  })

  it('looks at nothing for a prescription with one fill', () => {
    expect(
      countsOf(
        'shoppers/supply-matches-the-gap-between-fills',
        thirtyDaySupplyFilledOn(['2026-03-01'])
      )
    ).toEqual([])
  })
})

describe('shoppers/fill-quantity-matches-the-prescriptions', () => {
  it('compares each fill with its prescription’s quantity per fill, a fill both feeds hold once', () => {
    const answered = askedOf('shoppers/fill-quantity-matches-the-prescriptions', [
      statusFeedOfLatestFill({ quantityDispensed: 30 }),
      historyFeed([
        historyFill('rx-1', 'disp-1', { quantityDispensed: 90 }),
        historyFill('rx-1', 'disp-2', { quantityDispensed: 30 }),
      ]),
    ])
    expect([...answered.answer]).toEqual([
      ['yes', 1],
      ['no', 1],
    ])
    expect(DecodeDiagnosticQuestion.hasUnexpectedAnswer(answered)).toBe(false)
  })

  it('looks at nothing where the prescription states no quantity per fill', () => {
    expect(
      countsOf('shoppers/fill-quantity-matches-the-prescriptions', [
        statusFeed('rx-1', {}),
        historyFeed([historyFill('rx-1', 'disp-1', { quantityDispensed: 30 })]),
      ])
    ).toEqual([])
  })
})

describe('shoppers/dins-are-eight-digits', () => {
  it('counts each DIN of a prescription or a fill by its shape, a fill both feeds hold once', () => {
    const answered = askedOf('shoppers/dins-are-eight-digits', [
      statusFeedOfLatestFill({}),
      historyFeed([
        historyFill('rx-1', 'disp-1', { din: '80012345A' }),
        historyFill('rx-1', 'disp-2', { din: '02000017' }),
      ]),
    ])
    // The prescription's, its latest fill's (the status feed's DIN, kept by the merge), and one other.
    expect([...answered.answer]).toEqual([
      ['yes', 2],
      ['no', 1],
    ])
    expect(DecodeDiagnosticQuestion.hasUnexpectedAnswer(answered)).toBe(true)
  })

  it('looks at nothing where no DIN is stated', () => {
    expect(countsOf('shoppers/dins-are-eight-digits', [statusFeed('rx-1', {})])).toEqual([])
  })
})

describe('shoppers/prescriptions-dated-by-their-first-fill', () => {
  it('leaves a cancelled fill out of the earliest', () => {
    expect(
      countsOf('shoppers/prescriptions-dated-by-their-first-fill', [
        statusFeed('rx-1', {
          lastFillDate: '2026-03-01T00:00:00Z',
          dispenses: [
            { dispenseId: 'disp-1', status: 'CANCELLED', dispenseDate: '2026-01-01' },
            { dispenseId: 'disp-2', status: 'COMPLETE', dispenseDate: '2026-03-01' },
          ],
        }),
      ])
    ).toEqual([['yes', 1]])
  })

  it('counts a prescription dated by its latest of several fills as no', () => {
    expect([
      countsOf(
        'shoppers/prescriptions-dated-by-their-first-fill',
        thirtyDaySupplyFilledOn(['2026-03-01'])
      ),
      countsOf(
        'shoppers/prescriptions-dated-by-their-first-fill',
        thirtyDaySupplyFilledOn(['2026-01-31', '2026-03-01'])
      ),
    ]).toEqual([[['yes', 1]], [['no', 1]]])
  })

  it('compares the days in UTC, not the instants', () => {
    expect(
      countsOf('shoppers/prescriptions-dated-by-their-first-fill', [
        statusFeed('rx-1', { lastFillDate: '2026-03-01T15:00:00Z' }),
        historyFeed([historyFill('rx-1', 'disp-1', { dispenseDate: '2026-03-01' })]),
      ])
    ).toEqual([['yes', 1]])
  })

  it('looks at nothing for a prescription with no fill in the files', () => {
    expect(
      countsOf('shoppers/prescriptions-dated-by-their-first-fill', [
        statusFeed('rx-1', { lastFillDate: '2026-03-01T00:00:00Z' }),
      ])
    ).toEqual([])
  })
})

describe('shoppers/ended-prescriptions-state-a-supply and current-prescriptions-state-a-supply', () => {
  const prescriptions = [
    statusFeed('rx-ended', {
      archived: true,
      lastFillDate: '2026-01-01T00:00:00Z',
      nextFillDate: '2026-01-31T00:00:00Z',
    }),
    statusFeed('rx-ended-no-supply', { expired: true }),
    statusFeed('rx-current', { lastFillDate: '2026-03-01T00:00:00Z' }),
  ]

  it('asks each of the prescriptions with its status alone', () => {
    expect([
      countsOf('shoppers/ended-prescriptions-state-a-supply', prescriptions),
      countsOf('shoppers/current-prescriptions-state-a-supply', prescriptions),
    ]).toEqual([
      [
        ['yes', 1],
        ['no', 1],
      ],
      [['no', 1]],
    ])
  })

  it('looks at nothing where no prescription has the status', () => {
    expect(
      countsOf('shoppers/ended-prescriptions-state-a-supply', [statusFeed('rx-current', {})])
    ).toEqual([])
  })
})

describe('shoppers/previous-prescription-is-in-the-files', () => {
  it('counts a previous prescription the files hold for the same person as yes', () => {
    expect(
      countsOf('shoppers/previous-prescription-is-in-the-files', [
        statusFeed('rx-1', { prescriptionNumber: 1000001 }),
        statusFeed('rx-2', { prescriptionNumber: 1000002, previousPrescription: 1000001 }),
        statusFeed('rx-3', { prescriptionNumber: 1000003, previousPrescription: 1000009 }),
        servedAt(prescriptionStatusUrlOf('rx-4'), {
          id: 'rx-4',
          patientId: 'person-2',
          prescriptionNumber: 1000004,
          previousPrescription: 1000001,
        }),
      ])
    ).toEqual([
      ['yes', 1],
      ['no', 2],
    ])
  })

  it('looks at nothing where no prescription names a previous one', () => {
    expect(
      countsOf('shoppers/previous-prescription-is-in-the-files', [
        statusFeed('rx-1', { prescriptionNumber: 1000001 }),
      ])
    ).toEqual([])
  })
})

describe('shoppers/supply-lengths', () => {
  /** A prescription whose next fill is `days` after its last. */
  const supplyOf = (id: string, nextFillDate: string): ShoppersResponse =>
    statusFeed(id, { lastFillDate: '2026-01-01T00:00:00Z', nextFillDate })

  it('counts each stated supply by its length', () => {
    expect(
      countsOf('shoppers/supply-lengths', [
        supplyOf('rx-7', '2026-01-08T00:00:00Z'),
        supplyOf('rx-30', '2026-01-31T00:00:00Z'),
        supplyOf('rx-90', '2026-04-01T00:00:00Z'),
        supplyOf('rx-180', '2026-06-30T00:00:00Z'),
        supplyOf('rx-35', '2026-02-05T00:00:00Z'),
      ])
    ).toEqual([
      ['up to 7 days', 1],
      ['8 to 35 days', 2],
      ['36 to 100 days', 1],
      ['more than 100 days', 1],
    ])
  })

  it('looks at nothing where no prescription states a supply', () => {
    expect(countsOf('shoppers/supply-lengths', [statusFeed('rx-1', {})])).toEqual([])
  })
})
