import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import {
  type FhirResourceWithoutId,
  Observation,
  Patient,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Extraction, type SourceDescriptor } from '@wildflowerhealthio/http-extraction-fundamentals'
import { makeExtractionInput } from '@wildflowerhealthio/http-extraction-fundamentals/test-helpers'
import { Effect, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  fieldsNotReadInEach,
  observationsByStatus,
  observationsStateAStatus,
  ofFhirRecords,
  searchEntriesByType,
  searchPagesByPlace,
} from './fhir-server-decode-diagnostics.ts'
import { fhirR4Source } from './source.ts'

/**
 * Covers the FHIR server source's questions: each answered from a body as
 * parsed JSON, or from the source's records response by response, and the
 * word each thing is counted under.
 */

const ROOT = 'https://fhir.example/R4'

/**
 * A GET of `url` answered with `body`, as the source's questions read it:
 * the request beside the records the claiming kind parsed and detached.
 */
const servedAt = (
  url: string,
  body: object
): SourceDescriptor.ResponseResources<FhirResourceWithoutId> => {
  const request = makeExtractionInput({ url, body: JSON.stringify(body) })
  const outcome = Option.match(
    Extraction.routeTo(fhirR4Source.responseKinds, url, request.method),
    {
      onNone: () =>
        Effect.succeed<Extraction.ParseOutcome<FhirResourceWithoutId>>({ _tag: 'bodyAbsent' }),
      onSome: ({ kind }) => Extraction.parseWith(kind, request),
    }
  ).pipe(Effect.runSync)
  return {
    url,
    method: request.method,
    resources: outcome._tag === 'resources' ? outcome.resources : [],
  }
}

/** A question's answer from `read`, as its counts. */
const countsOf = <Read>(
  question: DecodeDiagnosticQuestion.Answerable<Read>,
  read: Read
): readonly (readonly [string, number])[] => [
  ...DecodeDiagnosticQuestion.ask(question, read).answer,
]

const observation = (fields: object): object => ({
  resourceType: 'Observation',
  status: 'final',
  code: { text: 'Glucose' },
  ...fields,
})

/** A search page holding `resources`, linked to the pages named in `relations`. */
const searchPage = (relations: readonly string[], resources: readonly object[]): object => ({
  resourceType: 'Bundle',
  type: 'searchset',
  link: [
    { relation: 'self', url: `${ROOT}/Observation?patient=1` },
    ...relations.map((relation) => ({ relation, url: `${ROOT}/Observation?page=2` })),
  ],
  entry: resources.map((resource) => ({ resource })),
})

describe('fhir-server/search-pages-by-place', () => {
  it('counts each page by its place in its search, by its next and previous links', () => {
    const pages = [
      searchPage([], []),
      searchPage(['next'], []),
      searchPage(['previous', 'next'], []),
      searchPage(['prev'], []),
    ]
    expect(pages.map((page) => countsOf(searchPagesByPlace, page))).toEqual([
      [['the only page', 1]],
      [['the first of several', 1]],
      [['a middle page', 1]],
      [['the last of several', 1]],
    ])
  })

  it('looks at nothing in a body that is no search page', () => {
    expect(countsOf(searchPagesByPlace, observation({}))).toEqual([])
  })
})

describe('fhir-server/search-entries-by-type', () => {
  it('counts each entry’s resource by its type, a type R4 does not define as other', () => {
    const page = {
      ...searchPage([], []),
      entry: [
        { resource: observation({}) },
        { resource: { resourceType: 'Patient' } },
        { resource: { resourceType: 'PrescriptionOrder' } },
        { search: { mode: 'outcome' } },
      ],
    }
    expect(countsOf(searchEntriesByType, page)).toEqual([
      ['Observation', 1],
      ['Patient', 1],
      ['other', 1],
    ])
  })

  it('counts a page of Observations under the one word it expects', () => {
    expect(countsOf(searchEntriesByType, searchPage([], [observation({})]))).toEqual([
      ['Observation', 1],
    ])
  })

  it('counts the other entries of a page with one that is no object', () => {
    const page = { ...searchPage([], []), entry: [{ resource: observation({}) }, null, 'x'] }
    expect([countsOf(searchEntriesByType, page), countsOf(observationsStateAStatus, page)]).toEqual(
      [[['Observation', 1]], [['yes', 1]]]
    )
  })

  it('looks at nothing in a single Observation', () => {
    expect(countsOf(searchEntriesByType, observation({}))).toEqual([])
  })
})

describe('fhir-server/observations-state-a-status', () => {
  it('asks it of each Observation a search page holds', () => {
    const withoutStatus = { resourceType: 'Observation', code: { text: 'Glucose' } }
    expect(
      countsOf(
        observationsStateAStatus,
        searchPage([], [observation({}), withoutStatus, { resourceType: 'Patient' }])
      )
    ).toEqual([
      ['yes', 1],
      ['no', 1],
    ])
  })

  it('counts a null status as stated, since its schema refuses it', () => {
    expect(countsOf(observationsStateAStatus, observation({ status: null }))).toEqual([['yes', 1]])
  })

  it('asks it of a single Observation, and of nothing else', () => {
    expect([
      countsOf(observationsStateAStatus, observation({})),
      countsOf(observationsStateAStatus, { resourceType: 'Patient' }),
    ]).toEqual([[['yes', 1]], []])
  })
})

describe('fhir-server/observations-by-status', () => {
  /** The words an answer from Observations stating `statuses` holds that the question did not expect. */
  const unexpectedOf = (statuses: readonly unknown[]): readonly (readonly [string, number])[] => [
    ...DecodeDiagnosticQuestion.unexpectedCountsOf(
      DecodeDiagnosticQuestion.ask(
        observationsByStatus,
        searchPage(
          [],
          statuses.map((status) => observation({ status }))
        )
      )
    ),
  ]

  it('counts the status of each Observation that states one', () => {
    const withoutStatus = { resourceType: 'Observation', code: { text: 'Glucose' } }
    const page = searchPage(
      [],
      [
        observation({}),
        observation({}),
        observation({ status: 'amended' }),
        withoutStatus,
        observation({ status: null }),
        { resourceType: 'Patient', status: 'final' },
      ]
    )
    expect(countsOf(observationsByStatus, page)).toEqual([
      ['final', 2],
      ['amended', 1],
      ['other', 1],
    ])
  })

  it('expects every status the schema reads, `unknown` among them', () => {
    expect(unexpectedOf(['registered', 'entered-in-error', 'unknown'])).toEqual([])
  })

  it('does not expect a status R4 does not define, shown only when it may be', () => {
    expect(unexpectedOf(['Final', 'resulted', 'Zebediah Quinnell', '1931-07-14', 7])).toEqual([
      ['Final', 1],
      ['resulted', 1],
      ['other', 3],
    ])
  })
})

describe('fhir-server/fields-not-read', () => {
  it('names each field the schema does not read under the resource’s type, at any depth', () => {
    const patient = {
      resourceType: 'Patient',
      name: [{ family: 'Quinnell', nickname: 'Q' }],
      favouriteColour: 'green',
      maritalStatus: { text: 'M', confirmedBy: 'self' },
    }
    expect(countsOf(fieldsNotReadInEach('Patient', Patient.Schema), patient)).toEqual([
      ['Patient.favouriteColour', 1],
      ['Patient.maritalStatus.confirmedBy', 1],
      ['Patient.name[].nickname', 1],
    ])
  })

  it('counts a resource whose every field is read as one, and nothing in a body of another type', () => {
    expect([
      countsOf(fieldsNotReadInEach('Patient', Patient.Schema), { resourceType: 'Patient' }),
      countsOf(fieldsNotReadInEach('Patient', Patient.Schema), {
        resourceType: 'OperationOutcome',
        issue: [{ severity: 'error', code: 'not-found' }],
      }),
    ]).toEqual([[['every field read', 1]], []])
  })

  it('asks it of each Observation a search page holds, summed, into its choice elements', () => {
    const page = searchPage(
      [],
      [
        observation({ reportedBy: 'x', valueQuantity: { value: 1, precision: 2 } }),
        observation({ reportedBy: 'y' }),
      ]
    )
    expect(countsOf(fieldsNotReadInEach('Observation', Observation.Schema), page)).toEqual([
      ['Observation.reportedBy', 2],
      ['Observation.valueQuantity.precision', 1],
    ])
  })
})

/** Each records question's id beside its answer's counts, from `responses`. */
const recordAnswersOf = (
  responses: readonly SourceDescriptor.ResponseResources<FhirResourceWithoutId>[]
): Readonly<Record<string, readonly (readonly [string, number])[]>> =>
  Object.fromEntries(ofFhirRecords.map((question) => [question.id, countsOf(question, responses)]))

describe('fhirR4Source.questions', () => {
  it('counts each reference by how it was written, under the root of its response’s URL', () => {
    const written = servedAt(
      `${ROOT}/Observation/obs-1`,
      observation({
        id: 'obs-1',
        subject: { reference: 'Patient/pat-1' },
        performer: [
          { reference: `${ROOT}/Practitioner/pr-1` },
          { reference: `${ROOT}/Binary/b1` },
          { reference: '#performer' },
          { reference: 'urn:uuid:0c3e4b4c-8a8b-4f9a-9a0e-6f0f0f0f0f0f' },
          { reference: 'Practitioner/pr-1/_history/2' },
          { reference: 'https://elsewhere.example/fhir/Practitioner/pr-9' },
          { reference: 'PrescriptionOrder/rx-1' },
          // Under the root, but kept by detaching, which could not read them.
          { reference: `${ROOT}/Patient/pat_1` },
          { reference: `${ROOT}/PrescriptionOrder/1` },
          { reference: `${ROOT}/Practitioner?name=x` },
          // No literal, written so by the server: not looked at.
          { identifier: { system: 'https://hospital.example/staff', value: 'pr-3' } },
        ],
      })
    )
    expect(recordAnswersOf([written])).toEqual({
      'fhir-server/references-are-under-one-root': [
        ['relative or under the server’s root', 3],
        ['contained', 1],
        ['urn', 1],
        ['versioned', 1],
        ['another server', 1],
        ['other', 4],
      ],
      'fhir-server/servers-in-an-archive': [['one', 1]],
    })
  })

  it('counts the references of a record served with no id under its response’s root', () => {
    const keyless = servedAt(
      `${ROOT}/Observation/obs-1`,
      observation({
        subject: { reference: 'Patient/pat-1' },
        performer: [{ reference: `${ROOT}/Binary/b1` }],
      })
    )
    expect(recordAnswersOf([keyless])).toEqual({
      'fhir-server/references-are-under-one-root': [['relative or under the server’s root', 2]],
      'fhir-server/servers-in-an-archive': [['one', 1]],
    })
  })

  it('counts one root for a record whose own identifier looks like another server’s key', () => {
    const lookalike = servedAt(`${ROOT}/Patient/pat-1`, {
      resourceType: 'Patient',
      identifier: [{ system: 'https://elsewhere.example/fhir/Patient', value: 'pat-1' }],
    })
    const result = servedAt(`${ROOT}/Observation/obs-1`, observation({ id: 'obs-1' }))
    expect(recordAnswersOf([lookalike, result])['fhir-server/servers-in-an-archive']).toEqual([
      ['one', 1],
    ])
  })

  it('counts one root for a server written with an upper-case host or a default port', () => {
    const shouted = servedAt(
      'https://FHIR.Example:443/R4/Observation/obs-1',
      observation({ id: 'obs-1', subject: { reference: 'Patient/pat-1' } })
    )
    const plain = servedAt(`${ROOT}/Patient/pat-1`, { resourceType: 'Patient', id: 'pat-1' })
    expect(recordAnswersOf([shouted, plain])).toEqual({
      'fhir-server/references-are-under-one-root': [['relative or under the server’s root', 1]],
      'fhir-server/servers-in-an-archive': [['one', 1]],
    })
  })

  it('counts an archive with records under two roots as several', () => {
    const fromRoot = servedAt(`${ROOT}/Patient/pat-1`, { resourceType: 'Patient', id: 'pat-1' })
    const fromCompartment = servedAt(
      `${ROOT}/Patient/pat-1/Observation?code=glucose`,
      searchPage([], [observation({ id: 'obs-1' })])
    )
    expect(
      recordAnswersOf([fromRoot, fromCompartment])['fhir-server/servers-in-an-archive']
    ).toEqual([['several', 1]])
  })

  it('counts no root for a response that held no record', () => {
    const patient = servedAt(`${ROOT}/Patient/pat-1`, { resourceType: 'Patient', id: 'pat-1' })
    const emptySearch = servedAt(`${ROOT}/Patient/pat-1/Observation?code=x`, searchPage([], []))
    expect(recordAnswersOf([patient, emptySearch])['fhir-server/servers-in-an-archive']).toEqual([
      ['one', 1],
    ])
  })

  it('looks at nothing in an archive with no response', () => {
    expect(recordAnswersOf([])).toEqual({
      'fhir-server/references-are-under-one-root': [],
      'fhir-server/servers-in-an-archive': [],
    })
  })
})

describe('the FHIR server source’s answers', () => {
  it('show no personal value or URL from a body or a record, a copied word only in its bound', () => {
    const personalValues = [
      'Zebediah',
      'Quinnell',
      '1931-07-14',
      'MRN-88231',
      '555-0142',
      '42 Wren Lane',
      'clinic-quinnell',
      'pat-zq',
    ]
    const root = 'https://clinic-quinnell.example/fhir'
    const patientBody = {
      resourceType: 'Patient',
      id: 'pat-zq',
      identifier: [{ system: `${root}/mrn`, value: 'MRN-88231' }],
      name: [{ given: ['Zebediah'], family: 'Quinnell' }],
      birthDate: '1931-07-14',
      telecom: [{ system: 'phone', value: '555-0142' }],
      address: [{ line: ['42 Wren Lane'] }],
      // Unread keys that are personal values: one an answer may not show,
      // and one in identifier shape, which it shows (`CopiedName`'s limit).
      'Zebediah Quinnell': true,
      Marchetti: true,
    }
    const resultBody = observation({
      id: 'obs-zq',
      subject: { reference: `${root}/Patient/pat-zq`, display: 'Zebediah Quinnell' },
      note: [{ text: 'Zebediah Quinnell, 42 Wren Lane' }],
    })
    const page = {
      ...searchPage(['next'], [resultBody]),
      entry: [{ resource: resultBody }, { resource: { resourceType: 'Quinnell' } }],
    }
    const bodies = [patientBody, resultBody, page]
    const responses = [
      servedAt(`${root}/Patient/pat-zq`, patientBody),
      servedAt(`${root}/Observation/obs-zq`, resultBody),
    ]

    const words = [
      ...fhirR4Source.responseKinds
        .flatMap(({ bodyQuestions }) => bodyQuestions)
        .flatMap((question) => bodies.flatMap((body) => countsOf(question, body))),
      ...fhirR4Source.questions.flatMap((question) => countsOf(question, responses)),
    ].map(([word]) => word)

    // Anchored to presences: the page, the reference, the copied words.
    expect(words).toEqual(
      expect.arrayContaining([
        'the first of several',
        'relative or under the server’s root',
        'other',
        'Patient.Marchetti',
      ])
    )
    expect(personalValues.filter((value) => words.some((word) => word.includes(value)))).toEqual([])
  })
})
