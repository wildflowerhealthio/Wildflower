/**
 * Which message keys a watchapp's PebbleKit JS uses, recorded as its tests run
 * it, and which of those its Pebble manifest doesn't list.
 *
 * @remarks
 * The SDK generates the C's `MESSAGE_KEY_*` from the manifest's
 * `pebble.messageKeys`, so the compiler catches a wrong key there. The
 * PebbleKit JS names its keys as plain strings, and a name the manifest lacks
 * is silently dropped on its way to the watch, or never there to read. A test
 * whose `Pebble` stand-in passes every message through a recorder, both ways,
 * and expects {@link MessageKeyRecorder.unlistedKeys} to be empty has no list
 * of keys to keep up: the code's own reads and writes are the list.
 *
 * @packageDocumentation
 */

/** Records the message keys used in the messages passed through it. */
interface MessageKeyRecorder {
  /**
   * `payload` as the `appmessage` listener should receive it: the same
   * dictionary, recording each key it holds or is asked for, whether or not
   * it is there. Anything but an object comes back as it is.
   */
  readonly recordReads: (payload: unknown) => unknown
  /** Records the keys of `message`, which `Pebble.sendAppMessage` was given. */
  readonly recordWrites: (message: object) => void
  /** The keys recorded so far that the manifest doesn't list, each once, in the order first used. */
  readonly unlistedKeys: () => ReadonlyArray<string>
}

/** A key as its number, which PebbleKit JS documents a payload may carry beside or instead of its name. */
const KEY_NUMBER = /^\d+$/

/**
 * A recorder that has recorded nothing yet.
 *
 * @param manifestMessageKeys - `pebble.messageKeys` of the watchapp's `package.json`
 */
const makeMessageKeyRecorder = (manifestMessageKeys: ReadonlyArray<string>): MessageKeyRecorder => {
  const usedKeys = new Set<string>()
  const record = (key: string | symbol): void => {
    // JSON.stringify asks any object it is given for `toJSON`.
    if (typeof key === 'string' && key !== 'toJSON' && !KEY_NUMBER.test(key)) {
      usedKeys.add(key)
    }
  }
  return {
    recordReads: (payload) => {
      if (typeof payload !== 'object' || payload === null) {
        return payload
      }
      Object.keys(payload).forEach(record)
      return new Proxy(payload, {
        get: (fields, key): unknown => {
          record(key)
          return Reflect.get(fields, key)
        },
        has: (fields, key) => {
          record(key)
          return Reflect.has(fields, key)
        },
        getOwnPropertyDescriptor: (fields, key) => {
          record(key)
          return Reflect.getOwnPropertyDescriptor(fields, key)
        },
      })
    },
    recordWrites: (message) => {
      Object.keys(message).forEach(record)
    },
    unlistedKeys: () => [...usedKeys].filter((key) => !manifestMessageKeys.includes(key)),
  }
}

export { makeMessageKeyRecorder }
export type { MessageKeyRecorder }
