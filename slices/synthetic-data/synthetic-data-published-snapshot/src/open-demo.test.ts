import { SmartClient } from '@wildflowerhealthio/fhir-r4-react/smart'
import { FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Snapshot } from '@wildflowerhealthio/synthetic-data-core-js'
import { DateTime, Effect, Either, Option, Schema } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { PUBLISHED_DEMO_PEOPLE } from './demo-seed.ts'
import { openPublishedDemo } from './open-demo.ts'

const decodeResource = Schema.decodeUnknownSync(FhirResourceSchema)

/** A snapshot of everyone published, each a Patient whose id is their key, served by a stubbed `fetch`. */
const servePublishedPeople = (): void => {
  const files = Snapshot.assemble(
    DateTime.unsafeMake('2026-09-28T12:00:00.000Z'),
    '0123456789abcdef0123456789abcdef01234567',
    [...PUBLISHED_DEMO_PEOPLE.memberKeys].map((key) => ({
      member: { key, displayName: key, summary: '' },
      resources: [decodeResource({ resourceType: 'Patient', id: key })],
    }))
  ).pipe(Either.flatMap(Snapshot.filesOf), Either.getOrThrow)
  vi.stubGlobal('fetch', (url: URL): Promise<Response> => {
    const file = files.find(
      ({ path }) => new URL(path, PUBLISHED_DEMO_PEOPLE.snapshotRoot).href === url.href
    )
    return Promise.resolve(
      file?._tag === 'Text' ? new Response(file.text) : new Response('', { status: 404 })
    )
  })
}

beforeEach(servePublishedPeople)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('openPublishedDemo', () => {
  it('opens on everyone published, with no token and no launch patient', async () => {
    const { connection, runSmart } = await openPublishedDemo()

    const people = await runSmart(
      Effect.flatMap(SmartClient, (client) =>
        Effect.forEach([...PUBLISHED_DEMO_PEOPLE.memberKeys], (key) =>
          client.request(`Patient/${key}`)
        )
      )
    )

    expect(people).toMatchObject(
      [...PUBLISHED_DEMO_PEOPLE.memberKeys].map((id) => ({ resourceType: 'Patient', id }))
    )
    expect(connection.launchPatientId).toEqual(Option.none())
    expect(connection.accessToken).toEqual(Option.none())
  })

  it('rejects naming the file it could not read', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))

    await expect(openPublishedDemo()).rejects.toThrow(
      'index.json: It could not be fetched: Failed to fetch'
    )
  })
})
