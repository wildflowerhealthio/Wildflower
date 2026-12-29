import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import type { HttpResponseKind } from '@wildflowerhealthio/http-extraction-fundamentals'
import { Array as Arr, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { CustomerResponseKind } from './response-kinds/customer-response-kind.ts'
import { PrescriptionHistoryResponseKind } from './response-kinds/prescription-history-response-kind.ts'
import { PrescriptionResponseKind } from './response-kinds/prescription-response-kind.ts'

/**
 * Covers the questions each Shoppers response kind asks of a body it
 * claims: each answered from the body as parsed JSON through the kind's
 * payload schema, and the word each thing is counted under.
 */

/** The question `id` among `kind`'s body questions. */
const bodyQuestionOf = (
  kind: HttpResponseKind.HttpResponseKind<unknown>,
  id: string
): DecodeDiagnosticQuestion.Answerable<unknown> =>
  Option.getOrThrowWith(
    Arr.findFirst(kind.bodyQuestions, (question) => question.id === id),
    () => new Error(`${kind.name} asks no ${id}`)
  )

/** `kind`'s question `id` asked of `json`. */
const askedOf = (
  kind: HttpResponseKind.HttpResponseKind<unknown>,
  id: string,
  json: unknown
): DecodeDiagnosticQuestion.Answered => DecodeDiagnosticQuestion.ask(bodyQuestionOf(kind, id), json)

/** `kind`'s question `id` asked of `json`, as its counts. */
const countsOf = (
  kind: HttpResponseKind.HttpResponseKind<unknown>,
  id: string,
  json: unknown
): readonly (readonly [string, number])[] => [...askedOf(kind, id, json).answer]

/** A prescription-status body: the ids the kind requires, then `fields`. */
const prescription = (fields: object): object => ({
  id: 'rx-uuid-1',
  patientId: 'person-uuid-1',
  ...fields,
})

/** A fill entry of either feed: an id, then `fields`. */
const fill = (fields: object = {}): object => ({ dispenseId: 'disp-1', ...fields })

describe('shoppers/how-dates-are-written', () => {
  it('counts each date the prescription kind reads by how it is written, never the date, and not a dropped entry’s', () => {
    const body = prescription({
      expiryDate: '2027-01-10',
      lastFillDate: '2026-01-10T00:00:00Z',
      nextFillDate: '2026-02-09T00:00:00-05:00',
      dispenses: [
        fill({ dispenseDate: '2026-01-10T09:15:00' }),
        fill({ dispenseDate: 'soon' }),
        fill(),
        { dispenseDate: '2026-01-10T09:15:00+05:30' },
      ],
    })
    const answered = askedOf(PrescriptionResponseKind, 'shoppers/how-dates-are-written', body)
    expect([...answered.answer]).toEqual([
      ['date alone', 1],
      ['instant in UTC', 1],
      ['instant with an offset', 1],
      ['date and time with no zone', 1],
      ['other', 1],
    ])
    expect(DecodeDiagnosticQuestion.hasUnexpectedAnswer(answered)).toBe(true)
  })

  it('expects the two spellings of the samples, from both feeds', () => {
    const fromStatusFeed = askedOf(
      PrescriptionResponseKind,
      'shoppers/how-dates-are-written',
      prescription({ lastFillDate: '2026-01-10T00:00:00Z' })
    )
    const fromHistoryFeed = askedOf(
      PrescriptionHistoryResponseKind,
      'shoppers/how-dates-are-written',
      { dispenses: [fill({ dispenseDate: '2026-01-10' }), fill({ dispenseDate: '2026-02-09' })] }
    )
    expect([[...fromStatusFeed.answer], [...fromHistoryFeed.answer]]).toEqual([
      [['instant in UTC', 1]],
      [['date alone', 2]],
    ])
    expect(
      [fromStatusFeed, fromHistoryFeed].filter(DecodeDiagnosticQuestion.hasUnexpectedAnswer)
    ).toEqual([])
  })

  it('looks at nothing in a body with no date, a blank one, one of an entry with no id, or a body the kind cannot read', () => {
    expect([
      countsOf(PrescriptionResponseKind, 'shoppers/how-dates-are-written', prescription({})),
      countsOf(PrescriptionResponseKind, 'shoppers/how-dates-are-written', { error: 'Expired' }),
      countsOf(PrescriptionHistoryResponseKind, 'shoppers/how-dates-are-written', {
        dispenses: null,
      }),
      countsOf(
        PrescriptionResponseKind,
        'shoppers/how-dates-are-written',
        prescription({ nextFillDate: ' ', dispenses: [fill({ dispenseDate: '' })] })
      ),
      countsOf(PrescriptionHistoryResponseKind, 'shoppers/how-dates-are-written', {
        dispenses: [{ dispenseDate: '2026-01-10' }, fill({ dispenseDate: '' })],
      }),
    ]).toEqual([[], [], [], [], []])
  })
})

describe('shoppers/fill-entries-decode', () => {
  it('counts an entry with no id, or one that does not decode, as no, in both feeds', () => {
    const entries = [
      fill(),
      { quantityDispensed: 30 },
      fill({ quantityDispensed: 'thirty' }),
      'not an entry',
    ]
    expect([
      countsOf(
        PrescriptionResponseKind,
        'shoppers/fill-entries-decode',
        prescription({ dispenses: entries })
      ),
      countsOf(PrescriptionHistoryResponseKind, 'shoppers/fill-entries-decode', {
        dispenses: entries,
      }),
    ]).toEqual([
      [
        ['yes', 1],
        ['no', 3],
      ],
      [
        ['yes', 1],
        ['no', 3],
      ],
    ])
  })

  it('counts each fill of a numeric-keyed wrapper, as the decode unwraps them', () => {
    const wrapped = { 0: fill(), 1: fill({ dispenseId: 'disp-2' }) }
    expect(
      countsOf(
        PrescriptionResponseKind,
        'shoppers/fill-entries-decode',
        prescription({ dispenses: [wrapped] })
      )
    ).toEqual([['yes', 2]])
  })

  it('looks at nothing where a feed lists no fill', () => {
    expect([
      countsOf(PrescriptionResponseKind, 'shoppers/fill-entries-decode', prescription({})),
      countsOf(PrescriptionHistoryResponseKind, 'shoppers/fill-entries-decode', { dispenses: [] }),
    ]).toEqual([[], []])
  })
})

describe('shoppers/fill-status-words', () => {
  it('counts a word the decode knows as it reads it, any other as other, and none as none', () => {
    const body = prescription({
      dispenses: [
        fill({ status: 'COMPLETE' }),
        fill({ status: 'completed' }),
        fill({ status: 'ON_HOLD' }),
        fill(),
        { status: 'COMPLETE' },
      ],
    })
    const answered = askedOf(PrescriptionResponseKind, 'shoppers/fill-status-words', body)
    expect([...answered.answer]).toEqual([
      ['COMPLETE', 1],
      ['COMPLETED', 1],
      ['other', 1],
      ['none', 1],
    ])
    expect(DecodeDiagnosticQuestion.hasUnexpectedAnswer(answered)).toBe(true)
  })

  it('expects every word the decode maps', () => {
    const words = ['COMPLETE', 'COMPLETED', 'IN_PROGRESS', 'IN-PROGRESS', 'CANCELLED', 'CANCELED']
    const answered = askedOf(
      PrescriptionResponseKind,
      'shoppers/fill-status-words',
      prescription({ dispenses: words.map((status) => fill({ status })) })
    )
    expect([...answered.answer.keys()]).toEqual(words)
    expect(DecodeDiagnosticQuestion.hasUnexpectedAnswer(answered)).toBe(false)
  })

  it('looks at nothing in a prescription with no fill', () => {
    expect(
      countsOf(PrescriptionResponseKind, 'shoppers/fill-status-words', prescription({}))
    ).toEqual([])
  })
})

describe('shoppers/prescription-status-words', () => {
  it('counts each prescription by its status type beside its flags, an unknown type as other', () => {
    const bodies = [
      prescription({ status: { type: 'READY_FOR_REFILL' }, expired: false, archived: false }),
      prescription({ status: { type: 'UNABLE_TO_RENEW_ONLINE' }, archived: true }),
      prescription({ status: { type: 'TRANSFERRED_OUT' }, expired: true }),
      prescription({ expired: true, archived: true }),
    ]
    expect(
      bodies.flatMap((body) =>
        countsOf(PrescriptionResponseKind, 'shoppers/prescription-status-words', body)
      )
    ).toEqual([
      ['READY_FOR_REFILL beside neither', 1],
      ['UNABLE_TO_RENEW_ONLINE beside archived', 1],
      ['other beside expired', 1],
      ['none beside expired and archived', 1],
    ])
  })

  it('looks at nothing in a body the kind cannot read', () => {
    expect(
      countsOf(PrescriptionResponseKind, 'shoppers/prescription-status-words', { id: 'rx-uuid-1' })
    ).toEqual([])
  })
})

describe('shoppers/supply-lengths', () => {
  const lengthOf = (lastFillDate: string, nextFillDate: string): readonly unknown[] =>
    countsOf(
      PrescriptionResponseKind,
      'shoppers/supply-lengths',
      prescription({ lastFillDate, nextFillDate })
    )

  it('counts the days from the last fill to the next by their length', () => {
    expect(
      ['2026-01-08', '2026-02-05', '2026-04-11', '2027-01-02', '2027-01-03'].map((nextFillDate) =>
        lengthOf('2026-01-01', nextFillDate)
      )
    ).toEqual([
      [['up to 7 days', 1]],
      [['8 to 35 days', 1]],
      [['36 to 100 days', 1]],
      [['101 days to a year', 1]],
      [['more than a year', 1]],
    ])
  })

  it('counts a date that stands for none by where it leaves the two, whichever it is', () => {
    expect([
      lengthOf('2026-01-01', '0001-01-01T00:00:00Z'),
      lengthOf('0001-01-01T00:00:00Z', '2026-01-31'),
      lengthOf('2026-01-01', '9999-12-31T00:00:00Z'),
      lengthOf('0001-01-01T00:00:00Z', '0001-01-01T00:00:00Z'),
    ]).toEqual([
      [['next before last', 1]],
      [['more than a year', 1]],
      [['more than a year', 1]],
      [['the same day', 1]],
    ])
  })

  it('looks at nothing where a date is absent or does not decode', () => {
    expect([
      countsOf(PrescriptionResponseKind, 'shoppers/supply-lengths', prescription({})),
      lengthOf('2026-01-01', 'soon'),
    ]).toEqual([[], []])
  })
})

describe('shoppers/history-states-its-fills', () => {
  it('counts a body with a list of fills, an empty one too, under the one word it expects', () => {
    const answered = [{ dispenses: [fill()] }, { dispenses: [] }].map((body) =>
      askedOf(PrescriptionHistoryResponseKind, 'shoppers/history-states-its-fills', body)
    )
    expect(answered.map(({ answer }) => [...answer])).toEqual([[['a list', 1]], [['a list', 1]]])
    expect(answered.filter(DecodeDiagnosticQuestion.hasUnexpectedAnswer)).toEqual([])
  })

  it('counts a null list and an error body with no list by how they state it', () => {
    const answered = [{ dispenses: null }, { error: 'Unauthorized' }].map((body) =>
      askedOf(PrescriptionHistoryResponseKind, 'shoppers/history-states-its-fills', body)
    )
    expect(answered.map(({ answer }) => [...answer])).toEqual([[['null', 1]], [['absent', 1]]])
    expect(answered.every(DecodeDiagnosticQuestion.hasUnexpectedAnswer)).toBe(true)
    expect(answered.flatMap(({ expectation }) => Option.toArray(expectation))).toEqual([
      { only: ['a list'], reviewerNote: Option.none() },
      { only: ['a list'], reviewerNote: Option.none() },
    ])
  })

  it('looks at nothing in a body the kind fails to parse', () => {
    expect(
      [[fill()], { dispenses: 'none' }].flatMap((body) =>
        countsOf(PrescriptionHistoryResponseKind, 'shoppers/history-states-its-fills', body)
      )
    ).toEqual([])
  })
})

describe('shoppers/accounts-managing-one-person', () => {
  const customers = (patients: unknown): object => ({
    customer: { email: 'holder@example.com', phoneNumber: '5555550100', patients },
  })

  it('counts an account listing one person, who decodes, as yes and any other as no', () => {
    expect(
      [
        [{ id: 'person-1' }],
        [{ id: 'person-1' }, { id: 'person-2' }],
        [{ id: 'person-1' }, { firstName: 'No id' }],
        null,
      ].flatMap((patients) =>
        countsOf(CustomerResponseKind, 'shoppers/accounts-managing-one-person', customers(patients))
      )
    ).toEqual([
      ['yes', 1],
      ['no', 1],
      ['no', 1],
      ['no', 1],
    ])
  })

  it('looks at nothing in a body that is no account', () => {
    expect(
      countsOf(CustomerResponseKind, 'shoppers/accounts-managing-one-person', { error: 'Gone' })
    ).toEqual([])
  })
})

describe('shoppers/people-by-id', () => {
  it('counts each person of either shape by what they have for an id', () => {
    const patients = [{ id: 'person-1' }, { patientId: 'person-2' }, { id: 3 }, 'person-4']
    const answered = [{ customer: { patients } }, { patients }].map((body) =>
      askedOf(CustomerResponseKind, 'shoppers/people-by-id', body)
    )
    const byId = [
      ['a text id', 1],
      ['no id', 1],
      ['an id that is not text', 1],
      ['no record', 1],
    ]
    expect(answered.map(({ answer }) => [...answer])).toEqual([byId, byId])
    expect(answered.every(DecodeDiagnosticQuestion.hasUnexpectedAnswer)).toBe(true)
  })

  it('counts the people the import takes, where a body lists people in both places', () => {
    const [ada, sam] = [{ id: 'person-1' }, { patientId: 'person-2' }]
    expect(
      [
        { customer: { patients: [ada] }, patients: [sam] },
        { customer: { patients: [sam] }, patients: [ada] },
        { customer: { patients: [] }, patients: [ada] },
      ].map((body) => countsOf(CustomerResponseKind, 'shoppers/people-by-id', body))
    ).toEqual([[['a text id', 1]], [['no id', 1]], [['a text id', 1]]])
  })

  it('expects a text id', () => {
    const answered = askedOf(CustomerResponseKind, 'shoppers/people-by-id', {
      patients: [{ id: 'person-1' }],
    })
    expect(DecodeDiagnosticQuestion.hasUnexpectedAnswer(answered)).toBe(false)
  })

  it('looks at nothing for an account that manages no one, or a body that is no account', () => {
    expect(
      [{ patients: [] }, { customer: { patients: null } }, { error: 'Gone' }].flatMap((body) =>
        countsOf(CustomerResponseKind, 'shoppers/people-by-id', body)
      )
    ).toEqual([])
  })
})

describe('shoppers/fields-not-read', () => {
  it('names the fields of a person with no id, and what sits beside the people', () => {
    expect(
      new Map(
        countsOf(CustomerResponseKind, 'shoppers/fields-not-read', {
          accountInfo: { email: 'holder@example.com' },
          patients: [{ patientId: 'person-1', firstName: 'Ada', birthDate: '1990-01-01' }],
          careMembers: ['person-2'],
        })
      )
    ).toEqual(
      new Map([
        ['customers.accountInfo', 1],
        ['customers.careMembers', 1],
        ['customers.patients[].birthDate', 1],
        ['customers.patients[].patientId', 1],
      ])
    )
  })

  it('names the list or the customer the people were not taken from', () => {
    const [ada, sam] = [{ id: 'person-1' }, { id: 'person-2' }]
    expect(
      [
        { customer: { patients: [ada] }, patients: [sam] },
        { customer: { patients: [ada] }, patients: 'elsewhere' },
        { customer: { email: 'holder@example.com' }, patients: [ada] },
      ].map((body) => countsOf(CustomerResponseKind, 'shoppers/fields-not-read', body))
    ).toEqual([
      [['customers.patients', 1]],
      [['customers.patients', 1]],
      [['customers.customer', 1]],
    ])
  })

  it('names each unread field under its feed, inside every fill of a numeric-keyed wrapper', () => {
    const body = prescription({
      writtenDate: '2026-01-02',
      dispenses: [{ 0: fill({ daysSupply: 30, din: '02000017' }) }, fill({ daysSupply: 30 })],
    })
    expect(countsOf(PrescriptionResponseKind, 'shoppers/fields-not-read', body)).toEqual([
      ['prescription-status.writtenDate', 1],
      ['prescription-status.dispenses[].daysSupply', 2],
      ['prescription-status.dispenses[].din', 1],
    ])
  })

  it('names an unread field of a history entry, and nothing under one', () => {
    const body = {
      dispenses: [fill({ status: 'COMPLETE', store: { id: 1, address: { line1: '1 Main' } } })],
    }
    expect(countsOf(PrescriptionHistoryResponseKind, 'shoppers/fields-not-read', body)).toEqual([
      ['prescription-history.dispenses[].status', 1],
      ['prescription-history.dispenses[].store.address', 1],
    ])
  })

  it('names an unread field of a managed person, inside a field read only when well formed', () => {
    const body = {
      customer: {
        patients: [{ id: 'person-1', birthDate: '1990-01-01', address: { country: 'CA' } }],
      },
    }
    expect(countsOf(CustomerResponseKind, 'shoppers/fields-not-read', body)).toEqual([
      ['customers.customer.patients[].birthDate', 1],
      ['customers.customer.patients[].address.country', 1],
    ])
  })

  it('names the unread fields beside a malformed entry or field, and no key of a wrapper left whole', () => {
    const malformed = fill({ quantityDispensed: '30' })
    expect([
      countsOf(PrescriptionHistoryResponseKind, 'shoppers/fields-not-read', {
        dispenses: [fill({ daysSupply: 3 }), malformed],
      }),
      countsOf(CustomerResponseKind, 'shoppers/fields-not-read', {
        customer: { patients: [{ id: 'person-1', phoneNumber: 5, birthDate: '1990-01-01' }] },
      }),
      countsOf(
        PrescriptionResponseKind,
        'shoppers/fields-not-read',
        prescription({ dispenses: [{ Lipitor: fill({}), Ativan: { quantityDispensed: 1 } }] })
      ),
    ]).toEqual([
      [['prescription-history.dispenses[].daysSupply', 1]],
      [['customers.customer.patients[].birthDate', 1]],
      [['every field read', 1]],
    ])
  })

  it('names every field at the top of a body the kind cannot read, one it would read among them', () => {
    expect([
      countsOf(PrescriptionResponseKind, 'shoppers/fields-not-read', { rx: { id: 'rx-1' } }),
      countsOf(PrescriptionHistoryResponseKind, 'shoppers/fields-not-read', {
        dispenses: { items: [fill()] },
      }),
      countsOf(CustomerResponseKind, 'shoppers/fields-not-read', {
        account: { people: [{ id: 'person-1' }] },
        patients: 'elsewhere',
      }),
    ]).toEqual([
      [['unreadable-prescription-status.rx', 1]],
      [['unreadable-prescription-history.dispenses', 1]],
      [
        ['unreadable-customers.account', 1],
        ['unreadable-customers.patients', 1],
      ],
    ])
  })

  it('shows no value of a body the kind cannot read, nor a key that could be one', () => {
    expect([
      countsOf(CustomerResponseKind, 'shoppers/fields-not-read', {
        'Ada Okafor': 1,
        Okafor: 1,
        '4165550100': 1,
      }),
      countsOf(CustomerResponseKind, 'shoppers/fields-not-read', ['Ada']),
      countsOf(CustomerResponseKind, 'shoppers/fields-not-read', 'Ada'),
    ]).toEqual([[['other', 3]], [], []])
  })

  it('counts a body each of whose fields its kind reads as one', () => {
    expect([
      countsOf(
        PrescriptionResponseKind,
        'shoppers/fields-not-read',
        prescription({ dispenses: [fill({ status: 'COMPLETE' })] })
      ),
      countsOf(PrescriptionHistoryResponseKind, 'shoppers/fields-not-read', { dispenses: [] }),
      countsOf(CustomerResponseKind, 'shoppers/fields-not-read', { customer: { patients: [] } }),
    ]).toEqual([[['every field read', 1]], [['every field read', 1]], [['every field read', 1]]])
  })
})
