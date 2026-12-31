import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { requestedAccessOf, scopePhraseOf } from './index.ts'

describe('requestedAccessOf', () => {
  it('should tell what the app can reach from what its sign-in needs, each once', () => {
    expect(
      requestedAccessOf({
        scopes: ['launch', 'system/Observation.rs', 'openid', 'system/Observation.rs'],
      })
    ).toEqual(
      Option.some({
        accessPhrases: ['read and search Observations, for everyone on your server'],
        signInPhrases: ['know how the app was launched', 'confirm who you are'],
      })
    )
  })

  it('should count access that outlasts the sign-in, and launching apps, as access', () => {
    expect(requestedAccessOf({ scopes: ['offline_access', 'wildflower/launch'] })).toEqual(
      Option.some({
        accessPhrases: [scopePhraseOf('offline_access'), scopePhraseOf('wildflower/launch')],
        signInPhrases: [],
      })
    )
  })

  it('should tell an app that asks for nothing more than sign-in from one whose entry doesn’t say', () => {
    expect([requestedAccessOf({ scopes: ['openid'] }), requestedAccessOf({})]).toEqual([
      Option.some({ accessPhrases: [], signInPhrases: ['confirm who you are'] }),
      Option.none(),
    ])
  })
})
