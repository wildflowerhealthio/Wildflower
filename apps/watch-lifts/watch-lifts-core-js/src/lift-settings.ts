import type { Either, ParseResult } from 'effect'
import { Schema } from 'effect'

import * as PhoneSettings from './phone-settings.ts'
import { ID_BYTES } from './session.ts'

/**
 * The settings the page edits and hands back to the watchapp: the two
 * lifters' names and each one's weight at each exercise.
 *
 * @remarks
 * A namespace module — consumers speak `LiftSettings.Schema`,
 * `LiftSettings.toJson`, `LiftSettings.fromJson`, `LiftSettings.toSavedJson`,
 * `LiftSettings.DEFAULT`.
 *
 * The JSON is the wire shape both ways: the watchapp's PebbleKit JS opens the
 * page with {@link toJson}'s in the `PhoneSettings.PARAM` query parameter
 * (`PhoneSettings.configurationUrl`), and the page hands {@link toSavedJson}'s
 * back through `pebble-configuration`'s `ReturnTarget.handoffUrl`, where
 * `PhoneSettings.decodeResponse` parses it. That decoder can't use these
 * Schemas (the phone's runtime is ES5, and Effect needs ES2015). They are
 * pinned to `PhoneSettings.Settings` and `PhoneSettings.Saved`, so a field
 * changed on one side and not the other fails to compile, and
 * `phone-settings.test.ts` round-trips one through the other.
 *
 * @packageDocumentation
 */

/** A weight in whole pounds, 0 to `PhoneSettings.MAX_WEIGHT`. */
const WeightSchema = Schema.Int.pipe(Schema.between(0, PhoneSettings.MAX_WEIGHT))

const fields = {
  lifterNames: Schema.Array(Schema.NonEmptyTrimmedString).pipe(
    Schema.itemsCount(PhoneSettings.LIFTER_COUNT)
  ),
  weights: Schema.Array(
    Schema.Array(WeightSchema).pipe(Schema.itemsCount(PhoneSettings.EXERCISES.length))
  ).pipe(Schema.itemsCount(PhoneSettings.LIFTER_COUNT)),
}

/**
 * The settings as the page edits them. Pinned to `PhoneSettings.Settings`,
 * where the fields are documented: `Schema.Schema` is invariant in its type,
 * so the two must match exactly.
 */
const LiftSettingsSchema: Schema.Schema<PhoneSettings.Settings> = Schema.Struct(fields)

/** The settings as the page saves them, pinned to `PhoneSettings.Saved` the same way. */
const SavedSchema: Schema.Schema<PhoneSettings.Saved> = Schema.Struct({
  ...fields,
  sessionId: Schema.String.pipe(Schema.pattern(new RegExp(`^[0-9a-f]{${2 * ID_BYTES}}$`))),
})

/** The lifters' names and each one's weight at each exercise. */
type Type = typeof LiftSettingsSchema.Type

/** The settings as the JSON the page's query parameter carries. */
const toJson: (settings: Type) => string = Schema.encodeSync(Schema.parseJson(LiftSettingsSchema))

/**
 * The settings as the page is opened with them: {@link LiftSettingsSchema}'s
 * JSON, or the weights alone, which an installed watchapp from before the
 * lifters had names still sends. Those decode with the default names, as
 * `PhoneSettings.decodeStored` reads a record of weights alone.
 *
 * Kept, before launch, because such a watchapp is installed: it keeps the
 * weights the page hands back, so opening on the defaults would replace real
 * weights at the next save. Delete it, and decode with
 * {@link LiftSettingsSchema} again, once no watchapp from before the lifters
 * had names is installed: after the next release's `.pbw` is on the
 * maintainer's watch.
 */
const OpenedWithSchema = Schema.Struct({
  ...fields,
  lifterNames: Schema.optionalWith(fields.lifterNames, {
    default: () => PhoneSettings.DEFAULT.lifterNames,
  }),
})

/**
 * Decodes the `PhoneSettings.PARAM` query parameter's value: the JSON
 * {@link toJson} writes, or the weights alone, which get the default names.
 * Fails when it is neither.
 */
const fromJson: (json: string) => Either.Either<Type, ParseResult.ParseError> =
  Schema.decodeUnknownEither(Schema.parseJson(OpenedWithSchema))

/** The saved settings as the JSON the watchapp parses (`PhoneSettings.decodeResponse`). */
const toSavedJson: (saved: PhoneSettings.Saved) => string = Schema.encodeSync(
  Schema.parseJson(SavedSchema)
)

/** The settings before the page has saved any: `PhoneSettings.DEFAULT`. */
const DEFAULT: Type = PhoneSettings.DEFAULT

export { DEFAULT, fromJson, SavedSchema, LiftSettingsSchema as Schema, toJson, toSavedJson }
export type { Type }
