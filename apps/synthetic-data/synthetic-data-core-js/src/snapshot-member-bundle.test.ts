import { Bundle } from '@wildflowerhealthio/fhir-r4/data-types'
import { FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Either, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import * as Entry from './snapshot-entry.ts'
import * as MemberBundle from './snapshot-member-bundle.ts'

/**
 * A member's bundle and its file: a FHIR `collection` Bundle that reads back
 * as the entries it was written from, and nothing else that reads as one.
 */

const decodeEntry = Schema.decodeUnknownSync(Entry.ResourceSchema)

const decodeResource = Schema.decodeUnknownSync(FhirResourceSchema)

const EXAMPLE = {
  memberKey: 'person-1',
  resources: [
    decodeEntry({
      _tag: 'Resource',
      resource: decodeResource({
        resourceType: 'DocumentReference',
        id: 'source-1',
        status: 'current',
        content: [{ attachment: { title: 'pharmacy.har', size: 2 } }],
      }),
      attachmentPath: 'har/pharmacy.har',
    }),
    decodeEntry({
      _tag: 'Resource',
      resource: decodeResource({ resourceType: 'Patient', id: 'p-1' }),
    }),
  ],
} satisfies MemberBundle.MemberBundle

const encodeFile = Schema.encodeSync(MemberBundle.FileSchema)

const encodeResourceFile = Schema.encodeSync(Entry.ResourceFileSchema)

const decodeFile = Schema.decodeUnknownEither(MemberBundle.FileSchema)

/** A bundle's JSON as the file of `path` would hold it. */
const decodeJson = (
  json: unknown,
  path = 'people/person-1.json'
): Either.Either<MemberBundle.MemberBundle, unknown> =>
  decodeFile({ _tag: 'Text', path, text: JSON.stringify(json) })

const patientEntry = { resource: { resourceType: 'Patient', id: 'p-1' } }

describe('Snapshot.MemberBundle.FileSchema', () => {
  test('writes a collection Bundle of the JSON each resource’s own file holds, and reads it back', () => {
    const file = encodeFile(EXAMPLE)
    expect(file.path).toBe('people/person-1.json')
    expect(JSON.parse(file.text)).toEqual({
      resourceType: 'Bundle',
      type: 'collection',
      entry: EXAMPLE.resources.map((entry) => ({
        resource: JSON.parse(encodeResourceFile(entry).text) as unknown,
      })),
    })
    expect(file.text).toContain('"url": "har/pharmacy.har"')
    expect(file.text).toBe(`${JSON.stringify(JSON.parse(file.text), null, 2)}\n`)
    expect(decodeFile(file)).toEqual(Either.right(EXAMPLE))
  })

  test('writes a Bundle fhir-r4 reads', () => {
    const bundle = Schema.decodeUnknownSync(Schema.parseJson(Bundle.Schema(Schema.Unknown)))(
      encodeFile(EXAMPLE).text
    )
    expect(bundle).toMatchObject({
      type: 'collection',
      entry: [
        { resource: { resourceType: 'DocumentReference', id: 'source-1' } },
        { resource: { resourceType: 'Patient', id: 'p-1' } },
      ],
    })
  })

  test('writes a member with no resources as a Bundle with no entry, and reads it back', () => {
    const empty = { memberKey: 'person-1', resources: [] }
    const file = encodeFile(empty)
    expect(JSON.parse(file.text)).toEqual({ resourceType: 'Bundle', type: 'collection' })
    expect(decodeFile(file)).toEqual(Either.right(empty))
  })

  test('reads a Bundle holding only what a member’s needs', () => {
    expect(
      Either.isRight(
        decodeJson({ resourceType: 'Bundle', type: 'collection', entry: [patientEntry] })
      )
    ).toBe(true)
  })

  test.each<[string, unknown, string?]>([
    ['another type of Bundle', { resourceType: 'Bundle', type: 'batch', entry: [patientEntry] }],
    ['a resource that is not a Bundle', patientEntry.resource],
    ['an empty entry array', { resourceType: 'Bundle', type: 'collection', entry: [] }],
    [
      'an entry with no resource',
      { resourceType: 'Bundle', type: 'collection', entry: [{ fullUrl: 'urn:uuid:1' }] },
    ],
    [
      'a resource with no id',
      {
        resourceType: 'Bundle',
        type: 'collection',
        entry: [{ resource: { resourceType: 'Patient' } }],
      },
    ],
    [
      'a path outside people/',
      { resourceType: 'Bundle', type: 'collection', entry: [patientEntry] },
      'people/../index.json',
    ],
    [
      'a path naming no member key',
      { resourceType: 'Bundle', type: 'collection', entry: [patientEntry] },
      'people/Person-1.json',
    ],
  ])('does not read %s', (_, json, path) => {
    expect(Either.isLeft(decodeJson(json, path))).toBe(true)
  })
})
