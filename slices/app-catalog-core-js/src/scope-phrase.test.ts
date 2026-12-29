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
        'system/*.cruds',
        'wildflower/launch',
        'not-a-scope',
      ].map(scopePhraseOf)
    ).toEqual([
      'know how the app was launched',
      'confirm who you are',
      'read and search Patient demographics',
      'create and update Observations',
      'read all medical record types',
      'create, read, update, delete, and search all medical record types',
      'launch apps you have access to',
      'not-a-scope',
    ])
  })
})
