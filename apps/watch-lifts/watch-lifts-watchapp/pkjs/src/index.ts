// PebbleKit JS: opens the settings page pre-filled with the settings kept
// here, and sends the watch the session they make. Implements
// developer.repebble.com's "App Configuration (Static)". What the page's
// response means, the session and the message the watch receives are
// watch-lifts-core-js's; this is the glue to Pebble's events, AppMessage and
// localStorage.

import { PhoneSettings, Session } from '@wildflowerhealthio/watch-lifts-core-js/pkjs'

const CONFIGURATION_URL = 'https://watch-lifts.wildflowerhealth.io/'

/** Where what the page last saved is kept on the phone (`PhoneSettings.toStored`). */
const STORAGE_KEY = 'settings'

/** Logs `message` where `pebble logs` shows it; PebbleKit JS logs only through console. */
const logError = (message: string): void => {
  // oxlint-disable-next-line no-console
  console.error(message)
}

/**
 * What the phone keeps. A record this build can't decode is logged and
 * overwritten with `PhoneSettings.NOTHING_SAVED`, so it is in the way once and
 * not at every start.
 */
const readKept = (): PhoneSettings.Kept => {
  const stored = localStorage.getItem(STORAGE_KEY)
  if (stored === null) {
    return PhoneSettings.NOTHING_SAVED
  }
  const kept = PhoneSettings.decodeStored(stored)
  if (kept !== null) {
    return kept
  }
  logError(`The stored settings don't decode; starting from the defaults: ${stored}`)
  localStorage.setItem(STORAGE_KEY, PhoneSettings.toStored(PhoneSettings.NOTHING_SAVED))
  return PhoneSettings.NOTHING_SAVED
}

/**
 * Sends the watch the session `settings` make under `sessionId`. A send that
 * fails (the watchapp wasn't running) is only logged: `ready`, when the
 * watchapp next starts, sends the same session again.
 */
const sendSession = (settings: PhoneSettings.Settings, sessionId: string): void => {
  const session = PhoneSettings.toSession(settings, sessionId)
  if ('kind' in session) {
    logError(`The settings don't make a session: ${JSON.stringify(session)}`)
    return
  }
  Pebble.sendAppMessage(
    Session.toWatchMessage(session),
    () => {},
    (error) => {
      logError(`Sending the session to the watch failed: ${JSON.stringify(error)}`)
    }
  )
}

// The watch keeps the session it last received and changes nothing when the
// same one arrives, so this only matters when a save's send failed. Before
// the page has saved, there is no session to send.
Pebble.addEventListener('ready', () => {
  const kept = readKept()
  if (kept.sessionId !== null) {
    sendSession(kept, kept.sessionId)
  }
})

Pebble.addEventListener('showConfiguration', () => {
  Pebble.openURL(PhoneSettings.configurationUrl(CONFIGURATION_URL, readKept()))
})

Pebble.addEventListener('webviewclosed', (event) => {
  // An empty response means the page closed without saving.
  if (!event.response) {
    return
  }
  const saved = PhoneSettings.decodeResponse(event.response)
  localStorage.setItem(STORAGE_KEY, PhoneSettings.toStored(saved))
  sendSession(saved, saved.sessionId)
})
