// PebbleKit JS: opens the settings page pre-filled with the settings kept
// here and handed the finished workouts waiting here, keeps every session the
// page saves or sends and sends the last to the watch, and keeps the finished
// workouts the watch sends back until the page has written them. Implements
// developer.repebble.com's "App Configuration (Static)". What the page's
// response means, the session, the messages and what is kept are
// watch-lifts-core-js's; this is the glue to Pebble's events, AppMessage and
// localStorage.

import {
  FinishedWorkout,
  PhoneSettings,
  Session,
} from '@wildflowerhealthio/watch-lifts-core-js/pkjs'

const CONFIGURATION_URL = 'https://watch-lifts.wildflowerhealth.io/'

/** Where everything the phone keeps is kept: the settings, the sessions sent and the finished workouts (`PhoneSettings.toStored`). */
const STORAGE_KEY = 'settings'

/** Where a stored record is put aside, whole, before it is rewritten without the parts of it that don't decode. */
const UNDECODABLE_STORAGE_KEY = 'settings-undecodable'

/** Logs `message` where `pebble logs` shows it; PebbleKit JS logs only through console. */
const logError = (message: string): void => {
  // oxlint-disable-next-line no-console
  console.error(message)
}

/**
 * What the phone keeps. When part of the stored record doesn't decode, the
 * rest is kept and the record rewritten without that part, so it is in the
 * way once and not at every start; the text as it was stored is first put
 * aside under {@link UNDECODABLE_STORAGE_KEY} and logged, since it may hold
 * the only copy of a finished workout.
 */
const readKept = (): PhoneSettings.Kept => {
  const stored = localStorage.getItem(STORAGE_KEY)
  if (stored === null) {
    return PhoneSettings.NOTHING_SAVED
  }
  const { kept, undecodable } = PhoneSettings.decodeStored(stored)
  if (undecodable.length > 0) {
    logError(`Stored ${undecodable.join(', ')} not decodable; kept aside: ${stored}`)
    localStorage.setItem(UNDECODABLE_STORAGE_KEY, stored)
    localStorage.setItem(STORAGE_KEY, PhoneSettings.toStored(kept))
  }
  return kept
}

/**
 * Sends the watch `session`. A send that fails (the watchapp wasn't running)
 * is only logged: `ready`, when the watchapp next starts, sends the same
 * session again.
 */
const sendSession = (session: Session.Type): void => {
  Pebble.sendAppMessage(
    Session.toWatchMessage(session),
    () => {},
    (error) => {
      logError(`Sending the session to the watch failed: ${JSON.stringify(error)}`)
    }
  )
}

/** Tells the watch the phone keeps a finished workout, so it stops sending it. A send that fails is only logged: the watch sends the workout again. */
const answerFinishedWorkout = (finishedWorkoutId: FinishedWorkout.Id): void => {
  Pebble.sendAppMessage(
    FinishedWorkout.toReceivedMessage(finishedWorkoutId),
    () => {},
    (error) => {
      logError(`Answering a finished workout failed: ${JSON.stringify(error)}`)
    }
  )
}

/** Sends the watch the last session the page saved or sent, unless a finished workout of it has come back. */
const sendSessionNotFinished = (kept: PhoneSettings.Kept): void => {
  const session = FinishedWorkout.sessionToSend(kept)
  if (session !== null) {
    sendSession(session)
  }
}

// The watch keeps the session it last received and changes nothing when the
// same one arrives, so this only matters when a send failed. Before the page
// has saved or sent one there is no session to send, and once the phone
// holds a finished workout of the last one, the watch has finished it.
Pebble.addEventListener('ready', () => {
  sendSessionNotFinished(readKept())
})

Pebble.addEventListener('showConfiguration', () => {
  const kept = readKept()
  Pebble.openURL(PhoneSettings.configurationUrl(CONFIGURATION_URL, kept, kept.waiting))
})

Pebble.addEventListener('webviewclosed', (event) => {
  // An empty response means the page closed without saving.
  if (!event.response) {
    return
  }
  const kept = PhoneSettings.afterResponse(readKept(), event.response)
  localStorage.setItem(STORAGE_KEY, PhoneSettings.toStored(kept))
  sendSessionNotFinished(kept)
})

/** The message key the watch sends a finished workout under, as the manifest's `messageKeys` names it. */
const FINISHED_WORKOUT_KEY = 'FinishedWorkout'

/**
 * The finished workout a message from the watch carries, or `null`.
 * PebbleKit JS hands the dictionary over keyed by the manifest's message key
 * names, so the workout is read from under {@link FINISHED_WORKOUT_KEY}.
 *
 * Emulator accommodation: the SDK emulator's phone side puts a byte array
 * under the key's number and leaves the name there holding nothing that
 * decodes. Only when the name gives no workout is every other value tried;
 * the watch sends one key, and nothing but a finished workout decodes as one.
 */
const finishedWorkoutOfPayload = (payload: unknown): FinishedWorkout.Type | null => {
  if (typeof payload !== 'object' || payload === null) {
    return null
  }
  const named: unknown = Object.getOwnPropertyDescriptor(payload, FINISHED_WORKOUT_KEY)?.value
  const finishedWorkoutUnderName = FinishedWorkout.decodeWatchMessage(named)
  if (finishedWorkoutUnderName !== null) {
    return finishedWorkoutUnderName
  }
  const keys = Object.keys(payload)
  for (let index = 0; index < keys.length; index++) {
    const value: unknown = Object.getOwnPropertyDescriptor(payload, keys[index] ?? '')?.value
    const finishedWorkout = FinishedWorkout.decodeWatchMessage(value)
    if (finishedWorkout !== null) {
      return finishedWorkout
    }
  }
  return null
}

// The watch sends each finished workout until it is answered. The answer
// goes only once the workout is in localStorage, or was written before: a
// write localStorage refuses throws, and nothing is answered. A workout of a
// session the phone never sent, or not of the session it has under that id,
// is not answered either, and the watch goes on saying it waits.
Pebble.addEventListener('appmessage', (event) => {
  const finishedWorkout = finishedWorkoutOfPayload(event.payload)
  if (finishedWorkout === null) {
    logError(`Message from the watch is no finished workout: ${JSON.stringify(event.payload)}`)
    return
  }
  const kept = readKept()
  const received = FinishedWorkout.receive(kept, finishedWorkout)
  if (received.kind === 'SessionNotSent' || received.kind === 'NotOfItsSession') {
    logError(`Finished workout not kept, ${received.kind}: ${JSON.stringify(finishedWorkout)}`)
    return
  }
  if (received.kind === 'Kept') {
    localStorage.setItem(
      STORAGE_KEY,
      PhoneSettings.toStored(PhoneSettings.withWorkouts(kept, received.kept))
    )
  }
  answerFinishedWorkout(finishedWorkout)
})
