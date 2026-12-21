import { CURSOR_PARAM, nextPageToken } from '@wildflowerhealthio/fhir-r4/clients'
import { StringSearchParam, TokenSearchParam } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Effect, FastCheck as fc, Order, Array as Arr } from 'effect'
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
/** Systems and codes carrying the characters a search value escapes. */
const SYSTEMS = ['http://loinc.org', 'urn:a|b,c'] as const
const CODES = ['1234-5', 'a,b', 'x|y', 'back\\slash', '$sign'] as const
const STATUSES = ['final', 'preliminary', 'amended'] as const

/** The fields of an Observation a search reads, before it is written as JSON. */
interface ObservationFields {
  readonly id: string
  readonly patientId: string | null
  readonly codings: readonly { readonly system: string | null; readonly code: string }[]
  readonly status: string | null
  /** An instant, as `toISOString` writes it, so two compare as text. */
  readonly effective: string | null
}

const instantArbitrary = fc
  .integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2022, 11, 31, 23, 59, 59, 999) })
  .map((millis) => new Date(millis).toISOString())

const dayArbitrary = instantArbitrary.map((instant) => instant.slice(0, 10))

const observationArbitrary: fc.Arbitrary<ObservationFields> = fc.record({
  id: fc.stringMatching(/^[a-z0-9]{1,3}$/),
  patientId: fc.option(fc.constantFrom(...PATIENT_IDS), { nil: null }),
  codings: fc.array(
    fc.record({
      system: fc.option(fc.constantFrom(...SYSTEMS), { nil: null }),
      code: fc.constantFrom(...CODES),
    }),
    { maxLength: 2 }
  ),
  status: fc.option(fc.constantFrom(...STATUSES), { nil: null }),
  effective: fc.option(instantArbitrary, { nil: null }),
})

const observationsArbitrary = fc.uniqueArray(observationArbitrary, {
  selector: ({ id }) => id,
  maxLength: 16,
})

/** `fields` as the Observation a client writes. */
const observationOf = ({
  id,
  patientId,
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
    ...(patientId === null ? {} : { subject: { reference: `Patient/${patientId}` } }),
    ...(status === null ? {} : { status }),
    ...(effective === null ? {} : { effectiveDateTime: effective }),
  })

/** One parameter as a client writes it, and the Observations it should find. */
interface ObservationFilter {
  readonly parameter: readonly [string, string]
  readonly accepts: (observation: ObservationFields) => boolean
}

const filterArbitrary: fc.Arbitrary<ObservationFilter> = fc.oneof(
  fc.constantFrom(...PATIENT_IDS).map((patientId) => ({
    parameter: ['patient', patientId] as const,
    accepts: (observation: ObservationFields) => observation.patientId === patientId,
  })),
  fc.constantFrom(...PATIENT_IDS).map((patientId) => ({
    parameter: ['subject', `Patient/${patientId}`] as const,
    accepts: (observation: ObservationFields) => observation.patientId === patientId,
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
  fc.constantFrom('2020', '2021', '2022').map((year) => ({
    parameter: ['date', year] as const,
    accepts: (observation: ObservationFields) => observation.effective?.startsWith(year) === true,
  })),
  dayArbitrary.map((day) => ({
    parameter: ['date', `ge${day}`] as const,
    accepts: (observation: ObservationFields) =>
      observation.effective !== null && observation.effective >= `${day}T00:00:00.000Z`,
  })),
  dayArbitrary.map((day) => ({
    parameter: ['date', `gt${day}`] as const,
    accepts: (observation: ObservationFields) =>
      observation.effective !== null && observation.effective > `${day}T23:59:59.999Z`,
  })),
  dayArbitrary.map((day) => ({
    parameter: ['date', `lt${day}`] as const,
    accepts: (observation: ObservationFields) =>
      observation.effective !== null && observation.effective < `${day}T00:00:00.000Z`,
  })),
  dayArbitrary.map((day) => ({
    parameter: ['date', `le${day}`] as const,
    accepts: (observation: ObservationFields) =>
      observation.effective !== null && observation.effective <= `${day}T23:59:59.999Z`,
  })),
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

/** The order a `_sort` key puts Observations in: by its field, a missing one last, ties by id. */
const referenceOrderOf = (sortKey: SortKeyWritten | null): Order.Order<ObservationFields> => {
  const byId = Order.mapInput(Order.string, ({ id }: ObservationFields) => id)
  if (sortKey === null) return byId
  const field = sortKey.endsWith('date') ? 'effective' : 'status'
  const fieldOrder = sortKey.startsWith('-') ? Order.reverse(Order.string) : Order.string
  return Order.combine(
    Order.make<ObservationFields>((left, right) => {
      const leftValue = left[field]
      const rightValue = right[field]
      if (leftValue === null || rightValue === null) {
        return Order.boolean(leftValue === null, rightValue === null)
      }
      return fieldOrder(leftValue, rightValue)
    }),
    byId
  )
}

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

  it('answers a search page by page, the pages in order being its sorted matches each once', () => {
    return fc.assert(
      fc.asyncProperty(
        observationsArbitrary,
        fc.option(fc.constantFrom(...PATIENT_IDS), { nil: null }),
        fc.constantFrom<SortKeyWritten | null>('date', '-date', 'status', '-status', null),
        fc.integer({ min: 1, max: 4 }),
        async (observations, patientId, sortKey, pageSize) => {
          // Act
          const query = [
            ...(patientId === null ? [] : [['patient', patientId]]),
            ...(sortKey === null ? [] : [['_sort', sortKey]]),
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
            .filter((observation) => patientId === null || observation.patientId === patientId)
            .toSorted(referenceOrderOf(sortKey))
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
      ids: ['d', 'b', 'a', 'c'],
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
          instantiatesCanonical: ['https://example.org/PlanDefinition/squat|2'],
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
      reason: 'the patients whose name starts with a value holding a comma, folded',
      seeds: [
        identified({
          resourceType: 'Patient',
          id: 'named',
          name: [{ given: ['Ånne'], family: 'Smith, Jr' }],
        }),
        identified({ resourceType: 'Patient', id: 'other', name: [{ family: 'Smith' }] }),
      ],
      target: `Patient?_count=200&name=${encodeURIComponent(StringSearchParam.anyOf(['SMITH, j', 'anne']))}`,
      ids: ['named'],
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
          const pageToken = nextPageToken(bundleOf(firstPage).link) ?? ''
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
      next: firstBundle.link.map(({ relation, url }) => ({ relation, url })),
      secondIds: matchedIdsOf(second),
      secondLinks: bundleOf(second).link,
    }).toEqual({
      type: 'searchset',
      entries: [
        { fullUrl: `${BASE_URL.href}/Patient/p1`, mode: 'match' },
        { fullUrl: `${BASE_URL.href}/Patient/p2`, mode: 'match' },
      ],
      next: [
        {
          relation: 'next',
          url: `${BASE_URL.href}/Patient?identifier=urn%3Amrn%7C1%2Curn%3Amrn%7C3%2C2&_count=2&_cursor=2`,
        },
      ],
      secondIds: ['p3'],
      secondLinks: [],
    })
  })

  it.each([
    { reason: 'a date that is no date', target: 'Observation?date=yesterday' },
    { reason: 'an empty value', target: 'Observation?status=' },
    { reason: 'a token of two bars', target: 'Observation?code=a|b|c' },
    { reason: 'a page of no matches', target: 'Observation?_count=0' },
    { reason: 'a page size that is no number', target: 'Observation?_count=ten' },
    { reason: 'a cursor that is no offset', target: 'Observation?_cursor=-1' },
  ])('refuses $reason as an invalid value', async ({ target }) => {
    // Act
    const answer = await runOnServer([], (server) => server.handle(getRequest(target)))

    // Assert
    expect({ status: answer.status, code: issueCodeOf(answer) }).toEqual({
      status: 400,
      code: 'invalid',
    })
  })
})
