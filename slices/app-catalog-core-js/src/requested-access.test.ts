import { describe, expect, it } from 'vite-plus/test'

import { requestedAccessOf } from './index.ts'

describe('requestedAccessOf', () => {
  it('should tell what the app does with records from what its sign-in needs, each once', () => {
    expect(
      requestedAccessOf({
        scopes: [
          'launch',
          'system/Observation.rs',
          'openid',
          'system/Observation.rs',
          'wildflower/Client.r',
        ],
      })
    ).toEqual({
      recordPhrases: [
        'read and search Observations, for everyone on your server',
        'read Connected apps',
      ],
      signInPhrases: ['know how the app was launched', 'confirm who you are'],
    })
  })

  it('should ask for nothing when the entry lists no scopes', () => {
    expect(requestedAccessOf({})).toEqual({ recordPhrases: [], signInPhrases: [] })
  })
})
