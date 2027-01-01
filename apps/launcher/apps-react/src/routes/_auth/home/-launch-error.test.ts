import { SetContext } from '@wildflowerhealthio/apps-core-js/http-api-definition'
import { Option } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import {
  APP_NOT_SET_UP,
  LaunchProblem,
  makeLaunchProblem,
  NOT_ON_HOME_SCREEN,
  SERVER_NEEDS_UPDATE,
  SET_UP_APPS_UNREAD,
} from './-launch-error.ts'

describe('makeLaunchProblem', () => {
  test('a refusal is a plain sentence naming the app, the server’s words kept as detail', () => {
    expect([
      makeLaunchProblem(
        'Wildflower Medications',
        new SetContext.SetContextRefused({
          outcomeText: Option.some('No app with this `appID` is registered on this server.'),
        })
      ),
      makeLaunchProblem(
        'Wildflower Medications',
        new SetContext.SetContextRefused({ outcomeText: Option.none() })
      ),
    ]).toEqual([
      LaunchProblem.Refused({
        message: 'Your server wouldn’t open Wildflower Medications.',
        serverSaid: Option.some('No app with this `appID` is registered on this server.'),
      }),
      LaunchProblem.Refused({
        message: 'Your server wouldn’t open Wildflower Medications.',
        serverSaid: Option.none(),
      }),
    ])
  })

  test('a sign-in without the scope names it; any other failure has a sentence of its own', () => {
    const insufficientScope = {
      error: 'InsufficientScope' as const,
      missingScopes: ['wildflower/launch'],
    }
    expect([
      makeLaunchProblem('Wildflower Plots', insufficientScope),
      makeLaunchProblem('Wildflower Plots', new Error('network')),
    ]).toEqual([
      LaunchProblem.NotAllowed({ insufficientScope }),
      LaunchProblem.Refused({
        message: 'Couldn’t open Wildflower Plots. Try again in a moment.',
        serverSaid: Option.none(),
      }),
    ])
  })
})

describe('what a launch of something the home screen can’t open says', () => {
  test('is true of each case: not on the home screen, no longer set up, apps unread, the server needing an update', () => {
    expect([NOT_ON_HOME_SCREEN, APP_NOT_SET_UP, SET_UP_APPS_UNREAD, SERVER_NEEDS_UPDATE]).toEqual(
      [
        'That app isn’t on your home screen.',
        'That app isn’t set up on your server any more.',
        'Couldn’t read the apps set up on your server. Try again in a moment.',
        'Your server needs an update before the launcher can show your apps. Update it, then reload this page.',
      ].map((message) => LaunchProblem.Refused({ message, serverSaid: Option.none() }))
    )
  })
})
