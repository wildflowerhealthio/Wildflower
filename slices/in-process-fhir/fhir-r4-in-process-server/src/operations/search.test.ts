import { CURSOR_PARAM, nextPageToken } from '@wildflowerhealthio/fhir-r4/clients'
import { StringSearchParam, TokenSearchParam } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Effect, FastCheck as fc, Option, Order, Array as Arr } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { type StoredResource, type FhirResponse, type Server } from '../index.ts'
import {
  BASE_URL,
  bundleOf,
  getRequest,
  identified,
  issueCodeOf,
  matchedIdsOf,
  runOnServer,
  searchFormRequest,
} from '../server.test-helpers.ts'

const PATIENT_IDS = ['p1', 'p2', 'p-3'] as const
/** The types a subject is, so a bare id names one of either. */
const SUBJECT_TYPES = ['Patient', 'Group'] as const
/** Systems and codes carrying the characters a search value escapes. */
const SYSTEMS = ['http://loinc.org', 'urn:a|b,c'] as const
const CODES = ['1234-5', 'a,b', 'x|y', 'back\\slash', '$sign'] as const
const STATUSES = ['final', 'preliminary', 'amended'] as const
/** Days either side of a month's end, so a year, a month and a day each split what falls on them. */
const DAYS = ['2021-02-27', '2021-02-28', '2021-03-01', '2021-03-02'] as const
const DATE_PREFIXES = ['eq', 'ne', 'gt', 'lt', 'ge', 'le', 'sa', 'eb', 'ap'] as const
const MILLIS_IN_A_DAY = 86_400_000

/** A span of time as the instants it starts and ends at, ISO text in UTC to the millisecond, so two compare as text. */
interface Span {
  readonly lowerBound: string
  readonly upperBound: string
}

/** A date a resource holds, as written, and the span it names. */
interface HeldDate extends Span {
  readonly written: string
}

/** The span of `day`: its first millisecond to its last. */
const spanOfDay = (day: string): Span => ({
  lowerBound: `${day}T00:00:00.000Z`,
  upperBound: `${day}T23:59:59.999Z`,
})

/** A day, or an instant in one, often its first or last millisecond. */
const heldDateArbitrary: fc.Arbitrary<HeldDate> = fc.oneof(
  fc.constantFrom(...DAYS).map((day) => ({ written: day, ...spanOfDay(day) })),
  fc
    .tuple(
      fc.constantFrom(...DAYS),
      fc.oneof(
        fc.constantFrom(0, MILLIS_IN_A_DAY - 1),
        fc.integer({ min: 0, max: MILLIS_IN_A_DAY - 1 })
      )
    )
    .map(([day, millis]) => {
      const instant = new Date(Date.parse(spanOfDay(day).lowerBound) + millis).toISOString()
      return { written: instant, lowerBound: instant, upperBound: instant }
    })
)

/** The `effective[x]` of an Observation: a `dateTime`, or a `Period` either end of which may be open. */
type Effective =
  | { readonly dateTime: HeldDate }
  | { readonly start: HeldDate | null; readonly end: HeldDate | null }

const effectiveArbitrary: fc.Arbitrary<Effective> = fc.oneof(
  heldDateArbitrary.map((dateTime) => ({ dateTime })),
  fc
    .tuple(fc.option(heldDateArbitrary, { nil: null }), fc.option(heldDateArbitrary, { nil: null }))
    .map(([first, second]) =>
      first !== null && second !== null && first.lowerBound > second.lowerBound
        ? { start: second, end: first }
        : { start: first, end: second }
    )
)

/** The span `effective` names, `null` at an open end. */
const periodOf = (
  effective: Effective
): { readonly lowerBound: string | null; readonly upperBound: string | null } =>
  'dateTime' in effective
    ? effective.dateTime
    : {
        lowerBound: effective.start?.lowerBound ?? null,
        upperBound: effective.end?.upperBound ?? null,
      }

/** The fields of an Observation a search reads, before it is written as JSON. */
interface ObservationFields {
  readonly id: string
  readonly subject: { readonly type: (typeof SUBJECT_TYPES)[number]; readonly id: string } | null
  readonly codings: readonly { readonly system: string | null; readonly code: string }[]
  readonly status: string | null
  readonly effective: Effective | null
}

const observationArbitrary: fc.Arbitrary<ObservationFields> = fc.record({
  id: fc.stringMatching(/^[a-z0-9]{1,3}$/),
  subject: fc.option(
    fc.record({ type: fc.constantFrom(...SUBJECT_TYPES), id: fc.constantFrom(...PATIENT_IDS) }),
    { nil: null }
  ),
  codings: fc.array(
    fc.record({
      system: fc.option(fc.constantFrom(...SYSTEMS), { nil: null }),
      code: fc.constantFrom(...CODES),
    }),
    { maxLength: 2 }
  ),
  status: fc.option(fc.constantFrom(...STATUSES), { nil: null }),
  effective: fc.option(effectiveArbitrary, { nil: null }),
})

const observationsArbitrary = fc.uniqueArray(observationArbitrary, {
  selector: ({ id }) => id,
  maxLength: 16,
})

/** `effective` as the `effective[x]` element an Observation writes it in. */
const effectiveElementOf = (effective: Effective): Record<string, unknown> =>
  'dateTime' in effective
    ? { effectiveDateTime: effective.dateTime.written }
    : {
        effectivePeriod: {
          ...(effective.start === null ? {} : { start: effective.start.written }),
          ...(effective.end === null ? {} : { end: effective.end.written }),
        },
      }

/** `fields` as the Observation a client writes. */
const observationOf = ({
  id,
  subject,
  codings,
  status,
  effective,
}: ObservationFields): StoredResource.IdentifiedResource =>
  identified({
    resourceType: 'Observation',
    id,
    code: {
      coding: codings.map(({ system, code }) => (system === null ? { code } : { system, code })),
    },
    ...(subject === null ? {} : { subject: { reference: `${subject.type}/${subject.id}` } }),
    ...(status === null ? {} : { status }),
    ...(effective === null ? {} : effectiveElementOf(effective)),
  })

/** Whether `observation`'s subject is the patient `patientId`. */
const isOfPatient = (observation: ObservationFields, patientId: string): boolean =>
  observation.subject?.type === 'Patient' && observation.subject.id === patientId

/** A date a query searches by, its span, and the wider span `ap` reaches over. */
interface SearchedDate extends Span {
  readonly value: string
  readonly near: Span
}

const DAY_MILLIS = 24 * 60 * 60 * 1000

/** The instant `days` days after `instant`. */
const daysAfter = (instant: string, days: number): string =>
  new Date(Date.parse(instant) + days * DAY_MILLIS).toISOString()

/** A year, a month, a day, a minute or a second. */
const SEARCHED_DATES: readonly SearchedDate[] = [
  {
    value: '2021',
    lowerBound: '2021-01-01T00:00:00.000Z',
    upperBound: '2021-12-31T23:59:59.999Z',
    near: { lowerBound: '2020-01-01T00:00:00.000Z', upperBound: '2022-12-31T23:59:59.999Z' },
  },
  {
    value: '2022',
    lowerBound: '2022-01-01T00:00:00.000Z',
    upperBound: '2022-12-31T23:59:59.999Z',
    near: { lowerBound: '2021-01-01T00:00:00.000Z', upperBound: '2023-12-31T23:59:59.999Z' },
  },
  {
    value: '2021-02',
    lowerBound: '2021-02-01T00:00:00.000Z',
    upperBound: '2021-02-28T23:59:59.999Z',
    near: { lowerBound: '2021-01-01T00:00:00.000Z', upperBound: '2021-03-31T23:59:59.999Z' },
  },
  {
    value: '2021-03',
    lowerBound: '2021-03-01T00:00:00.000Z',
    upperBound: '2021-03-31T23:59:59.999Z',
    near: { lowerBound: '2021-02-01T00:00:00.000Z', upperBound: '2021-04-30T23:59:59.999Z' },
  },
  ...DAYS.map((day) => {
    const { lowerBound, upperBound } = spanOfDay(day)
    return {
      value: day,
      lowerBound,
      upperBound,
      near: { lowerBound: daysAfter(lowerBound, -1), upperBound: daysAfter(upperBound, 1) },
    }
  }),
  {
    value: '2021-02-28T12:00Z',
    lowerBound: '2021-02-28T12:00:00.000Z',
    upperBound: '2021-02-28T12:00:59.999Z',
    near: { lowerBound: '2021-02-28T11:50:00.000Z', upperBound: '2021-02-28T12:10:59.999Z' },
  },
  {
    value: '2021-03-01T00:00:00Z',
    lowerBound: '2021-03-01T00:00:00.000Z',
    upperBound: '2021-03-01T00:00:00.999Z',
    near: { lowerBound: '2021-02-28T23:59:50.000Z', upperBound: '2021-03-01T00:00:10.999Z' },
  },
]

/** The span the resource holds, `null` at an open end. */
type HeldSpan = ReturnType<typeof periodOf>

/** Whether the searched span holds the whole of the held one. */
const holds = (searched: Span, held: HeldSpan): boolean =>
  held.lowerBound !== null &&
  held.upperBound !== null &&
  held.lowerBound >= searched.lowerBound &&
  held.upperBound <= searched.upperBound

/** Whether some of the held span lies after the searched one. */
const reachesAfter = (searched: Span, held: HeldSpan): boolean =>
  held.upperBound === null || held.upperBound > searched.upperBound

/** Whether some of the held span lies before the searched one. */
const reachesBefore = (searched: Span, held: HeldSpan): boolean =>
  held.lowerBound === null || held.lowerBound < searched.lowerBound

/** Which held spans each prefix accepts, in the words of R4 § search.html#prefix; how near `ap` means is HFS's. */
const DATE_PREFIX_ACCEPTS: {
  readonly [Prefix in (typeof DATE_PREFIXES)[number]]: (
    searched: SearchedDate,
    held: HeldSpan
  ) => boolean
} = {
  eq: holds,
  ne: (searched, held) => !holds(searched, held),
  gt: reachesAfter,
  lt: reachesBefore,
  ge: (searched, held) => reachesAfter(searched, held) || holds(searched, held),
  le: (searched, held) => reachesBefore(searched, held) || holds(searched, held),
  sa: (searched, held) => held.lowerBound !== null && held.lowerBound > searched.upperBound,
  eb: (searched, held) => held.upperBound !== null && held.upperBound < searched.lowerBound,
  ap: ({ near }, held) =>
    (held.lowerBound === null || held.lowerBound <= near.upperBound) &&
    (held.upperBound === null || held.upperBound >= near.lowerBound),
}

/** One parameter as a client writes it, and the Observations it should find. */
interface ObservationFilter {
  readonly parameter: readonly [string, string]
  readonly accepts: (observation: ObservationFields) => boolean
}

/** A `date` value, prefixed or not, and the Observations it should find. */
const dateFilterArbitrary: fc.Arbitrary<ObservationFilter> = fc
  .tuple(
    fc.option(fc.constantFrom(...DATE_PREFIXES), { nil: null }),
    fc.constantFrom(...SEARCHED_DATES)
  )
  .map(([prefix, searched]) => ({
    parameter: ['date', `${prefix ?? ''}${searched.value}`] as const,
    accepts: (observation: ObservationFields) =>
      observation.effective !== null &&
      DATE_PREFIX_ACCEPTS[prefix ?? 'eq'](searched, periodOf(observation.effective)),
  }))

const filterArbitrary: fc.Arbitrary<ObservationFilter> = fc.oneof(
  fc.constantFrom(...PATIENT_IDS).map((patientId) => ({
    parameter: ['patient', patientId] as const,
    accepts: (observation: ObservationFields) => isOfPatient(observation, patientId),
  })),
  fc.constantFrom(...PATIENT_IDS).map((subjectId) => ({
    parameter: ['subject', subjectId] as const,
    accepts: (observation: ObservationFields) => observation.subject?.id === subjectId,
  })),
  fc
    .record({ type: fc.constantFrom(...SUBJECT_TYPES), id: fc.constantFrom(...PATIENT_IDS) })
    .map(({ type, id }) => ({
      parameter: ['subject', `${type}/${id}`] as const,
      accepts: (observation: ObservationFields) =>
        observation.subject?.type === type && observation.subject.id === id,
    })),
  fc
    .record({ system: fc.constantFrom(...SYSTEMS), code: fc.constantFrom(...CODES) })
    .map(({ system, code }) => ({
      parameter: [
        'code',
        `${TokenSearchParam.escape(system)}|${TokenSearchParam.escape(code)}`,
      ] as const,
      accepts: (observation: ObservationFields) =>
        observation.codings.some((coding) => coding.system === system && coding.code === code),
    })),
  fc.constantFrom(...CODES).map((code) => ({
    parameter: ['code', TokenSearchParam.escape(code)] as const,
    accepts: (observation: ObservationFields) =>
      observation.codings.some((coding) => coding.code === code),
  })),
  fc.constantFrom(...CODES).map((code) => ({
    parameter: ['code', `|${TokenSearchParam.escape(code)}`] as const,
    accepts: (observation: ObservationFields) =>
      observation.codings.some((coding) => coding.system === null && coding.code === code),
  })),
  fc.constantFrom(...SYSTEMS).map((system) => ({
    parameter: ['code', `${TokenSearchParam.escape(system)}|`] as const,
    accepts: (observation: ObservationFields) =>
      observation.codings.some((coding) => coding.system === system),
  })),
  fc.tuple(fc.constantFrom(...CODES), fc.constantFrom(...CODES)).map(([first, second]) => ({
    parameter: [
      'code',
      TokenSearchParam.anyOf([TokenSearchParam.escape(first), TokenSearchParam.escape(second)]),
    ] as const,
    accepts: (observation: ObservationFields) =>
      observation.codings.some((coding) => coding.code === first || coding.code === second),
  })),
  fc.constantFrom(...STATUSES).map((status) => ({
    parameter: ['status', status] as const,
    accepts: (observation: ObservationFields) => observation.status === status,
  })),
  dateFilterArbitrary,
  fc.stringMatching(/^[a-z0-9]{1,3}$/).map((id) => ({
    parameter: ['_id', id] as const,
    accepts: (observation: ObservationFields) => observation.id === id,
  }))
)

/** Every resource `server` answers `target` with, following each page's `next` link to the last. */
const everyPage = (
  server: Server.Type,
  target: string
): Effect.Effect<{ readonly pages: readonly FhirResponse[] }> =>
  Effect.iterate(
    { pages: [] as readonly FhirResponse[], next: [target] as readonly string[] },
    {
      // A server that pages forever stops here rather than hanging the test.
      while: ({ pages, next }) => Arr.isNonEmptyReadonlyArray(next) && pages.length < 64,
      body: ({ pages, next }) =>
        Effect.map(server.handle(getRequest(next[0] ?? '')), (page) => ({
          pages: [...pages, page],
          next: bundleOf(page)
            .link.filter(({ relation }) => relation === 'next')
            .map(({ url }) => url.slice(`${BASE_URL.href}/`.length)),
        })),
    }
  )

/** A `_sort` key the paging property sorts by. */
type SortKeyWritten = 'date' | '-date' | 'status' | '-status'

/** `effective`'s bound that `sortKey` sorts by, one left open before or after every date. */
const sortBoundOf = (sortKey: SortKeyWritten, effective: Effective): string => {
  const { lowerBound, upperBound } = periodOf(effective)
  return sortKey === '-date' ? (upperBound ?? '9999') : (lowerBound ?? '0000')
}

/** The value a `_sort` key sorts an Observation by: a date by where its span starts, or ends when descending. */
const sortValueOf = (
  sortKey: SortKeyWritten,
  { effective, status }: ObservationFields
): string | null => {
  if (!sortKey.endsWith('date')) return status
  return effective === null ? null : sortBoundOf(sortKey, effective)
}

/** The order one `_sort` key puts Observations in: by its value, a missing one last. */
const referenceOrderOfKey = (sortKey: SortKeyWritten): Order.Order<ObservationFields> => {
  const valueOrder = sortKey.startsWith('-') ? Order.reverse(Order.string) : Order.string
  return Order.make((left, right) => {
    const leftValue = sortValueOf(sortKey, left)
    const rightValue = sortValueOf(sortKey, right)
    if (leftValue === null || rightValue === null) {
      return Order.boolean(leftValue === null, rightValue === null)
    }
    return valueOrder(leftValue, rightValue)
  })
}

/** The order `_sort` keys put Observations in: by the first, its ties by the next, then by id. */
const referenceOrderOf = (sortKeys: readonly SortKeyWritten[]): Order.Order<ObservationFields> =>
  Order.combineAll([
    ...sortKeys.map(referenceOrderOfKey),
    Order.mapInput(Order.string, ({ id }: ObservationFields) => id),
  ])

describe('search', () => {
  it('finds exactly the resources every filter accepts, by GET and by form alike', () => {
    return fc.assert(
      fc.asyncProperty(
        observationsArbitrary,
        fc.array(filterArbitrary, { minLength: 1, maxLength: 3 }),
        async (observations, filters) => {
          // Act
          const parameters = filters.map(({ parameter }) => parameter)
          const { byGet, byForm } = await runOnServer(observations.map(observationOf), (server) =>
            Effect.all({
              byGet: server.handle(
                getRequest(
                  `Observation?${new URLSearchParams(parameters.map(([name, value]) => [name, value])).toString()}`
                )
              ),
              byForm: server.handle(searchFormRequest('Observation', parameters)),
            })
          )

          // Assert
          const expected = observations
            .filter((observation) => filters.every(({ accepts }) => accepts(observation)))
            .map(({ id }) => id)
            .toSorted()
          expect({ byGet: matchedIdsOf(byGet), byForm: matchedIdsOf(byForm) }).toEqual({
            byGet: expected,
            byForm: expected,
          })
        }
      ),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })

  it('finds exactly the resources a date value accepts, under each prefix, against dates and periods', () => {
    return fc.assert(
      fc.asyncProperty(observationsArbitrary, dateFilterArbitrary, async (observations, filter) => {
        // Act
        const answer = await runOnServer(observations.map(observationOf), (server) =>
          server.handle(
            getRequest(`Observation?${new URLSearchParams([[...filter.parameter]]).toString()}`)
          )
        )

        // Assert
        expect(matchedIdsOf(answer)).toEqual(
          observations
            .filter(filter.accepts)
            .map(({ id }) => id)
            .toSorted()
        )
      }),
      { numRuns: numRunsFor({ base: 300 }) }
    )
  })

  it('answers a search page by page, the pages in order being its sorted matches each once', () => {
    return fc.assert(
      fc.asyncProperty(
        observationsArbitrary,
        fc.option(fc.constantFrom(...PATIENT_IDS), { nil: null }),
        fc.shuffledSubarray<SortKeyWritten>(['date', '-date', 'status', '-status']),
        fc.integer({ min: 1, max: 4 }),
        async (observations, patientId, sortKeys, pageSize) => {
          // Act
          const query = [
            ...(patientId === null ? [] : [['patient', patientId]]),
            ...(sortKeys.length === 0 ? [] : [['_sort', sortKeys.join(',')]]),
          ]
          const { paged, whole } = await runOnServer(observations.map(observationOf), (server) =>
            Effect.all({
              paged: everyPage(
                server,
                `Observation?${new URLSearchParams([...query, ['_count', String(pageSize)]]).toString()}`
              ),
              whole: server.handle(
                getRequest(`Observation?${new URLSearchParams(query).toString()}`)
              ),
            })
          )

          // Assert
          const expected = observations
            .filter((observation) => patientId === null || isOfPatient(observation, patientId))
            .toSorted(referenceOrderOf(sortKeys))
            .map(({ id }) => id)
          expect({
            pages: paged.pages.flatMap(matchedIdsOf),
            whole: matchedIdsOf(whole),
            pageSizes: paged.pages.map((page) => matchedIdsOf(page).length),
          }).toEqual({
            pages: expected,
            whole: expected,
            pageSizes: Arr.chunksOf(expected, pageSize)
              .map((page) => page.length)
              .concat(expected.length === 0 ? [0] : []),
          })
        }
      ),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })

  it('refuses a parameter or sort key the type has not, with a 400 OperationOutcome', () => {
    const known = new Set([
      '_count',
      '_cursor',
      '_id',
      '_lastUpdated',
      '_sort',
      'based-on',
      'category',
      'code',
      'date',
      'identifier',
      'part-of',
      'patient',
      'status',
      'subject',
    ])
    return fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.stringMatching(/^_?[a-z][a-z-]{0,10}$/).filter((name) => !known.has(name)),
          fc.constantFrom(
            'code:text',
            'patient:Patient',
            'status:not',
            'name',
            'birthdate',
            '_include'
          )
        ),
        fc.boolean(),
        async (name, asSortKey) => {
          // Act
          const answer = await runOnServer([], (server) =>
            server.handle(
              getRequest(
                `Observation?${new URLSearchParams(asSortKey ? [['_sort', `-${name}`]] : [[name, 'x']]).toString()}`
              )
            )
          )

          // Assert
          expect({ status: answer.status, code: issueCodeOf(answer) }).toEqual({
            status: 400,
            code: 'not-supported',
          })
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it.each([
    {
      reason: "the medications app's first page, newest first",
      seeds: [
        identified({
          resourceType: 'MedicationRequest',
          id: 'm1',
          subject: { reference: 'Patient/p1' },
          authoredOn: '2024-01-02',
        }),
        identified({
          resourceType: 'MedicationRequest',
          id: 'm2',
          subject: { reference: 'Patient/p1' },
          authoredOn: '2024-03-01',
        }),
        identified({
          resourceType: 'MedicationRequest',
          id: 'm3',
          subject: { reference: 'Patient/p2' },
          authoredOn: '2024-05-01',
        }),
      ],
      target: 'MedicationRequest?patient=p1&_count=200&_sort=-authoredon',
      ids: ['m2', 'm1'],
    },
    {
      reason: "the patient picker's page, by family",
      seeds: [
        identified({ resourceType: 'Patient', id: 'a', name: [{ family: 'Zhou' }] }),
        identified({ resourceType: 'Patient', id: 'b', name: [{ family: 'émond' }] }),
        identified({ resourceType: 'Patient', id: 'c', name: [{ text: 'Nameless' }] }),
        identified({ resourceType: 'Patient', id: 'd', name: [{ family: 'Adams' }] }),
      ],
      target: 'Patient?_sort=family&_count=200',
      ids: ['d', 'a', 'b', 'c'],
    },
    {
      reason: "an exercise plan's active requests of one definition",
      seeds: [
        identified({
          resourceType: 'ServiceRequest',
          id: 'kept',
          status: 'active',
          subject: { reference: 'Patient/p1' },
          category: [{ coding: [{ system: 'https://example.org/cat', code: 'exercise' }] }],
          instantiatesCanonical: ['https://example.org/PlanDefinition/squat'],
          authoredOn: '2024-01-01',
        }),
        identified({
          resourceType: 'ServiceRequest',
          id: 'stopped',
          status: 'revoked',
          subject: { reference: 'Patient/p1' },
          category: [{ coding: [{ system: 'https://example.org/cat', code: 'exercise' }] }],
          instantiatesCanonical: ['https://example.org/PlanDefinition/squat'],
        }),
        identified({
          resourceType: 'ServiceRequest',
          id: 'of-one-version',
          status: 'active',
          subject: { reference: 'Patient/p1' },
          category: [{ coding: [{ system: 'https://example.org/cat', code: 'exercise' }] }],
          instantiatesCanonical: ['https://example.org/PlanDefinition/squat|2'],
        }),
      ],
      target: `ServiceRequest?patient=p1&category=${encodeURIComponent('https://example.org/cat|exercise')}&instantiates-canonical=${encodeURIComponent('https://example.org/PlanDefinition/squat')}&status=active&_sort=authored&_count=200`,
      ids: ['kept'],
    },
    {
      reason: 'the observations made under one request',
      seeds: [
        identified({
          resourceType: 'Observation',
          id: 'set-1',
          basedOn: [{ reference: 'ServiceRequest/sr-1' }],
        }),
        identified({
          resourceType: 'Observation',
          id: 'set-2',
          partOf: [{ reference: 'Procedure/pr-1' }],
        }),
      ],
      target: 'Observation?based-on=ServiceRequest%2Fsr-1&_sort=date&_count=200',
      ids: ['set-1'],
    },
    {
      reason: 'the plan definitions on one topic',
      seeds: [
        identified({
          resourceType: 'PlanDefinition',
          id: 'pd',
          topic: [{ coding: [{ system: 'https://example.org/t', code: 'lift' }] }],
        }),
        identified({ resourceType: 'PlanDefinition', id: 'other' }),
      ],
      target: `PlanDefinition?topic=${encodeURIComponent('https://example.org/t|lift')}&_count=200`,
      ids: ['pd'],
    },
    {
      reason: 'the source files of either category, newest first',
      seeds: [
        identified({
          resourceType: 'DocumentReference',
          id: 'old',
          date: '2023-01-01T00:00:00Z',
          category: [{ coding: [{ code: 'a' }] }],
        }),
        identified({
          resourceType: 'DocumentReference',
          id: 'new',
          date: '2024-01-01T00:00:00Z',
          category: [{ coding: [{ code: 'b' }] }],
        }),
        identified({
          resourceType: 'DocumentReference',
          id: 'neither',
          category: [{ coding: [{ code: 'c' }] }],
        }),
      ],
      target: 'DocumentReference?category=a,b&_sort=-date&_count=200',
      ids: ['new', 'old'],
    },
    {
      reason: 'the patients born in either of two periods',
      seeds: [
        identified({ resourceType: 'Patient', id: 'born', birthDate: '1980-02-03' }),
        identified({ resourceType: 'Patient', id: 'later', birthDate: '1980-03-01' }),
        identified({ resourceType: 'Patient', id: 'unknown' }),
      ],
      target: 'Patient?_count=200&birthdate=1980-02,1999',
      ids: ['born'],
    },
    {
      reason:
        'the patients any part of whose name starts with either value, one holding a comma, folded',
      seeds: [
        identified({
          resourceType: 'Patient',
          id: 'named',
          name: [{ given: ['Ånne'], family: 'Smith, Jr' }],
        }),
        identified({ resourceType: 'Patient', id: 'given', name: [{ given: ['Anne-Marie'] }] }),
        identified({ resourceType: 'Patient', id: 'other', name: [{ family: 'Smith' }] }),
      ],
      target: `Patient?_count=200&name=${encodeURIComponent(StringSearchParam.anyOf(['SMITH, j', 'anne']))}`,
      ids: ['given', 'named'],
    },
    {
      reason: 'a type with no row of its own, by id',
      seeds: [
        identified({ resourceType: 'Encounter', id: 'e1' }),
        identified({ resourceType: 'Encounter', id: 'e2' }),
      ],
      target: 'Encounter?_id=e2',
      ids: ['e2'],
    },
  ])('answers $reason', async ({ seeds, target, ids }) => {
    // Act
    const answer = await runOnServer(seeds, (server) => server.handle(getRequest(target)))

    // Assert
    expect({ status: answer.status, ids: matchedIdsOf(answer) }).toEqual({ status: 200, ids })
  })

  it('answers each match with its absolute fullUrl, and a next link whose cursor the typed client reads', async () => {
    // Act
    const { first, second } = await runOnServer(
      [
        identified({
          resourceType: 'Patient',
          id: 'p1',
          identifier: [{ system: 'urn:mrn', value: '1' }],
        }),
        identified({
          resourceType: 'Patient',
          id: 'p2',
          identifier: [{ system: 'urn:mrn', value: '2' }],
        }),
        identified({
          resourceType: 'Patient',
          id: 'p3',
          identifier: [{ system: 'urn:mrn', value: '3' }],
        }),
      ],
      (server) =>
        Effect.gen(function* () {
          const firstPage = yield* server.handle(
            searchFormRequest('Patient', [
              ['identifier', 'urn:mrn|1,urn:mrn|3,2'],
              ['_count', '2'],
            ])
          )
          const pageToken = Option.getOrThrow(
            yield* Effect.orDie(nextPageToken(bundleOf(firstPage).link))
          )
          const secondPage = yield* server.handle(
            searchFormRequest('Patient', [
              ['identifier', 'urn:mrn|1,urn:mrn|3,2'],
              ['_count', '2'],
              [CURSOR_PARAM, pageToken],
            ])
          )
          return { first: firstPage, second: secondPage }
        })
    )

    // Assert
    const firstBundle = bundleOf(first)
    expect({
      type: firstBundle.type,
      entries: firstBundle.entry.map(({ fullUrl, search }) => ({
        fullUrl: fullUrl?.href,
        mode: search?.mode,
      })),
      next: firstBundle.link.filter(({ relation }) => relation === 'next').map(({ url }) => url),
      secondIds: matchedIdsOf(second),
      secondLinks: bundleOf(second).link.map(({ relation }) => relation),
    }).toEqual({
      type: 'searchset',
      entries: [
        { fullUrl: `${BASE_URL.href}/Patient/p1`, mode: 'match' },
        { fullUrl: `${BASE_URL.href}/Patient/p2`, mode: 'match' },
      ],
      next: [
        `${BASE_URL.href}/Patient?identifier=urn%3Amrn%7C1%2Curn%3Amrn%7C3%2C2&_count=2&_cursor=2`,
      ],
      secondIds: ['p3'],
      secondLinks: ['self', 'previous', 'first'],
    })
  })

  it('never reads to the typed client as at its last page when sorted by several keys, which page by _offset', async () => {
    // Act
    const firstPage = await runOnServer(
      ['p1', 'p2'].map((id) => identified({ resourceType: 'Patient', id })),
      (server) => server.handle(getRequest('Patient?_sort=family,birthdate&_count=1'))
    )

    // Assert
    expect(nextPageToken(bundleOf(firstPage).link)).toMatchObject({
      _tag: 'Left',
      left: {
        _tag: 'NextLinkWithoutCursor',
        url: `${BASE_URL.href}/Patient?_sort=family%2Cbirthdate&_count=1&_offset=1`,
      },
    })
  })

  it.each([
    { reason: 'a date that is no date', target: 'Observation?date=yesterday' },
    { reason: 'an empty value', target: 'Observation?status=' },
    { reason: 'a token of two bars', target: 'Observation?code=a|b|c' },
    {
      reason: 'a form sent to an address with parameters',
      target: 'Observation/_search?patient=p1',
      method: 'POST',
    },
    { reason: 'a page size that is no number', target: 'Observation?_count=ten' },
    { reason: 'a cursor that is no offset', target: 'Observation?_cursor=-1' },
  ])('refuses $reason as an invalid value', async ({ target, method = 'GET' }) => {
    // Act
    const answer = await runOnServer([], (server) =>
      server.handle({ ...getRequest(target), method })
    )

    // Assert
    expect({ status: answer.status, code: issueCodeOf(answer) }).toEqual({
      status: 400,
      code: 'invalid',
    })
  })
})
