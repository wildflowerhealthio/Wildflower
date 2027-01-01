import { cleanup } from '@testing-library/react'
import { Either, Option } from 'effect'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

import {
  SERVER_DOCS,
  SERVER_ORIGIN,
  type ServerRequest,
  stubServer,
  testRunAuthed,
} from '../../../stub-server.test-helpers.tsx'
import { LaunchProblem } from './-launch-error.ts'
import { keepPickedLaunchPatientAt } from './-launch-patient.ts'
import { launchApp } from './-launch.ts'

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
 * Launches the Server Docs, at `launchPage`, against a server answering with
 * `answer`, and gives what it answered, every URL it navigated to and every
 * request it sent.
 */
const launchAgainst = async (
  answer: () => Response,
  launchPage: string = SERVER_DOCS.launchPage
): Promise<{
  readonly result: Either.Either<void, LaunchProblem>
  readonly navigatedTo: readonly string[]
  readonly requests: readonly ServerRequest[]
}> => {
  const requests = stubServer(answer)
  const navigatedTo: string[] = []
  const result = await launchApp(
    {
      runAuthed: testRunAuthed,
      navigate: (url) => {
        navigatedTo.push(url)
      },
    },
    { ...SERVER_DOCS, launchPage }
  )
  return { result, navigatedTo, requests }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.sessionStorage.clear()
})

describe('launchApp', () => {
  test('with no patient picked in the tab, asks $set-context for the app’s softwareId as appID alone, then goes to its launch page with iss and launch', async () => {
    const { result, navigatedTo, requests } = await launchAgainst(minted)

    expect(result).toEqual(Either.void)
    expect(navigatedTo).toEqual([
      'https://server-docs.wildflowerhealth.io/?iss=https%3A%2F%2Fserver.example&launch=minted-launch',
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
        body: parametersOf({ name: 'appID', valueString: SERVER_DOCS.softwareId }),
      },
    ])
  })

  test('sends the patient picked in the tab to $set-context as patient, and keeps it out of the app’s launch URL', async () => {
    keepPickedLaunchPatientAt(
      SERVER_ORIGIN,
      Option.some({ id: 'lovelace', displayName: 'Ada Lovelace', birthDate: '1815-12-10' })
    )

    const { result, navigatedTo, requests } = await launchAgainst(minted)

    expect({ result, navigatedTo, bodies: requests.map(({ body }) => body) }).toEqual({
      result: Either.void,
      navigatedTo: [
        'https://server-docs.wildflowerhealth.io/?iss=https%3A%2F%2Fserver.example&launch=minted-launch',
      ],
      bodies: [
        parametersOf(
          { name: 'appID', valueString: SERVER_DOCS.softwareId },
          { name: 'patient', valueReference: { reference: 'Patient/lovelace' } }
        ),
      ],
    })
  })

  test.each(['lovelace/_history/1', '..', ''])(
    'a kept pick whose id is %j, which the server would refuse, reads as no pick',
    async (id) => {
      window.sessionStorage.setItem(
        `launcher-web.launch-patient:${SERVER_ORIGIN}`,
        JSON.stringify({ id, displayName: 'Ada Lovelace' })
      )

      const { result, requests } = await launchAgainst(minted)

      expect({ result, bodies: requests.map(({ body }) => body) }).toEqual({
        result: Either.void,
        bodies: [parametersOf({ name: 'appID', valueString: SERVER_DOCS.softwareId })],
      })
    }
  )

  test('a pick kept for another server reads as no pick', async () => {
    keepPickedLaunchPatientAt(
      'https://other.example',
      Option.some({ id: 'osler', displayName: 'William Osler' })
    )

    const { requests } = await launchAgainst(minted)

    expect(requests.map(({ body }) => body)).toEqual([
      parametersOf({ name: 'appID', valueString: SERVER_DOCS.softwareId }),
    ])
  })

  test('keeps a query the launch page already has', async () => {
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
            message: 'Your server wouldn’t open Wildflower Server Docs.',
            serverSaid: Option.some(`Refused (${status}).`),
          })
        )
      )
    }
  )

  test('an app not set up (404) goes nowhere, and reads plainly, not as the server’s words', async () => {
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
      Either.left(LaunchProblem.NotSetUp({ appName: 'Wildflower Server Docs' }))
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
          message: 'Couldn’t open Wildflower Server Docs. Try again in a moment.',
          serverSaid: Option.none(),
        })
      )
    )
  })
})
