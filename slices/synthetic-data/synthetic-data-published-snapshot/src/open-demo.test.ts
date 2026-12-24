import { SmartClient } from '@wildflowerhealthio/fhir-r4-react/smart'
import { Effect, Option } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { PUBLISHED_DEMO_PEOPLE } from './demo-seed.ts'
import { openEmptyDemo, openPublishedDemo } from './open-demo.ts'
import { publishedSnapshotStub } from './test-helpers.ts'

beforeEach(() => {
  vi.stubGlobal('fetch', publishedSnapshotStub().fetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('openEmptyDemo', () => {
  it('opens on a server that holds nobody, without reading the snapshot', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)

    const { runSmart } = await openEmptyDemo()
    const people = await runSmart(
      Effect.flatMap(SmartClient, (client) => client.request('Patient'))
    )

    expect(people).toMatchObject({ resourceType: 'Bundle', type: 'searchset', entry: [] })
    expect(fetchMock).not.toHaveBeenCalled()
  })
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
