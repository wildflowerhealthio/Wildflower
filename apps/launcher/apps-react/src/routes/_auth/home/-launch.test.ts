import { cleanup } from '@testing-library/react'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { WILDFLOWER_CATALOG_SOURCE } from '@wildflowerhealthio/apps-core-js'
import { Either, Option, Schema } from 'effect'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

import {
  type ServerRequest,
  stubCatalogAndServer,
  testRunAuthed,
} from '../../../stub-server.test-helpers.tsx'
import { LaunchProblem } from './-launch-error.ts'
import { launchApp, launchableAppOf } from './-launch.ts'

const bundledApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(
  Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
)
const medications = bundledApps.find(({ name }) => name === 'Wildflower Medications')
if (medications === undefined) throw new Error('the bundled catalog has no Medications')

/** `$set-context`'s answer: a `Parameters` holding `parameters`. */
const parametersOf = (...parameters: readonly object[]): object => ({
  resourceType: 'Parameters',
  parameter: parameters,
})

/** `$set-context` answering `status` with `body` as FHIR JSON. */
const answering = (status: number, body?: object) => (): Response =>
  body === undefined
    ? new Response(null, { status })
    : Response.json(body, { status, headers: { 'content-type': 'application/fhir+json' } })

const minted = answering(200, parametersOf({ name: 'launchID', valueString: 'minted-launch' }))

/**
 * Launches `launchUrl`'s Medications against a server answering with
 * `answer`, and gives what it answered, every URL it navigated to and every
 * request it sent.
 */
const launchAgainst = async (
  answer: () => Response,
  launchUrl: string = medications.launchUrl ?? ''
): Promise<{
  readonly result: Either.Either<void, LaunchProblem>
  readonly navigatedTo: readonly string[]
  readonly requests: readonly ServerRequest[]
}> => {
  const requests = stubCatalogAndServer([], answer)
  const navigatedTo: string[] = []
  const launchableApp = Option.getOrThrow(launchableAppOf({ ...medications, launchUrl }))
  const result = await launchApp(
    {
      runAuthed: testRunAuthed,
      navigate: (url) => {
        navigatedTo.push(url)
      },
    },
    launchableApp
  )
  return { result, navigatedTo, requests }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('launchApp', () => {
  test('asks $set-context for the app’s catalog id, then goes to its launch URL with iss and launch', async () => {
    const { result, navigatedTo, requests } = await launchAgainst(minted)

    expect(result).toEqual(Either.void)
    expect(navigatedTo).toEqual([
      'https://medications.wildflowerhealth.io/?iss=https%3A%2F%2Fserver.example&launch=minted-launch',
    ])
    expect(
      requests.map(({ method, path, headers, body }) => ({
        method,
        path,
        contentType: headers.get('content-type'),
        body,
      }))
    ).toEqual([
      {
        method: 'POST',
        path: '/$set-context',
        contentType: 'application/fhir+json',
        body: parametersOf({ name: 'appID', valueString: medications.id }),
      },
    ])
  })

  test('keeps a query the launch URL already has', async () => {
    const { navigatedTo } = await launchAgainst(
      minted,
      'https://app.example/launch.html?site=a%20b'
    )

    expect(navigatedTo).toEqual([
      'https://app.example/launch.html?site=a%20b&iss=https%3A%2F%2Fserver.example&launch=minted-launch',
    ])
  })

  test.each([400, 403, 409, 413, 415, 500])(
    'a %i refusal goes nowhere, and says what the server’s outcome said',
    async (status) => {
      const { result, navigatedTo } = await launchAgainst(
        answering(
          status,
          parametersOf({
            name: 'outcome',
            resource: {
              resourceType: 'OperationOutcome',
              issue: [{ severity: 'error', code: 'x', details: { text: `Refused (${status}).` } }],
            },
          })
        )
      )

      expect(navigatedTo).toEqual([])
      expect(result).toEqual(
        Either.left(
          LaunchProblem.Refused({
            message: 'Your server wouldn’t open Wildflower Medications.',
            serverSaid: Option.some(`Refused (${status}).`),
          })
        )
      )
    }
  )

  test('an app not added (404) goes nowhere, and reads plainly, not as the server’s words', async () => {
    const { result, navigatedTo } = await launchAgainst(
      answering(
        404,
        parametersOf({
          name: 'outcome',
          resource: {
            resourceType: 'OperationOutcome',
            issue: [
              {
                severity: 'error',
                code: 'not-found',
                details: { text: 'No app with this `appID` is registered on this server.' },
              },
            ],
          },
        })
      )
    )

    expect(navigatedTo).toEqual([])
    expect(result).toEqual(
      Either.left(LaunchProblem.NotAdded({ appName: 'Wildflower Medications' }))
    )
  })

  test('a sign-in without wildflower/launch goes nowhere, naming the scope', async () => {
    const { result, navigatedTo } = await launchAgainst(
      answering(403, { error: 'InsufficientScope', missingScopes: ['wildflower/launch'] })
    )

    expect(navigatedTo).toEqual([])
    expect(result).toEqual(
      Either.left(
        LaunchProblem.NotAllowed({
          insufficientScope: { error: 'InsufficientScope', missingScopes: ['wildflower/launch'] },
        })
      )
    )
  })

  test('a 404 that is not the operation’s own goes nowhere, and is only this launch’s failure', async () => {
    const { result, navigatedTo } = await launchAgainst(answering(404))

    expect(navigatedTo).toEqual([])
    expect(result).toEqual(
      Either.left(
        LaunchProblem.Refused({
          message: 'Couldn’t open Wildflower Medications. Try again in a moment.',
          serverSaid: Option.none(),
        })
      )
    )
  })
})
