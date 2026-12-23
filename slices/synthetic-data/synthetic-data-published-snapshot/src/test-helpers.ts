import { FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Snapshot } from '@wildflowerhealthio/synthetic-data-core-js'
import { DateTime, Either, Schema } from 'effect'

import { PUBLISHED_DEMO_PEOPLE } from './demo-seed.ts'
import { PUBLISHED_SNAPSHOT_ADDRESS } from './snapshot-files.ts'

/**
 * Test support for the apps that open the published demo.
 *
 * @packageDocumentation
 */

const decodeResource = Schema.decodeUnknownSync(FhirResourceSchema)

/** A stand-in for the web's `fetch` that serves a small snapshot, and what else it was asked for. */
interface PublishedSnapshotStub {
  readonly fetch: typeof globalThis.fetch
  /** The URLs asked for that are not the snapshot's, each answered 404. */
  readonly urlsElsewhere: readonly string[]
}

/**
 * A `fetch` that serves a snapshot of everyone published where the real one is
 * published, each a Patient whose id and given name are their key, holding
 * `recordsOf` them besides.
 *
 * @param recordsOf - A person's other records, as FHIR JSON, by their key
 */
const stubPublishedSnapshot = (
  recordsOf: (memberKey: string) => readonly unknown[] = () => []
): PublishedSnapshotStub => {
  const files = Snapshot.assemble(
    DateTime.unsafeMake('2026-09-28T12:00:00.000Z'),
    '0123456789abcdef0123456789abcdef01234567',
    [...PUBLISHED_DEMO_PEOPLE.memberKeys].map((key) => ({
      member: { key, displayName: key, summary: '' },
      resources: [
        { resourceType: 'Patient', id: key, name: [{ given: [key] }] },
        ...recordsOf(key),
      ].map((resource) => decodeResource(resource)),
    }))
  ).pipe(Either.flatMap(Snapshot.filesOf), Either.getOrThrow)
  const urlsElsewhere: string[] = []
  return {
    urlsElsewhere,
    fetch: (input) => {
      const url = input instanceof Request ? input.url : String(input)
      if (!url.startsWith(PUBLISHED_SNAPSHOT_ADDRESS)) urlsElsewhere.push(url)
      const file = files.find(({ path }) => `${PUBLISHED_SNAPSHOT_ADDRESS}${path}` === url)
      return Promise.resolve(
        file?._tag === 'Text' ? new Response(file.text) : new Response('', { status: 404 })
      )
    },
  }
}

export { type PublishedSnapshotStub, stubPublishedSnapshot }
