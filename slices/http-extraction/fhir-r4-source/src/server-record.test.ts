import { FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import * as ServerRecord from './server-record.ts'

const decodeResource = Schema.decodeUnknownSync(FhirResourceSchema)

describe('ServerRecord.sourceUrlIfTypeCannotHoldIdentifiers', () => {
  test.each([
    ['https://fhir.example/R4/Binary/bin-1', 'https://fhir.example/R4/Binary/bin-1'],
    // A Provenance cannot hold identifiers either.
    ['https://fhir.example/R4/Provenance/prov-1', 'https://fhir.example/R4/Provenance/prov-1'],
    [
      'https://fhir.example/Provenance/prov-1?_format=json',
      'https://fhir.example/Provenance/prov-1',
    ],
    ['https://fhir.example/R4/Binary/bin-1?_format=json', 'https://fhir.example/R4/Binary/bin-1'],
    ['https://fhir.example/Binary/bin-1#top', 'https://fhir.example/Binary/bin-1'],
    // Past R4's 64-character id grammar, and with a `_`: still a Binary read.
    [
      `https://fhir.example/Binary/${'e'.repeat(80)}_1`,
      `https://fhir.example/Binary/${'e'.repeat(80)}_1`,
    ],
  ])('names the record read at %s by %s', (readUrl, sourceUrl) => {
    expect(
      Option.map(ServerRecord.sourceUrlIfTypeCannotHoldIdentifiers(readUrl), ({ href }) => href)
    ).toEqual(Option.some(sourceUrl))
  })

  // The URL a reference to the Binary is detached to, so the two match.
  test('spells the Binary as a reference to it detaches', () => {
    const base = 'https://fhir.example/R4'
    const document = ServerRecord.withServerIdsAsKeys(base)(
      decodeResource({
        resourceType: 'DocumentReference',
        id: 'doc-1',
        status: 'current',
        content: [{ attachment: { url: 'Binary/bin-1' } }],
      })
    )
    expect(
      document.resourceType === 'DocumentReference' ? document.content[0]?.attachment.url : null
    ).toEqual(
      Option.getOrNull(ServerRecord.sourceUrlIfTypeCannotHoldIdentifiers(`${base}/Binary/bin-1`))
        ?.href
    )
  })

  test.each([
    'https://fhir.example/R4/Patient/pat-1',
    'https://fhir.example/R4/Binary',
    'https://fhir.example/R4/Binary/bin-1/_history/2',
    'https://fhir.example/R4/Provenance',
    'https://fhir.example/R4/Provenance?target=Patient/pat-1',
    'Binary/bin-1',
  ])('names nothing for %s', (readUrl) => {
    expect(ServerRecord.sourceUrlIfTypeCannotHoldIdentifiers(readUrl)).toEqual(Option.none())
  })
})

describe('ServerRecord.namesByServerKey', () => {
  const performerTypes = ['Practitioner', 'Organization', 'PrescriptionOrder', 'Binary'] as const

  /** A literal as a server may write it, under `root` or not, readable by detaching or not. */
  const literalUnder = (root: string): fc.Arbitrary<string> =>
    fc.oneof(
      fc
        .tuple(fc.constantFrom(...performerTypes), fc.constantFrom('pr-1', 'pr_1', 'p.2'))
        .chain(([type, id]) =>
          fc.constantFrom(
            `${type}/${id}`,
            `${root}/${type}/${id}`,
            `${type}/${id}/_history/2`,
            `https://elsewhere.example/fhir/${type}/${id}`
          )
        ),
      fc.constantFrom(
        '#performer',
        'urn:uuid:0c3e4b4c-8a8b-4f9a-9a0e-6f0f0f0f0f0f',
        `${root}/Practitioner?name=x`
      )
    )

  test('holds exactly for a reference detaching made logical', () => {
    fc.assert(
      fc.property(
        fc
          .constantFrom('https://fhir.example/R4', 'https://FHIR.Example:443/R4')
          .chain((root) => fc.tuple(fc.constant(root), literalUnder(root))),
        ([root, literal]) => {
          const observation = ServerRecord.withServerIdsAsKeys(root)(
            decodeResource({
              resourceType: 'Observation',
              id: 'obs-1',
              status: 'final',
              code: { text: 'Glucose' },
              performer: [{ reference: literal }],
            })
          )
          const [performer] =
            observation.resourceType === 'Observation' ? observation.performer : []
          expect(performer !== undefined && ServerRecord.namesByServerKey(root, performer)).toBe(
            performer?.reference === null
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('ServerRecord.namesServerRecordByUrl', () => {
  const base = 'https://fhir.example/R4'

  test.each([
    [`${base}/Binary/b1`, true],
    [`${base}/Provenance/prov-1`, true],
    [`${base}/Patient/pat_1`, false],
    [`${base}/PrescriptionOrder/1`, false],
    [`${base}/Practitioner?name=x`, false],
    ['https://elsewhere.example/fhir/Binary/b1', false],
  ])('reads %s as a server record by its URL: %s', (literal, named) => {
    expect(ServerRecord.namesServerRecordByUrl(base, literal)).toBe(named)
  })
})

describe('ServerRecord.serverIdOf', () => {
  test('reads back the id a record was keyed by, under its own type’s system, and none for a record with no key', () => {
    const base = 'https://fhir.example/R4'
    const keyed = ServerRecord.withServerIdsAsKeys(base)(
      decodeResource({
        resourceType: 'Patient',
        id: 'pat-1',
        identifier: [{ system: 'https://hospital.example/mrn', value: 'MRN-1' }],
      })
    )
    const keyless = ServerRecord.withServerIdsAsKeys(base)(
      decodeResource({ resourceType: 'Patient' })
    )
    expect([
      ServerRecord.serverIdOf(base, keyed),
      ServerRecord.serverIdOf('https://FHIR.example:443/R4', keyed),
      ServerRecord.serverIdOf('https://other.example/R4', keyed),
      ServerRecord.serverIdOf(base, keyless),
    ]).toEqual([Option.some('pat-1'), Option.some('pat-1'), Option.none(), Option.none()])
  })
})
