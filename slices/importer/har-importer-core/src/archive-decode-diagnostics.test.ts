import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { fhirR4Source, ServerRecord } from '@wildflowerhealthio/fhir-r4-source'
import { type FhirResourceWithoutId, Patient } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type Extraction,
  HttpResponseKind,
  SourceDescriptor,
  Specificity,
} from '@wildflowerhealthio/http-extraction-fundamentals'
import { makeExtractionInput } from '@wildflowerhealthio/http-extraction-fundamentals/test-helpers'
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { askAboutArchive } from './archive-decode-diagnostics.ts'
import { fhirSources } from './fhir-pool.ts'
import chromeHar from './fixtures/chrome-fhir-capture.har.json' with { type: 'json' }
import rexallHar from './fixtures/rexall-be-well.generated.har.json' with { type: 'json' }
import shoppersHar from './fixtures/shoppers-drugmart.generated.har.json' with { type: 'json' }
import { harImporter } from './har-importer.ts'
import { preview } from './review.ts'

/**
 * Covers what a HAR decode answers about its archive: the archive's own
 * questions about every response and how it fared, each claiming kind's
 * body questions summed across the archive, and each source's questions
 * about its records, response by response, before they merge.
 */

const ROOT = 'https://fhir.example/R4'

const PORTAL = 'https://portal.example'

const decodePatient = Schema.decodeUnknownSync(Patient.Schema)

/** A portal patient body, `{ id, name }`, as a Patient keyed in the portal's system. */
const portalPatientOf = (body: string): FhirResourceWithoutId => {
  const { id, name } = Schema.decodeUnknownSync(
    Schema.parseJson(Schema.Struct({ id: Schema.String, name: Schema.String }))
  )(body)
  return ServerRecord.withServerIdsAsKeys(PORTAL)(
    decodePatient({ resourceType: 'Patient', id, name: [{ text: name }] })
  )
}

/** A portal source whose two feeds merge, asking how many of its responses held a record. */
const portalSource = SourceDescriptor.make<FhirResourceWithoutId>({
  name: 'portal',
  display: { title: 'Portal', description: 'A sample portal.' },
  responseKinds: [
    HttpResponseKind.make({
      name: 'PortalPatientKind',
      tryRecognize: (url) =>
        url.startsWith(`${PORTAL}/patient/`)
          ? Option.some({ specificity: Specificity.PORTAL })
          : Option.none(),
      parse: (response) => Effect.succeed([portalPatientOf(response.text())]),
      bodyQuestions: [],
    }),
  ],
  mergeResources: (_earlier, later) => later,
  questions: [
    DecodeDiagnosticQuestion.answerable(
      DecodeDiagnosticQuestion.make({
        id: 'portal/responses-hold-records',
        asks: 'Does each response hold a record?',
        tells: 'Responses.',
      }),
      (responses: readonly SourceDescriptor.ResponseResources<FhirResourceWithoutId>[]) =>
        DecodeDiagnosticQuestion.countYesOrNo(responses, ({ resources }) => resources.length > 0)
    ),
  ],
})

const sources = [fhirR4Source, portalSource]

/** Each answered question's id beside its answer's counts, in the order given. */
const answersOf = (
  responses: readonly Extraction.HttpResponseDataInput[]
): readonly (readonly [string, readonly (readonly [string, number])[]])[] =>
  askAboutArchive(
    sources,
    Effect.runSync(preview(SourceDescriptor.poolOf(sources), responses))
  ).map(({ id, answer }) => [id, [...answer]])

const patientBody = (family: string): string =>
  JSON.stringify({ resourceType: 'Patient', id: 'p-1', name: [{ family }], nickname: 'Ade' })

/** An archive that exercises every archive question once. */
const archive: readonly Extraction.HttpResponseDataInput[] = [
  makeExtractionInput({ id: 'r-a', url: `${ROOT}/Patient/p-1`, body: patientBody('Okafor') }),
  // The same Patient read again, written differently.
  makeExtractionInput({
    id: 'r-b',
    url: `${ROOT}/Patient/p-1?_format=json`,
    body: patientBody('Okafor-Reyes'),
  }),
  makeExtractionInput({
    id: 'r-c',
    url: `${ROOT}/Observation/o-1`,
    status: 404,
    body: JSON.stringify({
      resourceType: 'OperationOutcome',
      issue: [{ severity: 'error', code: 'not-found' }],
    }),
  }),
  makeExtractionInput({
    id: 'r-d',
    url: `${ROOT}/Observation/o-2`,
    status: 304,
    body: '',
    bodyAbsent: true,
  }),
  makeExtractionInput({
    id: 'r-e',
    url: `${ROOT}/MedicationRequest?patient=p-1`,
    body: JSON.stringify({
      resourceType: 'Bundle',
      type: 'searchset',
      entry: [
        { resource: { resourceType: 'MedicationRequest' } },
        { resource: { resourceType: 'MedicationRequest' } },
      ],
    }),
  }),
  makeExtractionInput({ id: 'r-f', url: `${PORTAL}/styles.css`, body: 'body { margin: 0 }' }),
  makeExtractionInput({ id: 'r-g', url: `${PORTAL}/config.json`, body: '{"ok":true}' }),
  // Byte for byte the first response: a duplicate, which no kind claims.
  makeExtractionInput({ id: 'r-h', url: `${ROOT}/Patient/p-1`, body: patientBody('Okafor') }),
  // The portal's two feeds of one patient, which its merge makes one record of.
  makeExtractionInput({ id: 'r-i', url: `${PORTAL}/patient/7`, body: '{"id":"7","name":"A"}' }),
  makeExtractionInput({ id: 'r-j', url: `${PORTAL}/patient/7?v=2`, body: '{"id":"7","name":"B"}' }),
]

describe('askAboutArchive', () => {
  it('answers the archive’s questions, the kinds’ body questions summed, then each source’s', () => {
    expect(answersOf(archive)).toEqual([
      [
        'har/claimed-responses-by-status',
        [
          ['2xx', 4],
          ['4xx', 1],
          ['3xx', 1],
        ],
      ],
      [
        'har/claimed-responses-by-outcome',
        [
          ['PatientResponseKind: read', 2],
          ['ObservationResponseKind: not parsed', 1],
          ['ObservationResponseKind: no body', 1],
          ['PortalPatientKind: read', 2],
        ],
      ],
      [
        'har/claimed-responses-are-read',
        [
          ['yes', 4],
          ['no', 2],
        ],
      ],
      [
        'har/unclaimed-fhir-by-type',
        [
          ['Bundle', 1],
          ['MedicationRequest', 2],
        ],
      ],
      // The portal's two accounts merge, so only the FHIR server's are compared.
      ['har/records-read-twice-agree', [['no', 1]]],
      ['har/records-read-twice-differ-in', [['Patient.name[].family', 1]]],
      ['har/responses-by-content-type', [['application/json', 10]]],
      // The stylesheet, labelled JSON as every response here is; the absent body is not looked at.
      [
        'har/bodies-parse-as-json',
        [
          ['JSON, and labelled JSON', 8],
          ['labelled JSON, but does not parse', 1],
        ],
      ],
      // Two Patient bodies, each with one field the schema does not read.
      ['fhir-server/fields-not-read', [['Patient.nickname', 2]]],
      // Asked of the error body at an Observation URL, which holds no Observation.
      ['fhir-server/observations-state-a-status', []],
      ['fhir-server/observations-by-status', []],
      ['fhir-server/references-are-under-one-root', []],
      ['fhir-server/servers-in-an-archive', [['one', 1]]],
      ['portal/responses-hold-records', [['yes', 2]]],
    ])
  })

  it('counts a record two responses hold alike as agreeing', () => {
    const [, , , , twice, differIn] = answersOf([
      makeExtractionInput({ id: 'r-a', url: `${ROOT}/Patient/p-1`, body: patientBody('Okafor') }),
      makeExtractionInput({
        id: 'r-b',
        url: `${ROOT}/Patient/p-1?x=1`,
        body: patientBody('Okafor'),
      }),
    ])
    expect([twice, differIn]).toEqual([
      ['har/records-read-twice-agree', [['yes', 1]]],
      ['har/records-read-twice-differ-in', []],
    ])
  })

  it('counts a record two responses hold alike but for when it was last updated as agreeing, and names the field', () => {
    const readAt = (id: string, lastUpdated: string): Extraction.HttpResponseDataInput =>
      makeExtractionInput({
        id,
        url: `${ROOT}/Patient/p-1?read=${id}`,
        body: JSON.stringify({ resourceType: 'Patient', id: 'p-1', meta: { lastUpdated } }),
      })
    const answers = answersOf([
      readAt('r-a', '2024-01-01T00:00:00Z'),
      readAt('r-b', '2024-02-01T00:00:00Z'),
    ])
    expect(answers.filter(([id]) => id.startsWith('har/records-read-twice'))).toEqual([
      ['har/records-read-twice-agree', [['yes', 1]]],
      ['har/records-read-twice-differ-in', [['Patient.meta.lastUpdated', 1]]],
    ])
  })

  it('asks the archive’s questions of an archive no kind claims, and no source’s', () => {
    expect(
      answersOf([makeExtractionInput({ id: 'r-f', url: `${PORTAL}/styles.css`, body: 'a{}' })])
    ).toEqual([
      ['har/claimed-responses-by-status', []],
      ['har/claimed-responses-by-outcome', []],
      ['har/claimed-responses-are-read', []],
      ['har/unclaimed-fhir-by-type', []],
      ['har/records-read-twice-agree', []],
      ['har/records-read-twice-differ-in', []],
      ['har/responses-by-content-type', [['application/json', 1]]],
      ['har/bodies-parse-as-json', [['labelled JSON, but does not parse', 1]]],
    ])
  })

  it('names a response’s content type or its family, never a type of a portal’s own', () => {
    const responses = [
      [['content-type', 'application/fhir+json; charset=utf-8']],
      [['content-type', 'image/png']],
      [['content-type', 'image/webp']],
      [['content-type', 'application/vnd.quinnell-clinic+json']],
      [['content-type', 'application/vnd.quinnell-clinic']],
      [],
    ] as const
    expect(
      new Map(
        answersOf(
          responses.map((headers, index) =>
            makeExtractionInput({ id: `r-${index}`, url: `${PORTAL}/${index}`, headers })
          )
        )
      ).get('har/responses-by-content-type')
    ).toEqual([
      ['application/fhir+json', 1],
      ['image/*', 2],
      ['another JSON type', 1],
      ['other', 2],
    ])
  })

  it('counts whether each body parses as JSON beside whether it is labelled JSON', () => {
    const responses = [
      { type: 'application/json', body: '{"ok":true}' },
      // Cut short in the capture.
      { type: 'application/json', body: '{"ok":tr' },
      { type: 'text/plain', body: '{"ok":true}' },
      // A browser's page around JSON, read as the kinds read it.
      { type: 'text/html', body: '<pre>{&quot;ok&quot;:true}</pre>' },
      { type: 'text/html', body: '<p>Hello</p>' },
      // Several JSON values, one to a line.
      { type: 'application/x-ndjson', body: '{"ok":true}\n{"ok":true}' },
      // Not read, whatever it holds.
      { type: 'text/javascript', body: '{"ok":true}' },
      // No body to look at, as of a 204.
      { type: 'application/json', body: '' },
    ]
    expect(
      new Map(
        answersOf(
          responses.map(({ type, body }, index) =>
            makeExtractionInput({
              id: `r-${index}`,
              url: `${PORTAL}/${index}`,
              headers: [['content-type', type]],
              body,
            })
          )
        )
      ).get('har/bodies-parse-as-json')
    ).toEqual([
      ['JSON, and labelled JSON', 1],
      ['labelled JSON, but does not parse', 1],
      ['JSON, not labelled JSON', 2],
      ['not JSON', 3],
    ])
  })

  it('reads an unclaimed body as JSON only where its content type or first byte says JSON', () => {
    const resource = '{"resourceType":"Patient"}'
    const [, , , unclaimed] = answersOf([
      makeExtractionInput({
        id: 'r-1',
        url: `${PORTAL}/a`,
        headers: [['content-type', 'text/plain']],
        body: ` ${resource}`,
      }),
      makeExtractionInput({
        id: 'r-2',
        url: `${PORTAL}/b`,
        headers: [['content-type', 'application/fhir+json; charset=utf-8']],
        body: resource,
      }),
      // A JSON viewer's page: HTML by its type and its first byte.
      makeExtractionInput({
        id: 'r-3',
        url: `${PORTAL}/c`,
        headers: [['content-type', 'text/html']],
        body: `<pre>${resource}</pre>`,
      }),
    ])
    expect(unclaimed).toEqual(['har/unclaimed-fhir-by-type', [['Patient', 2]]])
  })

  it('shows no personal value or URL from the archive, a copied type only in its bound', () => {
    const words = answersOf([
      ...archive,
      makeExtractionInput({ id: 'r-k', url: `${PORTAL}/who`, body: '{"resourceType":"Okafor"}' }),
      makeExtractionInput({
        id: 'r-l',
        url: `${PORTAL}/list`,
        body: JSON.stringify({
          resourceType: 'Bundle',
          entry: [{ resource: { resourceType: 'Quinnell' } }],
        }),
      }),
    ]).flatMap(([, counts]) => counts.map(([word]) => word))
    const personalValues = [
      'Okafor',
      'Quinnell',
      'Ade',
      'p-1',
      'fhir.example',
      'portal.example',
      'http',
    ]

    // Anchored to presences: the archive's responses, and the copied types counted as other.
    expect(words).toEqual(expect.arrayContaining(['2xx', 'PatientResponseKind: read', 'other']))
    expect(personalValues.filter((value) => words.some((word) => word.includes(value)))).toEqual([])
  })
})

describe('the registered sources', () => {
  it('name each kind once across the pool, as finding a response’s source needs', () => {
    const kindNames = SourceDescriptor.poolOf(fhirSources).map(({ name }) => name)
    expect(new Set(kindNames).size).toBe(kindNames.length)
  })
})

describe('the sample captures', () => {
  it.each([
    ['chrome-fhir-capture', chromeHar],
    ['rexall-be-well', rexallHar],
    ['shoppers-drugmart', shoppersHar],
  ])('earn no unexpected answer from %s', async (fileName, har) => {
    const { fileSets } = await Effect.runPromise(
      harImporter.decode(
        [
          {
            id: `0:${fileName}`,
            fileName,
            bytes: new TextEncoder().encode(JSON.stringify(har)),
            lastModified: Option.none(),
          },
        ],
        null
      )
    )
    const answered = fileSets.flatMap(
      ({ answeredDecodeDiagnosticQuestions }) => answeredDecodeDiagnosticQuestions
    )

    // Anchored to a presence: every claimed response was counted.
    expect(answered.find(({ id }) => id === 'har/claimed-responses-by-status')?.answer.size).toBe(1)
    expect(answered.filter(DecodeDiagnosticQuestion.hasUnexpectedAnswer)).toEqual([])
  })
})
