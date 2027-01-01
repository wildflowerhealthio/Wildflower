import { Array, Either, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { readSetUpApps, type SetUpApp } from '../index.ts'
import { runAgainstServer, SERVER_ORIGIN } from '../test-server.test-helpers.ts'
import {
  listedClientOf,
  listedClientOfSetUpApp,
  serverCatalogSetUpApps,
} from './set-up-apps.test-helpers.ts'

/** The Server Docs, as a new server sets them up. */
const serverDocs = Option.getOrThrow(
  Array.findFirst(serverCatalogSetUpApps, ({ name }) => name === 'Wildflower Server Docs')
)

describe('readSetUpApps', () => {
  it('reads the server’s list of clients, keeping each that names a softwareId and a launch page', async () => {
    const { outcome, requests } = await runAgainstServer(readSetUpApps, () => ({
      status: 200,
      body: [
        listedClientOf({ clientId: 'launcher', name: 'Wildflower Launcher', softwareId: null }),
        ...serverCatalogSetUpApps.map(listedClientOfSetUpApp),
        listedClientOf({
          clientId: 'no-launch-page',
          name: 'Signs in by itself',
          softwareId: '1f4b7d0e-6f1c-4a43-9a8e-2c3e4d5f6a7b',
        }),
        listedClientOf({
          clientId: 'no-software-id',
          name: 'Registered by hand',
          softwareId: null,
          initiateLoginUri: 'https://by-hand.example/launch',
        }),
      ],
    }))
    expect(outcome).toEqual(Either.right(serverCatalogSetUpApps))
    expect(requests.map(({ method, url }) => `${method} ${url}`)).toEqual([
      `GET ${SERVER_ORIGIN}/authorization/clients`,
    ])
  })

  it('keeps the first of several clients registered for one softwareId', async () => {
    const { outcome } = await runAgainstServer(readSetUpApps, () => ({
      status: 200,
      body: [
        listedClientOfSetUpApp(serverDocs),
        listedClientOfSetUpApp({ ...serverDocs, clientId: 'second' }),
      ],
    }))
    expect(Either.map(outcome, (apps) => apps.map(({ clientId }) => clientId))).toEqual(
      Either.right([serverDocs.clientId])
    )
  })
})

describe('setUpAppOf', () => {
  /** What `readSetUpApps` makes of a list holding only the client of `fields`. */
  const decodeClient = (
    fields: Parameters<typeof listedClientOf>[0]
  ): Promise<Either.Either<readonly SetUpApp[], unknown>> =>
    runAgainstServer(readSetUpApps, () => ({ status: 200, body: [listedClientOf(fields)] })).then(
      ({ outcome }) => outcome
    )

  it('keeps a client that is turned off: it is still set up', async () => {
    expect(
      await decodeClient({
        clientId: 'docs',
        name: 'Wildflower Server Docs',
        softwareId: '36a8d5fb-cb9e-4353-b0b8-42d98632216a',
        initiateLoginUri: 'https://server-docs.wildflowerhealth.io/',
        disabledAt: '2026-12-31T13:00:00Z',
      })
    ).toEqual(
      Either.right([
        {
          softwareId: '36a8d5fb-cb9e-4353-b0b8-42d98632216a',
          clientId: 'docs',
          name: 'Wildflower Server Docs',
          launchPage: 'https://server-docs.wildflowerhealth.io/',
          logo: Option.none(),
        },
      ])
    )
  })

  it('calls a client registered with no name by its launch page’s host', async () => {
    expect(
      Either.map(
        await decodeClient({
          clientId: 'unnamed',
          name: '',
          softwareId: '36a8d5fb-cb9e-4353-b0b8-42d98632216a',
          initiateLoginUri: 'https://server-docs.wildflowerhealth.io/launch',
        }),
        (apps) => apps.map(({ name }) => name)
      )
    ).toEqual(Either.right(['server-docs.wildflowerhealth.io']))
  })

  it('is none for a client with no softwareId or no launch page', async () => {
    const outcomes = await Promise.all([
      decodeClient({
        clientId: 'no-software-id',
        name: 'Registered by hand',
        softwareId: null,
        initiateLoginUri: 'https://by-hand.example/launch',
      }),
      decodeClient({
        clientId: 'no-launch-page',
        name: 'Signs in by itself',
        softwareId: '1f4b7d0e-6f1c-4a43-9a8e-2c3e4d5f6a7b',
      }),
    ])
    expect(outcomes).toEqual([Either.right([]), Either.right([])])
  })

  it('is none for a client whose launch page the launcher can’t send a browser to with a launch', async () => {
    const launchPages = [
      'javascript:alert(1)',
      'http://example.com/launch',
      'https://app.example/launch?iss=https%3A%2F%2Fother.example',
      'https://app.example/launch?launch=abc',
      'https://app.example/launch#start',
      'not a url',
      'http://localhost:5173/launch',
      'http://127.0.0.1:8080/',
      'http://[::1]/launch',
      'https://app.example/launch?site=a',
    ]
    const outcomes = await Promise.all(
      launchPages.map((initiateLoginUri) =>
        decodeClient({
          clientId: 'app',
          name: 'An app',
          softwareId: '36a8d5fb-cb9e-4353-b0b8-42d98632216a',
          initiateLoginUri,
        })
      )
    )
    expect(outcomes.map(Either.map((apps) => apps.map(({ launchPage }) => launchPage)))).toEqual([
      Either.right([]),
      Either.right([]),
      Either.right([]),
      Either.right([]),
      Either.right([]),
      Either.right([]),
      Either.right(['http://localhost:5173/launch']),
      Either.right(['http://127.0.0.1:8080/']),
      Either.right(['http://[::1]/launch']),
      Either.right(['https://app.example/launch?site=a']),
    ])
  })

  it('is none for a client whose softwareId the home screen couldn’t hold', async () => {
    const outcomes = await Promise.all(
      [' 36a8d5fb', '36a8d5fb ', ''].map((softwareId) =>
        decodeClient({
          clientId: 'app',
          name: 'An app',
          softwareId,
          initiateLoginUri: 'https://app.example/launch',
        })
      )
    )
    expect(outcomes).toEqual([Either.right([]), Either.right([]), Either.right([])])
  })
})
