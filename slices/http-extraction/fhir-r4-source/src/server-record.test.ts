import { FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Option, Schema } from 'effect'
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
