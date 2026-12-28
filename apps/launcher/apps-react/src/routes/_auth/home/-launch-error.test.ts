import { SetContext } from '@wildflowerhealthio/apps-core-js/http-api-definition'
import { Option } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import { LaunchProblem, makeLaunchProblem } from './-launch-error.ts'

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
