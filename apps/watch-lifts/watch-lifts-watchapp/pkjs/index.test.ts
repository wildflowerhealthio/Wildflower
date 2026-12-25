import { PhoneSettings, Session } from '@wildflowerhealthio/watch-lifts-core-js/pkjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

// src/index.ts is the glue between PebbleKit JS and the core: what the page's
// response means, the session it makes and the bytes the watch receives are
// PhoneSettings' and Session's, tested in the core. These run the glue itself,
// loaded fresh per test over stand-ins for the PebbleKit JS globals
// (pebble-pkjs/pebble-kit-js): the page opened pre-filled, a save stored and
// its session sent, a session made from the lifters' records kept whole and
// sent, the session sent again, and a stored record from another build.

/** src/index.ts, imported by URL so the Node-side type-check never loads its ES5 globals. */
const INDEX_URL = new URL('src/index.ts', import.meta.url).href

const STORAGE_KEY = 'settings'

const SAVED: PhoneSettings.Saved = {
  lifterNames: ['Ruth', 'Chloe'],
  weights: [
    [135, 95, 85, 65, 185],
    [115, 75, 70, 55, 155],
  ],
  sessionId: '0123456789abcdef',
}

let listeners: Record<string, (event?: unknown) => void>
let sent: Array<unknown>
let opened: Array<string>
let storage: Map<string, string>
let sendSucceeds: boolean

beforeEach(async () => {
  listeners = {}
  sent = []
  opened = []
  storage = new Map()
  sendSucceeds = true
  vi.stubGlobal('Pebble', {
    addEventListener: (type: string, listener: (event?: unknown) => void) => {
      listeners[type] = listener
    },
    openURL: (url: string) => {
      opened.push(url)
    },
    sendAppMessage: (message: unknown, onSuccess: () => void, onFailure: (e: unknown) => void) => {
      if (sendSucceeds) {
        sent.push(message)
        onSuccess()
      } else {
        onFailure({ error: 'not running' })
      }
    },
  })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value)
    },
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.resetModules()
  await import(/* @vite-ignore */ INDEX_URL)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** A session a signed-in page sends: Ruth alone, from her record. */
const SESSION_OF_RECORDS: Session.OfRecords = {
  id: 'fedcba9876543210',
  unit: 'kg',
  barWeight: 20,
  lifters: [{ name: 'Ruth', patientId: 'patient-ruth' }],
  exercises: [
    {
      exerciseId: 'squat',
      name: 'Squat',
      planned: [{ load: 42.5, sets: 5, reps: 5, exerciseRequestId: 'request-squat' }],
    },
  ],
}

/** A signed-in page sends `session`, as the phone app hands its response over. */
const sendFromRecords = (session: Session.OfRecords): void => {
  listeners['webviewclosed']?.({
    response: encodeURIComponent(PhoneSettings.toSessionResponse(session)),
  })
}

/** The page saves `saved`, as the phone app hands its response over. */
const save = (saved: PhoneSettings.Saved): void => {
  listeners['webviewclosed']?.({ response: encodeURIComponent(JSON.stringify(saved)) })
}

const pageUrl = (settings: PhoneSettings.Settings): string =>
  PhoneSettings.configurationUrl('https://watch-lifts.wildflowerhealth.io/', settings)

/** The message carrying the session `saved` makes. */
const sessionMessage = (saved: PhoneSettings.Saved): Session.WatchMessage => {
  const session = PhoneSettings.toSession(saved, saved.sessionId)
  if ('kind' in session) {
    throw new Error(`Not a session: ${session.kind}`)
  }
  return Session.toWatchMessage(session)
}

describe('the settings page', () => {
  it('should open with the default names and weights before any were saved', () => {
    listeners['showConfiguration']?.()
    expect(opened).toEqual([pageUrl(PhoneSettings.DEFAULT)])
  })

  it('should open with the names and weights last saved', () => {
    // Arrange
    save(SAVED)

    // Act
    listeners['showConfiguration']?.()

    // Assert
    expect(opened).toEqual([pageUrl(SAVED)])
  })

  // What the build before lifters had names kept on the phone.
  it('should open with weights stored alone, under the default names', () => {
    // Arrange
    storage.set(STORAGE_KEY, JSON.stringify({ weights: SAVED.weights }))

    // Act
    listeners['showConfiguration']?.()

    // Assert
    expect(opened).toEqual([
      pageUrl({ lifterNames: PhoneSettings.DEFAULT.lifterNames, weights: SAVED.weights }),
    ])
  })

  it.each([
    ['text that is not JSON', '{"weights":'],
    ['weights of another shape', JSON.stringify({ weights: [[1, 2, 3]] })],
  ])('should still open, with the defaults, over a stored record of %s', (_, stored) => {
    // Arrange
    storage.set(STORAGE_KEY, stored)

    // Act
    listeners['showConfiguration']?.()

    // Assert: opened, and the record no longer in the way.
    expect(opened).toEqual([pageUrl(PhoneSettings.DEFAULT)])
    expect(storage.get(STORAGE_KEY)).toBe(PhoneSettings.toStored(PhoneSettings.NOTHING_SAVED))
  })
})

describe('a save', () => {
  it('should send the watch the session the settings make', () => {
    save(SAVED)
    expect(sent).toEqual([sessionMessage(SAVED)])
  })

  it('should change nothing when the page closed without saving', () => {
    // Arrange
    save(SAVED)
    sent = []

    // Act
    listeners['webviewclosed']?.({ response: '' })
    listeners['webviewclosed']?.({ response: undefined })
    listeners['showConfiguration']?.()

    // Assert
    expect(sent).toEqual([])
    expect(opened).toEqual([pageUrl(SAVED)])
  })
})

describe("a session sent from the lifters' records", () => {
  it('should reach the watch as the session it is, and stay on the phone with its ids', () => {
    // Act
    sendFromRecords(SESSION_OF_RECORDS)

    // Assert: the watch's bytes are those of the session without its ids.
    const withoutIds: Session.Type = {
      id: SESSION_OF_RECORDS.id,
      unit: 'kg',
      barWeight: 20,
      lifters: [{ name: 'Ruth' }],
      exercises: [
        { exerciseId: 'squat', name: 'Squat', planned: [{ load: 42.5, sets: 5, reps: 5 }] },
      ],
    }
    expect(sent).toEqual([Session.toWatchMessage(withoutIds)])
    expect(JSON.stringify(sent)).not.toContain('patient-ruth')
    expect(PhoneSettings.decodeStored(storage.get(STORAGE_KEY) ?? '')?.sent.at(-1)).toStrictEqual(
      SESSION_OF_RECORDS
    )
  })

  it('should be the one sent when the watchapp starts, in place of the one the settings made', () => {
    // Arrange
    save(SAVED)
    sendFromRecords(SESSION_OF_RECORDS)
    sent = []

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([Session.toWatchMessage(SESSION_OF_RECORDS)])
  })

  it('should leave the names and weights the page opens with as they were', () => {
    // Arrange
    save(SAVED)

    // Act
    sendFromRecords(SESSION_OF_RECORDS)
    listeners['showConfiguration']?.()

    // Assert
    expect(opened).toEqual([pageUrl(SAVED)])
  })

  it('should give way to the session of a later save of the table', () => {
    // Arrange
    sendFromRecords(SESSION_OF_RECORDS)
    sent = []

    // Act
    save(SAVED)
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([sessionMessage(SAVED), sessionMessage(SAVED)])
  })
})

describe('the watchapp starting', () => {
  it('should send the session last saved again, byte for byte', () => {
    // Arrange
    save(SAVED)
    sent = []

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([sessionMessage(SAVED)])
  })

  it('should send nothing before the page has saved', () => {
    listeners['ready']?.()
    expect(sent).toEqual([])
  })

  it('should send nothing for weights stored alone: no session was ever made of them', () => {
    // Arrange
    storage.set(STORAGE_KEY, JSON.stringify({ weights: SAVED.weights }))

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([])
  })

  // What the build before sessions were kept whole stored.
  it('should send the session of settings stored with its id alone', () => {
    // Arrange
    storage.set(STORAGE_KEY, JSON.stringify(SAVED))

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([sessionMessage(SAVED)])
  })

  it("should send nothing, and not throw, over a stored record that doesn't decode", () => {
    // Arrange
    storage.set(STORAGE_KEY, 'not the settings')

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([])
    expect(storage.get(STORAGE_KEY)).toBe(PhoneSettings.toStored(PhoneSettings.NOTHING_SAVED))
  })

  // The settings page can save while the watchapp isn't running.
  it('should reach the watch at its next start after a send that failed', () => {
    // Arrange
    sendSucceeds = false
    save(SAVED)
    sendSucceeds = true

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([sessionMessage(SAVED)])
  })
})
