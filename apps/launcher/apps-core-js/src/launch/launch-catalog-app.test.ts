import { Either, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { SetContext } from '../http-api-definition/index.ts'
import { launchCatalogApp } from '../index.ts'
import { runAgainstServer, SERVER_ORIGIN, type StubAnswer } from '../test-server.test-helpers.ts'

const MEDICATIONS_ID = '51a557fd-12cb-427b-8136-5150f6ae5628'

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

const launchOf = (launchUrl: string): ReturnType<typeof launchCatalogApp> =>
  launchCatalogApp({ appId: MEDICATIONS_ID, launchUrl })

describe('launchCatalogApp', () => {
  it('posts the app’s catalog id as appID, in a Parameters, to $set-context at the FHIR base', async () => {
    const { requests } = await runAgainstServer(
      launchOf('https://medications.wildflowerhealth.io/'),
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
          parameter: [{ name: 'appID', valueString: MEDICATIONS_ID }],
        },
      },
    ])
  })

  it('answers the launch URL with iss and the minted launch, after any query it has', async () => {
    const [plain, withQuery] = await Promise.all(
      [
        'https://medications.wildflowerhealth.io/',
        'https://app.example/launch.html?site=a%20b',
      ].map((launchUrl) =>
        runAgainstServer(launchOf(launchUrl), () => ({ status: 200, body: minted }))
      )
    )
    expect([plain?.outcome, withQuery?.outcome]).toEqual([
      Either.right(
        'https://medications.wildflowerhealth.io/?iss=https%3A%2F%2Fruth.wildflower.example&launch=minted-launch'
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
        runAgainstServer(launchOf('https://medications.wildflowerhealth.io/'), () => ({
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
      launchOf('https://medications.wildflowerhealth.io/'),
      () => ({
        status: 403,
        body: { error: 'InsufficientScope', missingScopes: ['wildflower/launch'] },
      })
    )
    expect(outcome).toEqual(
      Either.left({ error: 'InsufficientScope', missingScopes: ['wildflower/launch'] })
    )
  })

  it('fails as AppNotRegistered for the operation’s own 404: the app isn’t added', async () => {
    const { outcome } = await runAgainstServer(
      launchOf('https://medications.wildflowerhealth.io/'),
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
        runAgainstServer(launchOf('https://medications.wildflowerhealth.io/'), () => answer)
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
