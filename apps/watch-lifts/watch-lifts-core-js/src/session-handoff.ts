import { Schema } from 'effect'

import * as LiftSettings from './lift-settings.ts'
import * as LiftingSession from './lifting-session.ts'

/**
 * What the settings page hands back to the Pebble phone app when it sends a
 * session: the weights the watch already takes, and the session beside them.
 *
 * @remarks
 * A namespace module — consumers speak `SessionHandoff.toJson`,
 * `SessionHandoff.fromJson`.
 *
 * The JSON is `LiftSettings.toJson`'s with one more field, `session`. The
 * watchapp's PebbleKit JS decodes the response with
 * `PhoneSettings.decodeResponse`, which requires `weights` and reads nothing
 * else, so it takes the weights from this as it does from the weights table's
 * save and passes the session over; `session-handoff.test.ts` holds the two
 * together.
 *
 * @packageDocumentation
 */

/** The weights the watch takes, and the session beside them. */
const SessionHandoffSchema = Schema.extend(
  LiftSettings.Schema,
  Schema.Struct({ session: LiftingSession.Schema })
)

/** The weights the watch takes, and the session beside them. */
type Type = typeof SessionHandoffSchema.Type

/** The hand-off as the JSON the page appends to its return target. */
const toJson: (handoff: Type) => string = Schema.encodeSync(Schema.parseJson(SessionHandoffSchema))

/** Decodes the JSON {@link toJson} writes, or fails when it is not a hand-off. */
const fromJson = Schema.decodeUnknownEither(Schema.parseJson(SessionHandoffSchema))

export { fromJson, SessionHandoffSchema as Schema, toJson }
export type { Type }
