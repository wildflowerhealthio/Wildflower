import { Session } from '@wildflowerhealthio/watch-lifts-core-js'

/** A new session's id, from the browser's random numbers. */
const mintSessionId = (): string =>
  Session.idOfBytes(crypto.getRandomValues(new Uint8Array(Session.ID_BYTES)))

export { mintSessionId }
