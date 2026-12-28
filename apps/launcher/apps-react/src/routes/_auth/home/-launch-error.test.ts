import { Option } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import { encodeLaunchError, LaunchProblem, launchProblemOf } from './-launch-error.ts'

describe('launchProblemOf', () => {
  test('an InsufficientScope body round-trips so the notice can name the scopes', () => {
    const insufficientScope = {
      error: 'InsufficientScope',
      missingScopes: ['wildflower/launch'],
    } as const

    expect(launchProblemOf(encodeLaunchError(insufficientScope))).toEqual(
      Option.some(LaunchProblem.NotAllowed({ insufficientScope }))
    )
  })

  test('a refusal is a plain sentence naming the app, the server’s words kept as detail', () => {
    expect([
      launchProblemOf(
        encodeLaunchError({
          error: 'SetContextRefused',
          appName: 'Wildflower Medications',
          serverSaid: 'No app with this `appID` is registered on this server.',
        })
      ),
      launchProblemOf(
        encodeLaunchError({ error: 'SetContextRefused', appName: 'Wildflower Medications' })
      ),
    ]).toEqual([
      Option.some(
        LaunchProblem.Refused({
          message: 'Your server wouldn’t open Wildflower Medications.',
          serverSaid: Option.some('No app with this `appID` is registered on this server.'),
        })
      ),
      Option.some(
        LaunchProblem.Refused({
          message: 'Your server wouldn’t open Wildflower Medications.',
          serverSaid: Option.none(),
        })
      ),
    ])
  })

  test('each other failure has its own sentence, and a server too old the page’s state', () => {
    expect(
      [
        encodeLaunchError({ error: 'NotOnHomeScreen' }),
        encodeLaunchError({ error: 'LaunchFailed', appName: 'Wildflower Plots' }),
        encodeLaunchError({ error: 'ServerTooOld' }),
      ].map(launchProblemOf)
    ).toEqual([
      Option.some(
        LaunchProblem.Refused({
          message: 'That app isn’t on your home screen any more.',
          serverSaid: Option.none(),
        })
      ),
      Option.some(
        LaunchProblem.Refused({
          message: 'Couldn’t open Wildflower Plots. Try again in a moment.',
          serverSaid: Option.none(),
        })
      ),
      Option.some(LaunchProblem.ServerTooOld()),
    ])
  })

  test('no param is no problem; one that is not a launch-error body is the generic sentence', () => {
    const generic = Option.some(
      LaunchProblem.Refused({ message: 'That app couldn’t be opened.', serverSaid: Option.none() })
    )
    expect([undefined, ''].map(launchProblemOf)).toEqual([Option.none(), Option.none()])
    for (const value of [
      null,
      {},
      { error: 42 },
      { error: '__proto__' },
      { error: 'AppNotFound' },
    ]) {
      const param = btoa(JSON.stringify(value)).replace(/=+$/, '')
      expect(launchProblemOf(param)).toEqual(generic)
    }
    expect(launchProblemOf('not-valid-base64-json!!')).toEqual(generic)
  })
})
