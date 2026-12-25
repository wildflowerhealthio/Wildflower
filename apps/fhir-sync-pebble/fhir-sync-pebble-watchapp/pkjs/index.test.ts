import { PhoneSettings } from '@wildflowerhealthio/fhir-sync-pebble-core/pkjs'
import { makeMessageKeyRecorder, type MessageKeyRecorder } from '@wildflowerhealthio/pebble-pkjs'
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vite-plus/test'

import manifest from '../package.json' with { type: 'json' }

// src/index.ts is the glue between PebbleKit JS and the core: what it does
// with each message is WatchSync.receive's, tested in the core. These run the
// glue itself, loaded fresh per test over stand-ins for the PebbleKit JS
// globals (pebble-pkjs/pebble-kit-js), with fake timers: the settings sent
// again, the answer sent exactly once, the request's failures and timeout. Every
// message passes through a MessageKeyRecorder, so a test also fails when a key
// the phone reads or writes isn't in the Pebble manifest.

/** src/index.ts, imported by URL so the Node-side type-check never loads its ES5 globals. */
const INDEX_URL = new URL('src/index.ts', import.meta.url).href

const SETTINGS: PhoneSettings.Settings = {
  patientId: 'ada-lovelace',
  patientName: 'Ada Lovelace',
  patientBirthDate: '1815-12-10',
  accessToken: 'token',
  fhirBaseUrl: 'https://fhir.example/r4',
}
const CONNECTION_ID = PhoneSettings.connectionId(SETTINGS)
const RECEIVED_AT_MS = 1_790_000_000_000

/** One XMLHttpRequest the glue made, and the stand-in's record of it. */
class FakeXmlHttpRequest {
  status = 0
  responseText = ''
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  method = ''
  url = ''
  body: unknown = undefined
  aborted = false
  readonly headers: Record<string, string> = {}

  constructor() {
    requests.push(this)
  }

  open(method: string, url: string): void {
    this.method = method
    this.url = url
  }

  setRequestHeader(name: string, value: string): void {
    this.headers[name] = value
  }

  send(body: string): void {
    if (throwOnSend) {
      throw new Error('send refused')
    }
    this.body = JSON.parse(body)
  }

  abort(): void {
    this.aborted = true
  }

  /** The server answers `status`. */
  answer(status: number): void {
    this.status = status
    this.onload?.()
  }
}

let listeners: Record<string, (event?: unknown) => void>
let sent: Array<unknown>
/** The message keys the glue and the core used. */
let messageKeys: MessageKeyRecorder
let requests: Array<FakeXmlHttpRequest>
let storage: Map<string, string>
let sendSucceeds: boolean
let throwOnSend: boolean
let watchToken: () => unknown
let logError: MockInstance<typeof console.error>

beforeEach(async () => {
  listeners = {}
  sent = []
  messageKeys = makeMessageKeyRecorder(manifest.pebble.messageKeys)
  requests = []
  storage = new Map()
  sendSucceeds = true
  watchToken = () => 'a1b2c3'
  vi.useFakeTimers()
  vi.stubGlobal('Pebble', {
    addEventListener: (type: string, listener: (event?: unknown) => void) => {
      listeners[type] = listener
    },
    openURL: () => {},
    sendAppMessage: (message: object, onSuccess: () => void, onFailure: (e: unknown) => void) => {
      messageKeys.recordWrites(message)
      if (sendSucceeds) {
        sent.push(message)
        onSuccess()
      } else {
        onFailure({ error: 'not running' })
      }
    },
    getActiveWatchInfo: () => ({
      platform: 'emery',
      model: 'pebble_time_2_black',
      firmware: { major: 4, minor: 9, patch: 1, suffix: '' },
    }),
    getWatchToken: () => watchToken(),
  })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value)
    },
  })
  vi.stubGlobal('XMLHttpRequest', FakeXmlHttpRequest)
  logError = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.resetModules()
  await import(/* @vite-ignore */ INDEX_URL)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  expect(messageKeys.unlistedKeys()).toEqual([])
})

const receive = (payload: unknown): void => {
  listeners['appmessage']?.({ payload: messageKeys.recordReads(payload) })
}

const storeSettings = (): void => {
  storage.set('settings', PhoneSettings.toStored(SETTINGS, RECEIVED_AT_MS))
}

/** A sync of one walk from a watch holding `connectionId`. */
const sendWalkSync = (syncId: number, connectionId: string = CONNECTION_ID): void => {
  receive({ SyncStart: syncId, ConnectionId: connectionId })
  receive({ ActivityType: 4, ActivityStart: 1_790_000_000, ActivityEnd: 1_790_001_800 })
  receive({ ActivityCount: 1, MinuteHourCount: 0 })
}

const settingsMessage = PhoneSettings.toWatchMessage(SETTINGS, RECEIVED_AT_MS)

describe('the settings', () => {
  it('should be sent again, with the time they arrived, when the watchapp starts', () => {
    // Arrange
    storeSettings()

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([settingsMessage])
  })

  it('should send nothing when the watchapp starts before any were saved', () => {
    listeners['ready']?.()
    expect(sent).toEqual([])
  })

  // The settings page can save while the watchapp isn't running.
  it('should reach the watch at its next start after a send that failed', () => {
    // Arrange
    sendSucceeds = false
    listeners['webviewclosed']?.({
      response: encodeURIComponent(JSON.stringify(SETTINGS)),
    })
    sendSucceeds = true

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ ConnectionId: CONNECTION_ID })
  })
})

describe('a sync', () => {
  it('should PUT the sync and answer success once the server stores it', () => {
    // Arrange
    storeSettings()

    // Act
    sendWalkSync(7)
    const [request] = requests
    request?.answer(200)
    request?.onerror?.()

    // Assert
    expect(request).toMatchObject({ method: 'POST', url: SETTINGS.fhirBaseUrl })
    expect(request?.body).toMatchObject({
      type: 'transaction',
      entry: [{ request: { method: 'PUT' } }],
    })
    expect(sent).toEqual([{ SyncSucceeded: 1, SyncId: 7 }])
  })

  // A 401 is what an expired access token gets.
  it.each<[string, (request: FakeXmlHttpRequest) => void, string]>([
    ['refuses the token with a 401', (request) => request.answer(401), '401'],
    ['fails with a 500', (request) => request.answer(500), '500'],
    ['cannot be reached', (request) => request.onerror?.(), SETTINGS.fhirBaseUrl],
  ])(
    'should answer failure once and log why when the server %s, and write the next sync',
    (_, fail, logged) => {
      // Arrange
      storeSettings()
      sendWalkSync(7)
      const [failedRequest] = requests
      if (failedRequest === undefined) {
        throw new Error('The sync made no request')
      }

      // Act
      fail(failedRequest)
      vi.advanceTimersByTime(120_000)
      const answersToFailed = [...sent]
      sendWalkSync(8)
      requests[1]?.answer(200)

      // Assert
      expect(answersToFailed).toEqual([{ SyncSucceeded: 0, SyncId: 7 }])
      expect(logError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(logged))
      expect(requests[1]?.body).toEqual(failedRequest.body)
      expect(sent.slice(answersToFailed.length)).toEqual([{ SyncSucceeded: 1, SyncId: 8 }])
    }
  )

  it('should write an hour of minute history', () => {
    // Arrange
    storeSettings()

    // Act: an hour of 6-byte minutes of 2 steps each, their invalid flag clear,
    // sent for the steps alone (type bit 2).
    receive({ SyncStart: 7, ConnectionId: CONNECTION_ID })
    receive({
      MinuteHourStart: 1_789_999_200,
      MinuteTypes: 1 << 2,
      MinuteData: Array.from({ length: 360 }, () => 2),
    })
    receive({ ActivityCount: 0, MinuteHourCount: 1 })
    requests[0]?.answer(200)

    // Assert
    expect(requests[0]?.body).toMatchObject({ entry: [{ request: { method: 'PUT' } }] })
    expect(sent).toEqual([{ SyncSucceeded: 1, SyncId: 7 }])
  })

  // A message of no kind is asked for every kind's key.
  it('should answer nothing to a message of no kind it knows', () => {
    receive({})
    expect(requests).toEqual([])
    expect(sent).toEqual([])
  })

  it('should answer failure once and abort when the server takes 60 s', () => {
    // Arrange
    storeSettings()
    sendWalkSync(7)

    // Act
    vi.advanceTimersByTime(59_999)
    const answeredEarly = sent.length
    vi.advanceTimersByTime(1)
    requests[0]?.answer(200)

    // Assert
    expect(answeredEarly).toBe(0)
    expect(requests[0]?.aborted).toBe(true)
    expect(sent).toEqual([{ SyncSucceeded: 0, SyncId: 7 }])
  })

  it('should answer failure once, and leave no timer, when the request cannot be sent', () => {
    storeSettings()
    throwOnSend = true
    sendWalkSync(7)
    vi.advanceTimersByTime(120_000)
    expect(sent).toEqual([{ SyncSucceeded: 0, SyncId: 7 }])
  })

  it('should fail without a request when the watch token is unavailable', () => {
    storeSettings()
    watchToken = () => {
      throw new Error('getWatchToken is not a function')
    }
    sendWalkSync(7)
    expect(requests).toEqual([])
    expect(sent).toEqual([{ SyncSucceeded: 0, SyncId: 7 }])
  })

  // Settings saved while the watchapp was closed, or during the sync: the
  // watch's last-sync times belong to another patient.
  it('should fail a sync from a watch holding another connection, and resend the settings', () => {
    storeSettings()
    sendWalkSync(7, 'wf-another-connection')
    expect(requests).toEqual([])
    expect(sent).toEqual([{ SyncSucceeded: 0, SyncId: 7 }, settingsMessage])
  })

  it('should fail a sync when no settings are stored', () => {
    sendWalkSync(7)
    expect(sent).toEqual([{ SyncSucceeded: 0, SyncId: 7 }])
  })

  it('should answer nothing to messages outside a sync', () => {
    storeSettings()
    receive({ ActivityType: 4, ActivityStart: 0, ActivityEnd: 60 })
    receive({ ActivityCount: 1, MinuteHourCount: 0 })
    expect(requests).toEqual([])
    expect(sent).toEqual([])
  })

  it('should answer success without a request for a sync with nothing to write', () => {
    storeSettings()
    receive({ SyncStart: 8, ConnectionId: CONNECTION_ID })
    receive({ ActivityCount: 0, MinuteHourCount: 0 })
    expect(requests).toEqual([])
    expect(sent).toEqual([{ SyncSucceeded: 1, SyncId: 8 }])
  })
})
