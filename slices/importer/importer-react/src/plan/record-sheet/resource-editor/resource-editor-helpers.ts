/**
 * Pure helpers for the resource editor: the JSON a resource is edited as,
 * the truncating pretty-printer that seeds its textarea (with tracked
 * substitutions so the originals can be restored on keep), the classifier
 * that decides whether an edit can be kept, and the refusals it may give
 * ({@link EditRefusal}). Lifted out of the dialog component so React fast-refresh stays
 * happy (it re-loads a file that only exports components) and the
 * classifier is exercised in the test without spinning up the dialog.
 *
 * @packageDocumentation
 */
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResource, FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, Either, Option, ParseResult, pipe, Schema } from 'effect'

import {
  editNotJsonMessage,
  editNotValidMessage,
  fieldCannotBeChangedMessage,
  IDENTIFIERS_CHANGED_MESSAGE,
  shortenedValuePlaceholder,
  shortenedValuesEditedMessage,
} from '../../wording/plan-text.ts'

/**
 * Whether two resources hold the same content, whatever order their JSON
 * gave its fields in (`Schema.equivalence`): an edit that is the same
 * resource as the one edited is no edit.
 */
const isSameResource: (resource: FhirResource, edit: FhirResource) => boolean =
  Schema.equivalence(FhirResourceSchema)

const encodeResource = Schema.encodeSync(FhirResourceSchema)
const decodeResource = Schema.decodeUnknownOption(FhirResourceSchema)

/** Where a value sits in JSON: the key or index of each step down from the root. */
type JsonPath = readonly (string | number)[]

/** Whether `json` is a JSON object, its fields by name. */
const isJsonObject = (json: unknown): json is Readonly<Record<string, unknown>> =>
  typeof json === 'object' && json !== null && !Array.isArray(json)

/**
 * Whether `value` is null or an empty array: what decoding may put back
 * where a field is left out. Whether it does is for {@link editableJsonOf}.
 */
const isNullOrEmptyArray = (value: unknown): boolean =>
  value === null || (Array.isArray(value) && value.length === 0)

/**
 * The path of each field of `json`, at any depth, that holds null or an
 * empty array ({@link isNullOrEmptyArray}). An element of an array is no field:
 * taking one out would move the elements after it.
 */
const nullOrEmptyArrayPathsOf = (json: unknown, path: JsonPath = []): readonly JsonPath[] => {
  if (Array.isArray(json)) {
    return json.flatMap((element: unknown, index) =>
      nullOrEmptyArrayPathsOf(element, [...path, index])
    )
  }
  if (!isJsonObject(json)) return []
  return Object.entries(json).flatMap(([field, value]) =>
    isNullOrEmptyArray(value)
      ? [[...path, field]]
      : nullOrEmptyArrayPathsOf(value, [...path, field])
  )
}

/** `json` without the field at `path`, every other value as it is. */
const withoutField = (json: unknown, [step, ...below]: JsonPath): unknown => {
  if (Array.isArray(json)) {
    return json.map((element: unknown, index) =>
      index === step ? withoutField(element, below) : element
    )
  }
  if (!isJsonObject(json) || step === undefined) return json
  const key = String(step)
  return below.length === 0
    ? Object.fromEntries(Object.entries(json).filter(([field]) => field !== key))
    : { ...json, [key]: withoutField(json[key], below) }
}

/**
 * `resource` as the JSON it is edited as: encoded as it is written
 * (`FhirResourceSchema`), so the editor shows what the write sends and what
 * it keeps decodes back to a resource. Each field that holds null or an
 * empty array is left out, at any depth, where decoding the JSON without it
 * gives `resource` back: its schema puts it back as a default. So the text
 * shows only what the record says, and keeping it untouched keeps nothing.
 *
 * @remarks
 * Every such field is first left out at once, which one decode checks.
 * When that does not give `resource` back, each field is tried on its own,
 * and those it puts back are left out together only when that decodes to
 * `resource` too; else the text is the JSON as encoded.
 */
const editableJsonOf = (resource: FhirResource): unknown => {
  const encoded = encodeResource(resource)
  const decodesToResource = (json: unknown): boolean =>
    Option.exists(decodeResource(json), (decoded) => isSameResource(resource, decoded))
  const withoutFields = (paths: readonly JsonPath[]): unknown =>
    Arr.reduce(paths, encoded, withoutField)
  const nullOrEmptyArrayPaths = nullOrEmptyArrayPathsOf(encoded)
  const withoutEveryNullOrEmptyArray = withoutFields(nullOrEmptyArrayPaths)
  if (decodesToResource(withoutEveryNullOrEmptyArray)) return withoutEveryNullOrEmptyArray
  const withoutPutBack = withoutFields(
    nullOrEmptyArrayPaths.filter((path) => decodesToResource(withoutField(encoded, path)))
  )
  return decodesToResource(withoutPutBack) ? withoutPutBack : encoded
}

/** How many spaces each nesting level is indented by in the editable JSON. */
const JSON_INDENT = 2

/**
 * String values at or above this byte length are replaced with a
 * `[N bytes]` placeholder in the editor's display text. The actual
 * resource data stays intact — truncation is purely presentational,
 * and the substitutions are tracked so they can be restored on keep.
 */
const TRUNCATION_THRESHOLD = 10_000

/** One substitution the truncating pretty-printer made. */
interface Substitution {
  /** The path segments from the root to the truncated value, as the text was seeded. */
  readonly path: readonly (string | number)[]
  /**
   * The placeholder string that replaced the original, e.g.
   * `"[10,000 bytes]"`. No two substitutions of one print share a
   * placeholder, so wherever an edit moves it, it names one original.
   */
  readonly placeholder: string
  /** The original string value before truncation. */
  readonly original: string
}

/** The result of {@link prettyPrintResource}: display text plus tracked substitutions. */
interface TruncatedPrint {
  readonly text: string
  readonly substitutions: readonly Substitution[]
}

/**
 * Walk `value` recursively, replacing long strings with placeholders
 * and recording each substitution. Returns a display-safe copy —
 * the original is never mutated.
 */
const truncateForDisplay = (
  value: unknown,
  threshold: number,
  path: (string | number)[],
  substitutions: Substitution[]
): unknown => {
  if (typeof value === 'string' && value.length >= threshold) {
    const sameLengthBefore = substitutions.filter(
      ({ original }) => original.length === value.length
    ).length
    const placeholder = shortenedValuePlaceholder(value.length, sameLengthBefore + 1)
    substitutions.push({ path: [...path], placeholder, original: value })
    return placeholder
  }
  if (Array.isArray(value)) {
    return value.map((item, i) => {
      path.push(i)
      const result = truncateForDisplay(item, threshold, path, substitutions)
      path.pop()
      return result
    })
  }

  if (
    typeof value === 'object' &&
    value !== null &&
    !('toJSON' in value && typeof value['toJSON'] === 'function')
  ) {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value)) {
      path.push(key)
      out[key] = truncateForDisplay(Reflect.get(value, key), threshold, path, substitutions)
      path.pop()
    }
    return out
  }
  return value
}

const prettyPrintResource = (resource: unknown): TruncatedPrint => {
  const substitutions: Substitution[] = []
  const display = truncateForDisplay(resource, TRUNCATION_THRESHOLD, [], substitutions)
  return { text: JSON.stringify(display, null, JSON_INDENT), substitutions }
}

// ---------------------------------------------------------------------------
// Refusals
// ---------------------------------------------------------------------------

/**
 * The edit's text is not JSON: the parser's error, `cause`, and the line of
 * the text it stopped at, when its message says ({@link lineOfJsonError}).
 */
class EditNotJson extends Data.TaggedError('EditNotJson')<{
  readonly cause: unknown
  readonly line: Option.Option<number>
}> {
  override get message(): string {
    return editNotJsonMessage(this.line)
  }

  /** What the parser said, in its own words. */
  get detail(): string {
    return this.cause instanceof Error ? this.cause.message : String(this.cause)
  }
}

/**
 * The line of `text` a `JSON.parse` error stopped at: the line its message
 * names ("…at line 3 column 5…"), else the line of the position it names
 * ("…at position 42"); `None` when it names neither, as at the end of the
 * text.
 */
const lineOfJsonError = (text: string, cause: unknown): Option.Option<number> => {
  const message = cause instanceof Error ? cause.message : ''
  const named = /line (?<line>\d+)/u.exec(message)?.groups?.['line']
  if (named !== undefined) return Option.some(Number(named))
  const position = /position (?<position>\d+)/u.exec(message)?.groups?.['position']
  return position === undefined
    ? Option.none()
    : Option.some(text.slice(0, Number(position)).split('\n').length)
}

/**
 * The edit changed or removed the placeholder of one or more values too
 * long to show (`edited`): what was typed there would replace each whole
 * value. The reviewer is asked before it is kept.
 */
class ShortenedValuesEdited extends Data.TaggedError('ShortenedValuesEdited')<{
  readonly edited: readonly Substitution[]
}> {
  override get message(): string {
    return shortenedValuesEditedMessage(this.edited.map(({ path }) => path.join('.')))
  }
}

/** The edit changed `field`, which an edit cannot change, `from` what it was `to` what it has. */
class ReadOnlyFieldChanged extends Data.TaggedError('ReadOnlyFieldChanged')<{
  readonly field: ReadOnlyField
  readonly from: string | null
  readonly to: string | null
}> {
  override get message(): string {
    return fieldCannotBeChangedMessage(this.field, this.from, this.to)
  }
}

/**
 * The edit changed the record's identifiers: added, removed, reordered or
 * changed one. The import keeps them to itself, since it matches records
 * by them, and a merge only ever adds to the existing record's.
 */
class IdentifiersChanged extends Data.TaggedError('IdentifiersChanged') {
  override get message(): string {
    return IDENTIFIERS_CHANGED_MESSAGE
  }
}

/**
 * The edit is JSON but does not decode as a FHIR resource: the first issue
 * decoding met, at `path`, where it expected what `expectation` says. Only
 * the first is kept: the `ParseError`'s own message spells out the schema
 * of every resource type.
 */
class EditNotValidRecord extends Data.TaggedError('EditNotValidRecord')<{
  readonly path: string
  readonly expectation: string
}> {
  override get message(): string {
    return editNotValidMessage(this.path)
  }

  /** What decoding expected there, in the decoder's own words. */
  get detail(): string {
    return this.expectation
  }
}

/** Why an edit was not kept: what the editor shows the reviewer in its place. */
type EditRefusal =
  | EditNotJson
  | ShortenedValuesEdited
  | ReadOnlyFieldChanged
  | IdentifiersChanged
  | EditNotValidRecord

// ---------------------------------------------------------------------------
// Keeping an edit
// ---------------------------------------------------------------------------

/** The outcome of parsing the edited text with its shortened values restored. */
interface RestoreResult {
  readonly restored: unknown
  readonly editedPlaceholders: readonly Substitution[]
}

/**
 * Parse `text`, the user's edited text, restoring every placeholder left
 * in it to the original it stands for. A placeholder is restored wherever
 * it now sits: an element inserted or removed before it moves it, and it
 * still names its own original. Any substitution whose placeholder is no
 * longer in the text, and whose original is not there in its place, is
 * collected in `editedPlaceholders`: what the user typed there, or nothing,
 * replaces the original.
 */
const parseRestoringShortenedValues = (
  substitutions: readonly Substitution[],
  text: string
): Either.Either<RestoreResult, EditNotJson> => {
  const originalByPlaceholder = new Map(
    substitutions.map(({ placeholder, original }) => [placeholder, original])
  )
  const stringsRead = new Set<string>()
  return Either.try({
    try: (): RestoreResult => {
      const restored: unknown = JSON.parse(text, (_key, value: unknown) => {
        if (typeof value !== 'string') return value
        stringsRead.add(value)
        return originalByPlaceholder.get(value) ?? value
      })
      return {
        restored,
        editedPlaceholders: substitutions.filter(
          ({ placeholder, original }) => !stringsRead.has(placeholder) && !stringsRead.has(original)
        ),
      }
    },
    catch: (cause) => new EditNotJson({ cause, line: lineOfJsonError(text, cause) }),
  })
}

/**
 * The restored edit, unless it changed a shortened value and the reviewer
 * has not said to keep such an edit.
 */
const refuseEditedShortenedValuesUnless =
  (keepEditedShortenedValues: boolean) =>
  ({
    restored,
    editedPlaceholders,
  }: RestoreResult): Either.Either<unknown, ShortenedValuesEdited> =>
    editedPlaceholders.length > 0 && !keepEditedShortenedValues
      ? Either.left(new ShortenedValuesEdited({ edited: editedPlaceholders }))
      : Either.right(restored)

/** A field an edit cannot change: a record's identity. */
type ReadOnlyField = 'resourceType' | 'id'

/** Read `field` off a resource as a string, or `null` when it is not one. */
const stringFieldOf = (resource: unknown, field: ReadOnlyField): string | null => {
  if (typeof resource !== 'object' || resource === null || !(field in resource)) return null
  const value: unknown = Reflect.get(resource, field)
  return typeof value === 'string' ? value : null
}

/**
 * The edit, unless its `field` differs from `original`'s. Having none
 * counts: a record not yet written has no `id`, and the import gives it one.
 */
const refuseChangeTo =
  (field: ReadOnlyField, original: unknown) =>
  (edit: unknown): Either.Either<unknown, ReadOnlyFieldChanged> => {
    const from = stringFieldOf(original, field)
    const to = stringFieldOf(edit, field)
    return to === from
      ? Either.right(edit)
      : Either.left(new ReadOnlyFieldChanged({ field, from, to }))
  }

const decodeIdentifiers = Schema.decodeUnknownOption(
  Schema.Array(IdentifierAndReference.IdentifierSchema)
)
const isSameIdentifiers = Schema.equivalence(Schema.Array(IdentifierAndReference.IdentifierSchema))

/**
 * The identifiers `json` holds, none when it has no `identifier` field;
 * `None` when they do not decode, which decoding the edit reports.
 */
const identifiersIn = (
  json: unknown
): Option.Option<readonly IdentifierAndReference.IdentifierType[]> =>
  decodeIdentifiers(isJsonObject(json) ? (json['identifier'] ?? []) : [])

/**
 * The edit, unless its identifiers differ from `original`'s. Identifiers
 * that do not decode are left to {@link decodeEdit}.
 */
const refuseIdentifierChange =
  (original: unknown) =>
  (edit: unknown): Either.Either<unknown, IdentifiersChanged> =>
    pipe(
      Option.all([identifiersIn(original), identifiersIn(edit)]),
      Option.exists(([from, to]) => !isSameIdentifiers(from, to))
    )
      ? Either.left(new IdentifiersChanged())
      : Either.right(edit)

/**
 * The edit decoded as a FHIR resource ({@link FhirResourceSchema}).
 *
 * @throws When decoding fails with no issue, which no `ParseError` does
 */
const decodeEdit = (edit: unknown): Either.Either<FhirResource, EditNotValidRecord> =>
  Either.mapLeft(Schema.decodeUnknownEither(FhirResourceSchema)(edit), (parseError) =>
    pipe(
      Arr.head(ParseResult.ArrayFormatter.formatErrorSync(parseError)),
      Option.map(
        ({ path, message }) =>
          new EditNotValidRecord({ path: path.join('.'), expectation: message })
      ),
      Option.getOrThrowWith(() => new Error('A ParseError holds no issue'))
    )
  )

/**
 * The resource `text` reads as, each shortened value from `substitutions`
 * restored: parsed and decoded as a FHIR resource, whatever else
 * {@link tryKeep} would refuse; `None` when it does not parse or decode.
 */
const resourceIfReadableOf = (
  substitutions: readonly Substitution[],
  text: string
): Option.Option<FhirResource> =>
  pipe(
    parseRestoringShortenedValues(substitutions, text),
    Either.flatMap(({ restored }) => decodeEdit(restored)),
    Either.getRight
  )

/**
 * Try to keep one edit, `text`, of `original`: parse it, restoring each
 * shortened value from `substitutions`; refuse a changed shortened value
 * unless `keepEditedShortenedValues`; refuse a change to `resourceType`,
 * `id` or the identifiers; and decode it as a FHIR resource.
 *
 * @returns `Right` the decoded resource, or `Left` the first
 *   {@link EditRefusal} met, in that order
 */
const tryKeep = ({
  original,
  substitutions,
  text,
  keepEditedShortenedValues,
}: {
  readonly original: unknown
  readonly substitutions: readonly Substitution[]
  readonly text: string
  readonly keepEditedShortenedValues: boolean
}): Either.Either<FhirResource, EditRefusal> =>
  pipe(
    parseRestoringShortenedValues(substitutions, text),
    Either.flatMap(refuseEditedShortenedValuesUnless(keepEditedShortenedValues)),
    Either.flatMap(refuseChangeTo('resourceType', original)),
    Either.flatMap(refuseChangeTo('id', original)),
    Either.flatMap(refuseIdentifierChange(original)),
    Either.flatMap(decodeEdit)
  )

export {
  EditNotJson,
  EditNotValidRecord,
  editableJsonOf,
  isSameResource,
  parseRestoringShortenedValues,
  prettyPrintResource,
  ReadOnlyFieldChanged,
  resourceIfReadableOf,
  ShortenedValuesEdited,
  TRUNCATION_THRESHOLD,
  tryKeep,
}
export type { EditRefusal, Substitution }
