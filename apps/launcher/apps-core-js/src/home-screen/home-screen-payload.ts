/**
 * How the home screen is written down: JSON text, kept in the home-screen
 * resource's one extension (`home-screen-resource.ts`).
 *
 * The JSON is versioned, `{ "version": 1, "entries": [...] }`, so its shape
 * can change later: a launcher reads only the versions it knows, and text of
 * any other version does not decode.
 */

import { Schema } from 'effect'

import * as HomeScreen from './home-screen.ts'

/** The version of the JSON this launcher writes, and the only one it reads. */
const HOME_SCREEN_PAYLOAD_VERSION = 1

/** The home screen's JSON text, decoded into the home screen and encoded from it. */
const HomeScreenPayload = Schema.parseJson(
  Schema.Struct({
    version: Schema.Literal(HOME_SCREEN_PAYLOAD_VERSION),
    entries: HomeScreen.Schema.fields.entries,
  })
).pipe(
  Schema.transform(Schema.typeSchema(HomeScreen.Schema), {
    strict: true,
    decode: ({ entries }) => ({ entries }),
    encode: ({ entries }) => ({ version: HOME_SCREEN_PAYLOAD_VERSION, entries }),
  })
)

export { HOME_SCREEN_PAYLOAD_VERSION, HomeScreenPayload }
