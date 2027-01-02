import { Either, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { SetContext } from '../http-api-definition/index.ts'
import { launchSetUpApp } from '../index.ts'
import { runAgainstServer, SERVER_ORIGIN, type StubAnswer } from '../test-server.test-helpers.ts'

/** The `softwareId` the Server Docs' client was registered for. */
const SERVER_DOCS_ID = '36a8d5fb-cb9e-4353-b0b8-42d98632216a'

/** `$set-context`'s answer: a `Parameters` holding `parameters`. */
const parametersOf = (...parameters: readonly object[]): object => ({
  resourceType: 'Parameters',
  parameter: parameters,
})

/** The `outcome` parameter of an error with `text`, as the server words it. */
const errorOutcome = (code: string, text: string): object => ({
  name: 'outcome',
  resource: {
    resourceType: 'OperationOutcome',
    issue: [{ severity: 'error', code, details: { text } }],
  },
})

const minted = parametersOf(
  { name: 'launchID', valueString: 'minted-launch' },
  {
    name: 'outcome',
    resource: {
      resourceType: 'OperationOutcome',
      issue: [
        { severity: 'information', code: 'informational', details: { text: 'Context set.' } },
      ],
    },
  }
)

/** A launch of the Server Docs, at `launchPage`, for no patient. */
const launchOf = (launchPage: string): ReturnType<typeof launchSetUpApp> =>
  launchSetUpApp(Option.none(), { softwareId: SERVER_DOCS_ID, launchPage })

describe('launchSetUpApp', () => {
  it('posts the app’s softwareId as appID alone, in a Parameters, to $set-context at the FHIR base', async () => {
    const { requests } = await runAgainstServer(
      launchOf('https://server-docs.wildflowerhealth.io/'),
      () => ({
        status: 200,
        body: minted,
      })
    )
    expect(
      requests.map(({ method, url, contentType, body }) => ({ method, url, contentType, body }))
    ).toEqual([
      {
        method: 'POST',
        url: `${SERVER_ORIGIN}/$set-context`,
        contentType: 'application/fhir+json',
        body: {
          resourceType: 'Parameters',
          parameter: [{ name: 'appID', valueString: SERVER_DOCS_ID }],
        },
      },
    ])
  })

  it('sends the patient a launch is for as a patient reference, and keeps it out of the URL that opens the app', async () => {
    const { outcome, requests } = await runAgainstServer(
      launchSetUpApp(Option.some('lovelace'), {
        softwareId: SERVER_DOCS_ID,
        launchPage: 'https://server-docs.wildflowerhealth.io/',
      }),
      () => ({ status: 200, body: minted })
    )
    expect({ outcome, bodies: requests.map(({ body }) => body) }).toEqual({
      outcome: Either.right(
        'https://server-docs.wildflowerhealth.io/?iss=https%3A%2F%2Fruth.wildflower.example&launch=minted-launch'
      ),
      bodies: [
        {
          resourceType: 'Parameters',
          parameter: [
            { name: 'appID', valueString: SERVER_DOCS_ID },
            { name: 'patient', valueReference: { reference: 'Patient/lovelace' } },
          ],
        },
      ],
    })
  })

  it('answers the launch page with iss and the minted launch, after any query it has', async () => {
    const [plain, withQuery] = await Promise.all(
      [
        'https://server-docs.wildflowerhealth.io/',
        'https://app.example/launch.html?site=a%20b',
      ].map((launchPage) =>
        runAgainstServer(launchOf(launchPage), () => ({ status: 200, body: minted }))
      )
    )
    expect([plain?.outcome, withQuery?.outcome]).toEqual([
      Either.right(
        'https://server-docs.wildflowerhealth.io/?iss=https%3A%2F%2Fruth.wildflower.example&launch=minted-launch'
      ),
      Either.right(
        'https://app.example/launch.html?site=a%20b&iss=https%3A%2F%2Fruth.wildflower.example&launch=minted-launch'
      ),
    ])
  })

  it('fails with the outcome’s words for each refusal the server gives', async () => {
    const refusals: readonly (readonly [number, string])[] = [
      [400, 'structure'],
      [403, 'forbidden'],
      [409, 'multiple-matches'],
      [413, 'too-long'],
      [415, 'not-supported'],
      [500, 'exception'],
    ]
    const outcomes = await Promise.all(
      refusals.map(([status, code]) =>
        runAgainstServer(launchOf('https://server-docs.wildflowerhealth.io/'), () => ({
          status,
          body: parametersOf(errorOutcome(code, `Refused with ${status}.`)),
        }))
      )
    )
    expect(outcomes.map(({ outcome }) => outcome)).toEqual(
      refusals.map(([status]) =>
        Either.left(
          new SetContext.SetContextRefused({ outcomeText: Option.some(`Refused with ${status}.`) })
        )
      )
    )
  })

  it('fails as InsufficientScope for a sign-in without wildflower/launch', async () => {
    const { outcome } = await runAgainstServer(
      launchOf('https://server-docs.wildflowerhealth.io/'),
      () => ({
        status: 403,
        body: { error: 'InsufficientScope', missingScopes: ['wildflower/launch'] },
      })
    )
    expect(outcome).toEqual(
      Either.left({ error: 'InsufficientScope', missingScopes: ['wildflower/launch'] })
    )
  })

  it('fails as AppNotRegistered for the operation’s own 404: the app isn’t set up', async () => {
    const { outcome } = await runAgainstServer(
      launchOf('https://server-docs.wildflowerhealth.io/'),
      () => ({
        status: 404,
        body: parametersOf(errorOutcome('not-found', 'No app with this `appID` is registered.')),
      })
    )
    expect(outcome).toEqual(
      Either.left(
        new SetContext.AppNotRegistered({
          outcomeText: Option.some('No app with this `appID` is registered.'),
        })
      )
    )
  })

  it('fails, with nothing to say, for a 404 that is not the operation’s own', async () => {
    const answers: readonly StubAnswer[] = [
      { status: 404 },
      { status: 404, text: 'Not Found' },
      {
        status: 404,
        body: {
          resourceType: 'OperationOutcome',
          issue: [{ severity: 'error', code: 'not-supported', diagnostics: 'Unknown operation' }],
        },
      },
    ]
    const outcomes = await Promise.all(
      answers.map((answer) =>
        runAgainstServer(launchOf('https://server-docs.wildflowerhealth.io/'), () => answer)
      )
    )
    expect(
      outcomes.map(
        ({ outcome }) =>
          Either.isLeft(outcome) &&
          !(outcome.left instanceof SetContext.SetContextRefused) &&
          !(outcome.left instanceof SetContext.AppNotRegistered)
      )
    ).toEqual(answers.map(() => true))
  })
})
