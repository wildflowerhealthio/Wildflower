import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import type { FhirResourceWithoutId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  Extraction,
  type HttpResponseKind,
  type SourceDescriptor,
} from '@wildflowerhealthio/http-extraction-fundamentals'
import { makeExtractionInput } from '@wildflowerhealthio/http-extraction-fundamentals/test-helpers'
import { Array as Arr, Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { CarebookCodingSystem, CarebookExtension, CarebookIdentifierSystem } from './carebook.ts'
import prescriptions from './fixtures/prescriptions-searchset.json' with { type: 'json' }
import profileMe from './fixtures/profile-me.json' with { type: 'json' }
import { rexallBeWellSource } from './source.ts'
import { medicationListUrlOf, REXALL_PROFILE_URL } from './tunnel-url.ts'

/**
 * Covers the Rexall source's questions: each answered from a body as
 * parsed JSON, through the kind that claims it, or from the source's
 * records response by response, as its kinds parsed and promoted them.
 * The bodies are the anonymized capture fixtures, edited one field at a
 * time.
 */

/** A prescriptions-page URL the medication list kind claims. */
const LIST_URL = medicationListUrlOf({ profileUid: 'uid-abc-123', pharmacyLocationId: 'p-1' })

/** A JSON object as a fixture holds it. */
type JsonObject = Readonly<Record<string, unknown>>

/** An extension as a fixture body writes it. */
const decodeExtensions = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct(
      { url: Schema.String },
      Schema.Record({ key: Schema.String, value: Schema.Unknown })
    )
  )
)

/** The capture's searchset entry `id`, as its body wrote it. */
const capturedResource = (id: string): JsonObject =>
  Option.getOrThrow(
    Arr.findFirst(prescriptions.entry, ({ resource }) => resource.id === id).pipe(
      Option.map(({ resource }): JsonObject => resource)
    )
  )

/** The capture's active refill, with a note, a fill (`md-0001`) and every store extension. */
const refillPrescription = capturedResource('mr-0001')

/** The capture's completed fill-type prescription, marked do-not-perform, with no fill linked to it. */
const doNotPerformPrescription = capturedResource('mr-0002')

/** The capture's fill of `mr-0001`, with every extension. */
const linkedFill = capturedResource('md-0001')

/** The capture's bare fill: no extension but `dispensed-in-app`, and no authorizing prescription. */
const bareFill = capturedResource('md-0002')

/** `resource` with each extension at `url` given `fields`. */
const withExtensionAt = (resource: JsonObject, url: string, fields: JsonObject): JsonObject => ({
  ...resource,
  extension: decodeExtensions(resource['extension'] ?? []).map((extension) =>
    extension.url === url ? { ...extension, ...fields } : extension
  ),
})

/** `resource` without its extensions at `url`. */
const withoutExtensionAt = (resource: JsonObject, url: string): JsonObject => ({
  ...resource,
  extension: decodeExtensions(resource['extension'] ?? []).filter(
    (extension) => extension.url !== url
  ),
})

/** A medication list holding `resources`, linked as `relations` say beside its `self` link. */
const medicationList = (
  resources: readonly JsonObject[],
  relations: readonly string[] = []
): JsonObject => ({
  resourceType: 'Bundle',
  type: 'searchset',
  total: resources.length,
  link: [
    { relation: 'self', url: LIST_URL },
    ...relations.map((relation) => ({ relation, url: `${LIST_URL}&page=2` })),
  ],
  entry: resources.map((resource) => ({ resource })),
})

/** The kind of the source that claims `url`. */
const claimingKindOf = (url: string): HttpResponseKind.HttpResponseKind<FhirResourceWithoutId> =>
  Option.getOrThrow(Extraction.routeTo(rexallBeWellSource.responseKinds, url, Option.some('GET')))
    .kind

/**
 * A GET of `url` answered with `body`, as the source's questions read it:
 * the request beside the records the claiming kind parsed and promoted.
 */
const servedAt = (
  url: string,
  body: unknown
): SourceDescriptor.ResponseResources<FhirResourceWithoutId> => {
  const request = makeExtractionInput({ url, body: JSON.stringify(body) })
  const outcome = Effect.runSync(Extraction.parseWith(claimingKindOf(url), request))
  return {
    url,
    method: request.method,
    resources: outcome._tag === 'resources' ? outcome.resources : [],
  }
}

/** The claiming kind's body questions, asked of `body` served at `url`. */
const bodyAnswersAt = (url: string, body: unknown): readonly DecodeDiagnosticQuestion.Answered[] =>
  Extraction.answerDecodeDiagnosticQuestions(
    claimingKindOf(url),
    makeExtractionInput({ url, body: JSON.stringify(body) })
  )

/** An answered question's counts, in order. */
type Counts = readonly (readonly [string, number])[]

/** The answer to the body question `id` of the kind claiming `url`, asked of `body`. */
const bodyCountsOf = (id: string, url: string, body: unknown): Counts =>
  Option.getOrThrow(
    Arr.findFirst(bodyAnswersAt(url, body), (answered) => answered.id === id).pipe(
      Option.map(({ answer }): Counts => [...answer])
    )
  )

/** The answer to the body question `id` of a medication list. */
const listCountsOf = (id: string, list: JsonObject): Counts => bodyCountsOf(id, LIST_URL, list)

/** The source's question `id`. */
const recordsQuestion = (
  id: string
): DecodeDiagnosticQuestion.Answerable<
  readonly SourceDescriptor.ResponseResources<FhirResourceWithoutId>[]
> =>
  Option.getOrThrow(Arr.findFirst(rexallBeWellSource.questions, (question) => question.id === id))

/** The answer to the source's question `id`, asked of `responses`. */
const recordCountsOf = (
  id: string,
  responses: readonly SourceDescriptor.ResponseResources<FhirResourceWithoutId>[]
): Counts => [...DecodeDiagnosticQuestion.ask(recordsQuestion(id), responses).answer]

/** The profile response and a medication list of `resources`, as one capture. */
const captureOf = (
  resources: readonly JsonObject[]
): readonly SourceDescriptor.ResponseResources<FhirResourceWithoutId>[] => [
  servedAt(REXALL_PROFILE_URL, profileMe),
  servedAt(LIST_URL, medicationList(resources)),
]

describe('the sample capture', () => {
  it('answers every question, and earns no reviewer note', () => {
    const responses = [servedAt(REXALL_PROFILE_URL, profileMe), servedAt(LIST_URL, prescriptions)]
    const answered = [
      ...DecodeDiagnosticQuestion.sumById([
        ...bodyAnswersAt(REXALL_PROFILE_URL, profileMe),
        ...bodyAnswersAt(LIST_URL, prescriptions),
      ]),
      ...rexallBeWellSource.questions.map((question) =>
        DecodeDiagnosticQuestion.ask(question, responses)
      ),
    ]
    expect({
      answers: Object.fromEntries(answered.map(({ id, answer }) => [id, [...answer]])),
      expecting: answered
        .filter(({ expectation }) => Option.isSome(expectation))
        .map(({ id }) => id),
      unexpected: answered.filter(DecodeDiagnosticQuestion.hasUnexpectedAnswer).map(({ id }) => id),
    }).toEqual({
      answers: {
        'rexall/fields-not-read': [
          ['profile.related', 1],
          ['profile.data.accountState', 1],
          ['profile.data.createdOn', 1],
          ['profile.data.updatedOn', 1],
          ['profile.data.identifiers.reportingGuid', 1],
          ['every field read', 4],
        ],
        'rexall/lists-are-whole': [['yes', 1]],
        'rexall/list-totals-and-entries': [['equal', 1]],
        'rexall/list-entries-by-type': [
          ['Location', 1],
          ['MedicationRequest', 2],
          ['MedicationDispense', 2],
          ['DocumentReference', 1],
          ['Immunization', 1],
        ],
        'rexall/supply-durations-state-a-unit': [
          ['yes', 2],
          ['no', 2],
        ],
        'rexall/contained-medication-matches-the-inline-one': [['yes', 2]],
        'rexall/noted-prescriptions-state-a-dosage': [['no', 1]],
        'rexall/do-not-perform-prescriptions-have-no-fill': [['yes', 1]],
        'rexall/fills-name-their-prescription': [
          ['yes', 1],
          ['no', 1],
        ],
        'rexall/fills-share-their-prescriptions-id': [['no', 2]],
        'rexall/hand-over-times-are-the-estimate': [['yes', 1]],
        'rexall/prepared-hours-in-utc': [['12 to 17', 1]],
        'rexall/hand-over-hours-in-utc': [
          ['18 to 23', 1],
          ['12 to 17', 1],
        ],
        'rexall/subjects-are-the-profiles-person': [['yes', 4]],
        'rexall/dins-are-eight-digits': [['yes', 4]],
        'rexall/store-source-systems': [['RexallPharmacy', 3]],
        'rexall/strengths-parse': [
          ['yes', 1],
          ['no', 1],
        ],
        'rexall/request-types': [
          ['refill', 1],
          ['fill', 1],
        ],
        'rexall/prescription-status-by-fill': [
          ['active with a fill', 1],
          ['completed without a fill', 1],
        ],
      },
      // Every question with an expectation answered as it expects.
      expecting: [
        'rexall/lists-are-whole',
        'rexall/contained-medication-matches-the-inline-one',
        'rexall/do-not-perform-prescriptions-have-no-fill',
        'rexall/subjects-are-the-profiles-person',
        'rexall/dins-are-eight-digits',
        'rexall/store-source-systems',
        'rexall/request-types',
      ],
      unexpected: [],
    })
  })
})

describe('rexall/lists-are-whole', () => {
  it('counts a list with no next page as whole, whatever its total, and one with a next page as not', () => {
    const page = medicationList([refillPrescription])
    const nextBesideNoRelation = {
      ...medicationList([refillPrescription], ['next']),
      link: [
        { relation: null, url: LIST_URL },
        { relation: 'next', url: `${LIST_URL}&page=2` },
      ],
    }
    expect([
      listCountsOf('rexall/lists-are-whole', { ...page, total: 91 }),
      listCountsOf('rexall/lists-are-whole', medicationList([refillPrescription], ['next'])),
      listCountsOf('rexall/lists-are-whole', nextBesideNoRelation),
      listCountsOf('rexall/lists-are-whole', { resourceType: 'OperationOutcome' }),
    ]).toEqual([[['yes', 1]], [['no', 1]], [['no', 1]], []])
  })

  it('tells the reviewer of a list with a next page that it is part of a longer one', () => {
    const answered = Option.getOrThrow(
      Arr.findFirst(
        bodyAnswersAt(LIST_URL, medicationList([refillPrescription], ['next'])),
        ({ id }) => id === 'rexall/lists-are-whole'
      )
    )
    expect({
      unexpected: DecodeDiagnosticQuestion.hasUnexpectedAnswer(answered),
      reviewerNote: Option.flatMap(answered.expectation, ({ reviewerNote }) => reviewerNote),
    }).toEqual({
      unexpected: true,
      reviewerNote: Option.some(
        'The pharmacy’s list in these files is one page of a longer one, so some prescriptions and fills may be missing.'
      ),
    })
  })
})

describe('rexall/list-totals-and-entries', () => {
  it('counts each list by how its total compares with its entries', () => {
    const page = medicationList([refillPrescription, linkedFill])
    expect([
      listCountsOf('rexall/list-totals-and-entries', page),
      listCountsOf('rexall/list-totals-and-entries', { ...page, total: 91 }),
      listCountsOf('rexall/list-totals-and-entries', { ...page, total: 1 }),
      listCountsOf('rexall/list-totals-and-entries', { ...page, total: undefined }),
      listCountsOf('rexall/list-totals-and-entries', { resourceType: 'OperationOutcome' }),
    ]).toEqual([[['equal', 1]], [['more', 1]], [['fewer', 1]], [['no total', 1]], []])
  })
})

describe('rexall/list-entries-by-type', () => {
  it('counts each entry by its R4 type, and a type R4 does not define under other', () => {
    expect([
      listCountsOf('rexall/list-entries-by-type', medicationList([refillPrescription, linkedFill])),
      listCountsOf(
        'rexall/list-entries-by-type',
        medicationList([refillPrescription, { resourceType: 'PrescriptionOrder' }])
      ),
      listCountsOf('rexall/list-entries-by-type', medicationList([])),
    ]).toEqual([
      [
        ['MedicationRequest', 1],
        ['MedicationDispense', 1],
      ],
      [
        ['MedicationRequest', 1],
        ['other', 1],
      ],
      [],
    ])
  })
})

describe('rexall/fields-not-read', () => {
  it('names the fields of a prescription and a fill the STU3 schemas do not read, at any depth, under the type', () => {
    const prescription = {
      ...withExtensionAt(refillPrescription, CarebookExtension.RequestType, {
        valueCodeableConcept: { text: 'refill', reason: 'x' },
      }),
      dosageInstruction: [{ text: 'once daily' }],
      substitution: { allowed: true },
      dispenseRequest: { performer: { reference: 'Organization/o-1' } },
      medicationCodeableConcept: { text: 'A drug', strengthText: '20 mg' },
    }
    const fill = { ...linkedFill, performer: [{ actor: { reference: 'Practitioner/p-1' } }] }
    expect(
      listCountsOf('rexall/fields-not-read', medicationList([prescription, fill, prescription]))
    ).toEqual([
      ['MedicationRequest.dosageInstruction', 2],
      ['MedicationRequest.substitution', 2],
      ['MedicationRequest.extension[].valueCodeableConcept.reason', 2],
      ['MedicationRequest.medicationCodeableConcept.strengthText', 2],
      ['MedicationRequest.dispenseRequest.performer', 2],
      ['MedicationDispense.performer', 1],
    ])
  })

  it('names nothing under a contained resource, which the schemas read whole', () => {
    const prescription = {
      ...refillPrescription,
      contained: [{ resourceType: 'Medication', id: 'med-1', lotNumber: 'L-1' }],
      priority: 'routine',
    }
    expect(listCountsOf('rexall/fields-not-read', medicationList([prescription]))).toEqual([
      ['MedicationRequest.priority', 1],
    ])
  })

  it('names the fields of a profile the Patient is not built from, under profile, and nothing of the others', () => {
    const profile = { ...profileMe, data: { ...profileMe.data, gender: 'x', phone: 'y' } }
    expect([
      bodyCountsOf('rexall/fields-not-read', REXALL_PROFILE_URL, profile),
      listCountsOf('rexall/fields-not-read', medicationList([{ resourceType: 'Location' }])),
    ]).toEqual([
      [
        ['profile.related', 1],
        ['profile.data.accountState', 1],
        ['profile.data.createdOn', 1],
        ['profile.data.updatedOn', 1],
        ['profile.data.gender', 1],
        ['profile.data.phone', 1],
        ['profile.data.identifiers.reportingGuid', 1],
      ],
      [],
    ])
  })
})

describe('rexall/supply-durations-state-a-unit', () => {
  it('counts each supply duration with a value by whether it is bare, as the day promotion reads it', () => {
    expect([
      listCountsOf(
        'rexall/supply-durations-state-a-unit',
        medicationList([
          {
            ...refillPrescription,
            dispenseRequest: { expectedSupplyDuration: { value: 30, unit: 'day' } },
          },
          { ...linkedFill, daysSupply: { value: 30, code: 'd' } },
        ])
      ),
      listCountsOf(
        'rexall/supply-durations-state-a-unit',
        medicationList([refillPrescription, linkedFill])
      ),
      listCountsOf(
        'rexall/supply-durations-state-a-unit',
        medicationList([
          { ...refillPrescription, dispenseRequest: null },
          { ...linkedFill, daysSupply: {} },
        ])
      ),
    ]).toEqual([[['yes', 2]], [['no', 2]], []])
  })
})

describe('rexall/contained-medication-matches-the-inline-one', () => {
  it('counts each prescription with both by whether the linked Medication has every inline code', () => {
    const otherDin = {
      coding: [{ system: CarebookCodingSystem.Din, code: '00000001' }],
      text: 'Another drug',
    }
    expect([
      listCountsOf(
        'rexall/contained-medication-matches-the-inline-one',
        medicationList([refillPrescription, doNotPerformPrescription])
      ),
      listCountsOf(
        'rexall/contained-medication-matches-the-inline-one',
        medicationList([{ ...refillPrescription, medicationCodeableConcept: otherDin }])
      ),
      listCountsOf(
        'rexall/contained-medication-matches-the-inline-one',
        medicationList([{ ...refillPrescription, contained: [] }, linkedFill])
      ),
    ]).toEqual([[['yes', 2]], [['no', 1]], []])
  })

  it('looks at nothing for a prescription whose inline medication has no code', () => {
    expect(
      listCountsOf(
        'rexall/contained-medication-matches-the-inline-one',
        medicationList([
          { ...refillPrescription, medicationCodeableConcept: { text: 'Some drug' } },
        ])
      )
    ).toEqual([])
  })
})

describe('rexall/noted-prescriptions-state-a-dosage', () => {
  it('counts each prescription with a note by whether it also states a dosage instruction', () => {
    expect([
      listCountsOf(
        'rexall/noted-prescriptions-state-a-dosage',
        medicationList([{ ...refillPrescription, dosageInstruction: [{ text: 'once daily' }] }])
      ),
      listCountsOf(
        'rexall/noted-prescriptions-state-a-dosage',
        medicationList([refillPrescription])
      ),
      listCountsOf(
        'rexall/noted-prescriptions-state-a-dosage',
        medicationList([doNotPerformPrescription])
      ),
      listCountsOf(
        'rexall/noted-prescriptions-state-a-dosage',
        medicationList([{ ...refillPrescription, dosageInstruction: null }])
      ),
    ]).toEqual([[['yes', 1]], [['no', 1]], [], [['no', 1]]])
  })
})

/** The capture's bare fill, named as a fill of `mr-0002` by its authorizing prescription. */
const fillNamingDoNotPerform = {
  ...bareFill,
  authorizingPrescription: [
    {
      reference: 'PrescriptionOrder/po-1',
      identifier: { system: CarebookIdentifierSystem.MedicationRequestTypeOrder, value: 'mr-0002' },
    },
  ],
}

/** The capture's bare fill, sharing `mr-0002`'s carebook id, as a request and its dispense do in the capture. */
const fillSharingDoNotPerformsId = { ...bareFill, id: 'mr-0002' }

describe('rexall/do-not-perform-prescriptions-have-no-fill', () => {
  it('counts each do-not-perform prescription by whether no fill but one entered in error is a fill of it, by either link', () => {
    const performable = withExtensionAt(doNotPerformPrescription, CarebookExtension.DoNotPerform, {
      valueBoolean: false,
    })
    expect([
      recordCountsOf(
        'rexall/do-not-perform-prescriptions-have-no-fill',
        captureOf([doNotPerformPrescription, refillPrescription, linkedFill, bareFill])
      ),
      recordCountsOf(
        'rexall/do-not-perform-prescriptions-have-no-fill',
        captureOf([doNotPerformPrescription, fillNamingDoNotPerform])
      ),
      recordCountsOf(
        'rexall/do-not-perform-prescriptions-have-no-fill',
        captureOf([doNotPerformPrescription, fillSharingDoNotPerformsId])
      ),
      recordCountsOf(
        'rexall/do-not-perform-prescriptions-have-no-fill',
        captureOf([performable, fillNamingDoNotPerform])
      ),
      recordCountsOf(
        'rexall/do-not-perform-prescriptions-have-no-fill',
        captureOf([
          doNotPerformPrescription,
          refillPrescription,
          linkedFill,
          { ...fillNamingDoNotPerform, status: 'entered-in-error' },
        ])
      ),
    ]).toEqual([[['yes', 1]], [['no', 1]], [['no', 1]], [], [['yes', 1]]])
  })

  it('looks at nothing where no fill is tied to any prescription', () => {
    expect([
      recordCountsOf(
        'rexall/do-not-perform-prescriptions-have-no-fill',
        captureOf([doNotPerformPrescription])
      ),
      recordCountsOf(
        'rexall/do-not-perform-prescriptions-have-no-fill',
        captureOf([doNotPerformPrescription, refillPrescription, bareFill])
      ),
    ]).toEqual([[], []])
  })

  it('finds the fill in another response than its prescription', () => {
    expect(
      recordCountsOf('rexall/do-not-perform-prescriptions-have-no-fill', [
        servedAt(LIST_URL, medicationList([doNotPerformPrescription])),
        servedAt(LIST_URL, medicationList([fillNamingDoNotPerform])),
      ])
    ).toEqual([['no', 1]])
  })
})

describe('rexall/fills-name-their-prescription', () => {
  it('counts a fill whose entry carebook marks as neither the order nor a refill as naming none, as the import links none', () => {
    const unmarked = {
      ...bareFill,
      authorizingPrescription: [
        { reference: 'PrescriptionOrder/po-1', identifier: { value: 'mr-0002' } },
      ],
    }
    expect(
      recordCountsOf(
        'rexall/fills-name-their-prescription',
        captureOf([doNotPerformPrescription, unmarked])
      )
    ).toEqual([['no', 1]])
  })

  it('counts each fill by whether its authorizing prescription names a prescription in the files', () => {
    expect([
      recordCountsOf(
        'rexall/fills-name-their-prescription',
        captureOf([refillPrescription, linkedFill])
      ),
      recordCountsOf(
        'rexall/fills-name-their-prescription',
        captureOf([doNotPerformPrescription, linkedFill, fillSharingDoNotPerformsId])
      ),
      recordCountsOf('rexall/fills-name-their-prescription', captureOf([refillPrescription])),
    ]).toEqual([[['yes', 1]], [['no', 2]], []])
  })
})

describe('rexall/fills-share-their-prescriptions-id', () => {
  it('counts each fill by whether its own carebook id is a prescription’s in the files', () => {
    expect([
      recordCountsOf(
        'rexall/fills-share-their-prescriptions-id',
        captureOf([doNotPerformPrescription, fillSharingDoNotPerformsId])
      ),
      recordCountsOf(
        'rexall/fills-share-their-prescriptions-id',
        captureOf([refillPrescription, linkedFill, fillNamingDoNotPerform])
      ),
      recordCountsOf('rexall/fills-share-their-prescriptions-id', captureOf([refillPrescription])),
    ]).toEqual([[['yes', 1]], [['no', 2]], []])
  })
})

describe('rexall/hand-over-times-are-the-estimate', () => {
  it('counts each fill with a hand-over time and an estimate by whether the two are one instant', () => {
    const handedOverLater = { ...linkedFill, whenHandedOver: '2024-03-29T15:00:00+00:00' }
    expect([
      recordCountsOf('rexall/hand-over-times-are-the-estimate', captureOf([linkedFill])),
      recordCountsOf('rexall/hand-over-times-are-the-estimate', captureOf([handedOverLater])),
      recordCountsOf(
        'rexall/hand-over-times-are-the-estimate',
        captureOf([bareFill, { ...linkedFill, whenHandedOver: null }])
      ),
    ]).toEqual([[['yes', 1]], [['no', 1]], []])
  })
})

/** The six-hour bands, read as UTC, of fills at the edges of each band. */
const BAND_EDGES = [
  '2024-03-27T05:59:59+00:00',
  '2024-03-27T06:00:00+00:00',
  '2024-03-27T17:30:00+00:00',
  '2024-03-27T18:00:00+00:00',
  '2024-03-27T23:59:00+00:00',
]

/** What a fill at each of the {@link BAND_EDGES} counts under. */
const BAND_EDGE_COUNTS = [
  ['0 to 5', 1],
  ['6 to 11', 1],
  ['12 to 17', 1],
  ['18 to 23', 2],
]

describe('rexall/prepared-hours-in-utc', () => {
  it('counts each prepared fill under the six-hour band of the day its prepared time falls in, read as UTC', () => {
    expect([
      recordCountsOf(
        'rexall/prepared-hours-in-utc',
        captureOf(BAND_EDGES.map((whenPrepared) => ({ ...linkedFill, whenPrepared })))
      ),
      recordCountsOf('rexall/prepared-hours-in-utc', captureOf([bareFill, refillPrescription])),
      recordCountsOf(
        'rexall/prepared-hours-in-utc',
        captureOf([{ ...linkedFill, whenPrepared: '2024-03-27' }])
      ),
    ]).toEqual([BAND_EDGE_COUNTS, [], []])
  })
})

describe('rexall/hand-over-hours-in-utc', () => {
  it('counts each handed-over fill under the six-hour band of the day its hand-over time falls in, read as UTC', () => {
    expect([
      recordCountsOf(
        'rexall/hand-over-hours-in-utc',
        captureOf(BAND_EDGES.map((whenHandedOver) => ({ ...linkedFill, whenHandedOver })))
      ),
      recordCountsOf(
        'rexall/hand-over-hours-in-utc',
        captureOf([{ ...bareFill, whenHandedOver: null }, refillPrescription])
      ),
    ]).toEqual([BAND_EDGE_COUNTS, []])
  })
})

describe('rexall/subjects-are-the-profiles-person', () => {
  it('counts each prescription and fill by whether its subject is the person of a profile in the files', () => {
    const aboutSomeoneElse = { ...linkedFill, subject: { reference: 'Patient/uid-other' } }
    expect([
      recordCountsOf(
        'rexall/subjects-are-the-profiles-person',
        captureOf([refillPrescription, linkedFill])
      ),
      recordCountsOf(
        'rexall/subjects-are-the-profiles-person',
        captureOf([refillPrescription, aboutSomeoneElse])
      ),
      recordCountsOf('rexall/subjects-are-the-profiles-person', [
        servedAt(LIST_URL, medicationList([refillPrescription, linkedFill])),
      ]),
    ]).toEqual([
      [['yes', 2]],
      [
        ['yes', 1],
        ['no', 1],
      ],
      [],
    ])
  })
})

describe('rexall/dins-are-eight-digits', () => {
  it('counts each DIN a prescription or fill records under Health Canada’s system once, by whether it is eight digits', () => {
    const shortDin = {
      ...bareFill,
      medicationCodeableConcept: {
        coding: [{ system: CarebookCodingSystem.Din, code: '2241497' }],
        text: 'A drug',
      },
    }
    expect([
      recordCountsOf('rexall/dins-are-eight-digits', captureOf([refillPrescription, linkedFill])),
      recordCountsOf('rexall/dins-are-eight-digits', captureOf([shortDin])),
      recordCountsOf(
        'rexall/dins-are-eight-digits',
        captureOf([{ ...bareFill, medicationCodeableConcept: { text: 'A compound' } }])
      ),
    ]).toEqual([[['yes', 2]], [['no', 1]], []])
  })
})

describe('rexall/store-source-systems', () => {
  it('counts each prescription and fill that names a store under its source system, a promoted store link as Rexall’s', () => {
    const otherChain = withExtensionAt(linkedFill, CarebookExtension.ExternalSystemSource, {
      valueString: 'OtherChainPharmacy',
    })
    const noSourceSystem = withoutExtensionAt(linkedFill, CarebookExtension.ExternalSystemSource)
    const noStoreNumber = withoutExtensionAt(linkedFill, CarebookExtension.DispenseExternalStoreId)
    const blankStoreNumber = withExtensionAt(
      linkedFill,
      CarebookExtension.DispenseExternalStoreId,
      { valueString: ' ' }
    )
    expect([
      recordCountsOf(
        'rexall/store-source-systems',
        captureOf([refillPrescription, doNotPerformPrescription, linkedFill])
      ),
      recordCountsOf('rexall/store-source-systems', captureOf([otherChain, noSourceSystem])),
      recordCountsOf(
        'rexall/store-source-systems',
        captureOf([noStoreNumber, blankStoreNumber, bareFill])
      ),
    ]).toEqual([
      [['RexallPharmacy', 3]],
      [
        ['other', 1],
        ['none', 1],
      ],
      [],
    ])
  })
})

describe('rexall/strengths-parse', () => {
  it('counts each contained Medication with a code and a strength by whether promotion read the strength', () => {
    const strengthOf = (
      strength: string,
      code: object | null = { text: 'A drug' },
      copies = 1
    ): JsonObject => ({
      ...refillPrescription,
      contained: [
        {
          resourceType: 'Medication',
          id: 'med-1',
          code,
          extension: Arr.makeBy(copies, () => ({
            url: CarebookExtension.MedicationStrength,
            valueString: strength,
          })),
        },
      ],
    })
    expect([
      recordCountsOf('rexall/strengths-parse', captureOf([strengthOf('500MG')])),
      recordCountsOf('rexall/strengths-parse', captureOf([strengthOf('500MG', undefined, 2)])),
      recordCountsOf(
        'rexall/strengths-parse',
        captureOf([strengthOf('1,000 mg'), strengthOf('5 mg/5 mL'), strengthOf('2.5%')])
      ),
      recordCountsOf(
        'rexall/strengths-parse',
        captureOf([strengthOf('500MG', null), { ...refillPrescription, contained: [] }, linkedFill])
      ),
    ]).toEqual([[['yes', 1]], [['yes', 1]], [['no', 3]], []])
  })
})

describe('rexall/request-types', () => {
  it('counts each prescription’s request type, one the code does not know under other', () => {
    const renewal = withExtensionAt(refillPrescription, CarebookExtension.RequestType, {
      valueCodeableConcept: {
        coding: [{ system: CarebookCodingSystem.RequestType, code: 'renew' }],
      },
    })
    expect([
      recordCountsOf(
        'rexall/request-types',
        captureOf([refillPrescription, doNotPerformPrescription])
      ),
      recordCountsOf('rexall/request-types', captureOf([renewal])),
      recordCountsOf(
        'rexall/request-types',
        captureOf([withoutExtensionAt(refillPrescription, CarebookExtension.RequestType)])
      ),
    ]).toEqual([
      [
        ['refill', 1],
        ['fill', 1],
      ],
      [['other', 1]],
      [],
    ])
  })
})

describe('rexall/prescription-status-by-fill', () => {
  it('counts each prescription under its status and whether a fill is a fill of it, by either link', () => {
    expect([
      recordCountsOf(
        'rexall/prescription-status-by-fill',
        captureOf([
          refillPrescription,
          { ...doNotPerformPrescription, status: 'on-hold' },
          linkedFill,
        ])
      ),
      recordCountsOf(
        'rexall/prescription-status-by-fill',
        captureOf([doNotPerformPrescription, fillSharingDoNotPerformsId])
      ),
      recordCountsOf('rexall/prescription-status-by-fill', captureOf([linkedFill])),
    ]).toEqual([
      [
        ['active with a fill', 1],
        ['on-hold without a fill', 1],
      ],
      [['completed with a fill', 1]],
      [],
    ])
  })
})

describe('what the answers show', () => {
  it('holds no name, id, date, number, drug or free text from the files, even in the copied words', () => {
    const personalValues = [
      'Zebediah',
      'Quinnell',
      'Ostrowski',
      'Velloria',
      'Dunmore',
      'zq@example.com',
      'K1A 0B1',
      '1931-07-14',
      'uid-zq',
      'mr-zq',
      'md-zq',
      'Warfarin',
      '02249421',
      '4821',
    ]
    const prescription = {
      ...withExtensionAt(
        withExtensionAt(refillPrescription, CarebookExtension.ExternalSystemSource, {
          valueString: 'Ostrowski',
        }),
        CarebookExtension.RequestType,
        {
          valueCodeableConcept: {
            coding: [{ system: CarebookCodingSystem.RequestType, code: 'Velloria' }],
          },
        }
      ),
      id: 'mr-zq',
      subject: { reference: 'Patient/uid-zq', display: 'Zebediah Quinnell' },
      requester: { agent: { reference: '', display: 'Dunmore' } },
      note: [{ text: 'Zebediah Quinnell, take Warfarin' }],
      medicationCodeableConcept: {
        coding: [{ system: CarebookCodingSystem.Din, code: '02249421' }],
        text: 'Warfarin',
      },
      contained: [
        {
          resourceType: 'Medication',
          id: 'Warfarin',
          code: { coding: [{ system: CarebookCodingSystem.Din, code: '02249421' }] },
          extension: [{ url: CarebookExtension.MedicationStrength, valueString: 'Warfarin' }],
        },
      ],
      // An unread key that is a personal value, in identifier shape, which an answer shows
      // (`CopiedName`'s limit), and one that is not.
      Marchetti: true,
      'Zebediah Quinnell': true,
    }
    const fill = {
      ...linkedFill,
      id: 'md-zq',
      subject: { reference: 'Patient/uid-zq' },
      authorizingPrescription: [
        {
          reference: 'PrescriptionOrder/Dunmore',
          identifier: {
            system: CarebookIdentifierSystem.MedicationRequestTypeOrder,
            value: 'mr-zq',
          },
        },
      ],
    }
    const list = medicationList([prescription, fill, { resourceType: 'Quinnell' }], ['next'])
    const profile = {
      data: {
        identifiers: { uid: 'uid-zq', email: 'zq@example.com', Marchetti: 'Ostrowski' },
        names: { firstName: 'Zebediah', lastName: 'Quinnell' },
        birthDate: '1931-07-14',
        zipPostalCode: 'K1A 0B1',
        accountState: 'Velloria',
      },
      related: { profiles: [{ names: { firstName: 'Dunmore' } }] },
    }
    const responses = [servedAt(REXALL_PROFILE_URL, profile), servedAt(LIST_URL, list)]

    const words = [
      ...bodyAnswersAt(REXALL_PROFILE_URL, profile),
      ...bodyAnswersAt(LIST_URL, list),
      ...rexallBeWellSource.questions.map((question) =>
        DecodeDiagnosticQuestion.ask(question, responses)
      ),
    ].flatMap(({ answer }) => [...answer.keys()])

    // Anchored to presences: the copied words came back as other, and the records were read.
    expect(words).toEqual(
      expect.arrayContaining([
        'other',
        'MedicationRequest.Marchetti',
        'profile.data.identifiers.Marchetti',
        'active with a fill',
      ])
    )
    expect(personalValues.filter((value) => words.some((word) => word.includes(value)))).toEqual([])
  })
})
