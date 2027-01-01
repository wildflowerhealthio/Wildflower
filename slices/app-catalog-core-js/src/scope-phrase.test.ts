import { describe, expect, it } from 'vite-plus/test'

import { scopePhraseOf } from './index.ts'

describe('scopePhraseOf', () => {
  it('puts each kind of scope a catalog app asks for into words', () => {
    expect(
      [
        'launch',
        'openid',
        'system/Patient.rs',
        'system/Observation.cu',
        'patient/*.read',
        'user/Observation.rs',
        'system/*.cruds',
        'wildflower/launch',
        'wildflower/RequestLog.r',
        'not-a-scope',
      ].map(scopePhraseOf)
    ).toEqual([
      'know how the app was launched',
      'confirm who you are',
      'read and search Patient demographics, for everyone on your server',
      'create and update Observations, for everyone on your server',
      'read all medical record types, for one person',
      'read and search Observations, for everyone you have access to',
      'create, read, update, delete, and search all medical record types, for everyone on your server',
      'launch apps you have access to',
      'read Request log',
      'not-a-scope',
    ])
  })
})
