import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { addFailureReasonOf, removeFailureReasonOf } from './index.ts'

const CLIENT_ID = '9769f8b274370708d0d3ebb2e3e59b7c'

describe('addFailureReasonOf', () => {
  it.each([
    [
      {
        error: 'invalid_redirect_uri',
        error_description: Option.some('each redirect_uri must be https'),
      },
      {
        message:
          'Your server wouldn’t add it: its catalog entry doesn’t give a safe address to return you to after signing in. The app’s publisher can correct the entry.',
        serverSaid: Option.some('each redirect_uri must be https'),
      },
    ],
    [
      { error: 'invalid_client_metadata', error_description: Option.none() },
      {
        message: 'Your server wouldn’t add it: it didn’t accept this app’s catalog entry.',
        serverSaid: Option.none(),
      },
    ],
    [
      { error: 'ServerDefinedClient', clientId: CLIENT_ID },
      {
        message: 'This app can’t be added here: your server sets it up itself.',
        serverSaid: Option.none(),
      },
    ],
    [
      { error: 'HostEnsuredClient', clientId: CLIENT_ID },
      {
        message: 'This app can’t be added here: your server sets it up itself each time it starts.',
        serverSaid: Option.none(),
      },
    ],
    [
      { error: 'InsufficientScope', missingScopes: ['wildflower/Client.c'] },
      {
        message: 'Your sign-in here isn’t allowed to add apps to your server.',
        serverSaid: Option.none(),
      },
    ],
    [
      new Error('the request failed'),
      { message: 'Couldn’t add it. Try again in a moment.', serverSaid: Option.none() },
    ],
  ])('says why an add failed with %o', (failure, reason) => {
    expect(addFailureReasonOf(failure)).toEqual(reason)
  })
})

describe('removeFailureReasonOf', () => {
  it.each([
    [
      { error: 'ServerDefinedClient', clientId: CLIENT_ID },
      'This app can’t be removed here: your server sets it up itself.',
    ],
    [
      { error: 'HostEnsuredClient', clientId: CLIENT_ID },
      'This app can’t be removed here: your server sets it up itself each time it starts.',
    ],
    [
      { error: 'OwnClient', clientId: CLIENT_ID },
      'This app can’t be removed here: it’s the app you’re using now.',
    ],
    [
      { error: 'InsufficientScope', missingScopes: ['wildflower/Client.d'] },
      'Your sign-in here isn’t allowed to remove apps from your server.',
    ],
    [new Error('the request failed'), 'Couldn’t remove it. Try again in a moment.'],
  ])('says why a remove failed with %o', (failure, message) => {
    expect(removeFailureReasonOf(failure)).toEqual({ message, serverSaid: Option.none() })
  })
})
