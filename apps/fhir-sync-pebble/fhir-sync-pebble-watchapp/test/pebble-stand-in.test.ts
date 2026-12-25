import { readFileSync } from 'node:fs'
import { expect, it } from 'vite-plus/test'

import manifest from '../package.json' with { type: 'json' }

// The SDK generates MESSAGE_KEY_* from the manifest's messageKeys; the host
// tests take them from the enum in pebble-stand-in/pebble.h instead. Holding
// the two together means C the host tests compile names only keys the SDK
// defines.
it("should give the stand-in's message key enum the manifest's keys, in its order", () => {
  const standIn = readFileSync(new URL('pebble-stand-in/pebble.h', import.meta.url), 'utf8')
  const enumerators = standIn.match(/^ *MESSAGE_KEY_.*$/gm)
  expect(enumerators).toEqual(manifest.pebble.messageKeys.map((key) => `  MESSAGE_KEY_${key},`))
})
