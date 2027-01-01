import { Effect, Either } from 'effect'

import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import type { ServerCatalogReadFailure } from '../index.ts'

import {
  readServerCatalogSoftwareIds,
  SERVER_CATALOG_SOFTWARE_IDS,
  SignedInFhirBase,
} from '../index.ts'
import { serverCatalogJson, stubServerCatalog } from './set-up-apps.test-helpers.ts'

const FHIR_BASE = 'https://turing.wildflower.example'

/** What reading the server's catalog gave, signed in at {@link FHIR_BASE}. */
const readCatalog = (): Promise<Either.Either<readonly string[], ServerCatalogReadFailure>> =>
  Effect.runPromise(
    readServerCatalogSoftwareIds.pipe(
      Effect.either,
      Effect.provide(SignedInFhirBase.layerOf(() => `${FHIR_BASE}/`))
    )
  )

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('readServerCatalogSoftwareIds', () => {
  it('reads the ids the server’s catalog lists, in its order, with no credentials and no headers', async () => {
    const requests = stubServerCatalog(() => Response.json(serverCatalogJson))
    expect(await readCatalog()).toEqual(
      Either.right([SERVER_CATALOG_SOFTWARE_IDS.appCatalog, SERVER_CATALOG_SOFTWARE_IDS.serverDocs])
    )
    expect(
      requests.map(({ url, init }) => ({
        url,
        credentials: init?.credentials,
        headers: [...new Headers(init?.headers).keys()],
      }))
    ).toEqual([{ url: `${FHIR_BASE}/apps`, credentials: 'omit', headers: [] }])
  })

  it('reads none from a server that serves no catalog', async () => {
    stubServerCatalog(() => new Response('Not Found', { status: 404 }))
    expect(await readCatalog()).toEqual(Either.right([]))
  })

  it('fails on any other answer that is no catalog', async () => {
    stubServerCatalog(() => new Response('Bad Gateway', { status: 502 }))
    const failed = await readCatalog()
    stubServerCatalog(() => Response.json({ apps: [] }))
    expect([Either.isLeft(failed), Either.isLeft(await readCatalog())]).toEqual([true, true])
  })
})
