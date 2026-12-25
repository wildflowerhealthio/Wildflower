import { describe, expect, it } from 'vite-plus/test'

import { makeMessageKeyRecorder } from './message-key-recorder.ts'

const MANIFEST_MESSAGE_KEYS = ['Session', 'Received']

describe('makeMessageKeyRecorder', () => {
  // Each way the watchapps' decoders look a key up; none is in the payload.
  it.each<[string, (payload: object) => unknown]>([
    ['a property read', (payload) => Reflect.get(payload, 'Sesion')],
    ['an `in` check', (payload) => 'Sesion' in payload],
    ['a descriptor read', (payload) => Object.getOwnPropertyDescriptor(payload, 'Sesion')],
  ])('should report a key the manifest lacks after %s that finds nothing', (_, read) => {
    // Arrange
    const recorder = makeMessageKeyRecorder(MANIFEST_MESSAGE_KEYS)
    const payload = recorder.recordReads({ Session: [1] })
    if (typeof payload !== 'object' || payload === null) {
      throw new Error('The payload is no longer an object')
    }

    // Act
    read(payload)
    read(payload)

    // Assert
    expect(recorder.unlistedKeys()).toEqual(['Sesion'])
  })

  it('should report a key the manifest lacks in a message sent, or in a payload nobody reads', () => {
    const recorder = makeMessageKeyRecorder(MANIFEST_MESSAGE_KEYS)
    recorder.recordWrites({ Received: 1, Recieved: 1 })
    recorder.recordReads({ Sesion: [1] })
    expect(recorder.unlistedKeys()).toEqual(['Recieved', 'Sesion'])
  })

  it('should report nothing for listed keys, key numbers or the payload being logged', () => {
    // Arrange
    const recorder = makeMessageKeyRecorder(MANIFEST_MESSAGE_KEYS)
    const dictionary = { '10000': [1], Session: [2] }

    // Act
    const payload = recorder.recordReads(dictionary)
    recorder.recordWrites({ Received: 1 })
    const logged = JSON.stringify(payload)

    // Assert
    expect(logged).toBe(JSON.stringify(dictionary))
    expect(recorder.unlistedKeys()).toEqual([])
  })

  it('should hand back a payload that is no dictionary as it is', () => {
    const recorder = makeMessageKeyRecorder(MANIFEST_MESSAGE_KEYS)
    expect([undefined, null, 'text'].map(recorder.recordReads)).toEqual([undefined, null, 'text'])
  })
})
