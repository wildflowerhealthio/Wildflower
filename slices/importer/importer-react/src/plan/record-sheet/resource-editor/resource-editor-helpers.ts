/**
 * Pure helpers for the resource editor: the JSON a resource is edited as,
 * the truncating pretty-printer that seeds its textarea (with tracked
 * substitutions so the originals can be restored on keep), the classifier
 * that decides whether an edit can be kept, and the `Error` subclasses it
 * may raise. Lifted out of the dialog component so React fast-refresh stays
 * happy (it re-loads a file that only exports components) and the
 * classifier is exercised in the test without spinning up the dialog.
 *
 * @packageDocumentation
 */
import { type FhirResource, FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Either, Option, ParseResult, pipe, Schema } from 'effect'

import {
  editNotValidMessage,
  fieldCannotBeChangedMessage,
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

/** Whether `value` says nothing: null, or an empty array. */
const isEmptyValue = (value: unknown): boolean =>
  value === null || (Array.isArray(value) && value.length === 0)

/**
 * The path of each field of `json`, at any depth, that holds null or an
 * empty array ({@link isEmptyValue}). An element of an array is no field:
 * taking one out would move the elements after it.
 */
const emptyFieldPathsOf = (json: unknown, path: JsonPath = []): readonly JsonPath[] => {
  if (Array.isArray(json)) {
    return json.flatMap((element: unknown, index) => emptyFieldPathsOf(element, [...path, index]))
  }
  if (!isJsonObject(json)) return []
  return Object.entries(json).flatMap(([field, value]) =>
    isEmptyValue(value) ? [[...path, field]] : emptyFieldPathsOf(value, [...path, field])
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
  const emptyFieldPaths = emptyFieldPathsOf(encoded)
  const withoutEveryEmptyField = withoutFields(emptyFieldPaths)
  if (decodesToResource(withoutEveryEmptyField)) return withoutEveryEmptyField
  const withoutPutBack = withoutFields(
    emptyFieldPaths.filter((path) => decodesToResource(withoutField(encoded, path)))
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
// Substitution restoration
// ---------------------------------------------------------------------------

/** The outcome of parsing the edited text with its substitutions restored. */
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
 *
 * @throws `SyntaxError` when `text` is not JSON
 */
const parseRestoringSubstitutions = (
  text: string,
  substitutions: readonly Substitution[]
): RestoreResult => {
  const originalByPlaceholder = new Map(
    substitutions.map(({ placeholder, original }) => [placeholder, original])
  )
  const stringsRead = new Set<string>()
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
}

// ---------------------------------------------------------------------------
// Error types
// ---------------------------------------------------------------------------

/** Raised by {@link tryKeep} when the edit text is not valid JSON. */
class InvalidJsonError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause })
    this.name = 'InvalidJsonError'
  }
}

/**
 * Raised by {@link tryKeep} when the edit is JSON but does not decode as a
 * FHIR resource. Its message is the first issue alone, by its path: the
 * `ParseError`'s own message spells out the schema of every resource type.
 *
 * @throws When `parseError` holds no issue, which no `ParseError` does
 */
class InvalidResourceError extends Error {
  constructor(parseError: ParseResult.ParseError) {
    super(
      pipe(
        Arr.head(ParseResult.ArrayFormatter.formatErrorSync(parseError)),
        Option.map(({ path, message }) => editNotValidMessage(path.join('.'), message)),
        Option.getOrThrowWith(() => new Error('A ParseError holds no issue'))
      )
    )
    this.name = 'InvalidResourceError'
  }
}

/** Raised by {@link tryKeep} when the reviewer tried to change `id` or `resourceType`. */
class ImmutableFieldChangedError extends Error {
  readonly field: 'resourceType' | 'id'
  constructor(field: 'resourceType' | 'id', from: string | null, to: string | null) {
    super(fieldCannotBeChangedMessage(field, from, to))
    this.name = 'ImmutableFieldChangedError'
    this.field = field
  }
}

/**
 * Raised by {@link tryKeep} when the user edited one or more
 * placeholders that stood in for large truncated values. The original
 * data at those paths will be replaced by whatever the user typed.
 */
class PlaceholderEditedWarning extends Error {
  readonly editedPlaceholders: readonly Substitution[]
  constructor(editedPlaceholders: readonly Substitution[]) {
    super(shortenedValuesEditedMessage(editedPlaceholders.map(({ path }) => path.join('.'))))
    this.name = 'PlaceholderEditedWarning'
    this.editedPlaceholders = editedPlaceholders
  }
}

// ---------------------------------------------------------------------------
// Keep logic
// ---------------------------------------------------------------------------

/** Read `field` off a resource as a string, or `null` when it is not one. */
const stringFieldOf = (resource: unknown, field: 'resourceType' | 'id'): string | null => {
  if (typeof resource !== 'object' || resource === null || !(field in resource)) return null
  const value: unknown = Reflect.get(resource, field)
  return typeof value === 'string' ? value : null
}

/**
 * Try to keep one edit: parse the text, restore any truncation
 * substitutions, refuse a change to the two read-only fields, and decode
 * as {@link FhirResourceSchema}. `id` is read-only whether the original has
 * one or not: a record not yet written has none, and the import gives it
 * one.
 *
 * When `substitutions` are provided and the user has edited one or
 * more placeholders, returns `Left(PlaceholderEditedWarning)` unless
 * `force` is set — the caller can then re-invoke with `force: true`
 * after the reviewer confirms.
 *
 * @returns `Right` the decoded resource, or `Left` the error the banner
 *   should render — an {@link InvalidJsonError} for malformed JSON, a
 *   {@link PlaceholderEditedWarning} when truncated fields were edited,
 *   an {@link ImmutableFieldChangedError} for an attempt to change `id`
 *   or `resourceType`, or an {@link InvalidResourceError} for a schema
 *   failure.
 */
const tryKeep = (
  text: string,
  original: unknown,
  substitutions: readonly Substitution[] = [],
  options?: { readonly force?: boolean }
): Either.Either<FhirResource, unknown> => {
  const parsed = Either.try({
    try: () => parseRestoringSubstitutions(text, substitutions),
    catch: (error) => new InvalidJsonError(error),
  })
  if (Either.isLeft(parsed)) return Either.left(parsed.left)
  const { restored, editedPlaceholders } = parsed.right
  if (editedPlaceholders.length > 0 && options?.force !== true) {
    return Either.left(new PlaceholderEditedWarning(editedPlaceholders))
  }
  const originalType = stringFieldOf(original, 'resourceType')
  const nextType = stringFieldOf(restored, 'resourceType')
  if (originalType !== null && nextType !== originalType) {
    return Either.left(new ImmutableFieldChangedError('resourceType', originalType, nextType))
  }
  const originalId = stringFieldOf(original, 'id')
  const nextId = stringFieldOf(restored, 'id')
  if (nextId !== originalId) {
    return Either.left(new ImmutableFieldChangedError('id', originalId, nextId))
  }
  return Either.mapLeft(
    Schema.decodeUnknownEither(FhirResourceSchema)(restored),
    (parseError) => new InvalidResourceError(parseError)
  )
}

export {
  editableJsonOf,
  ImmutableFieldChangedError,
  InvalidJsonError,
  InvalidResourceError,
  isSameResource,
  parseRestoringSubstitutions,
  PlaceholderEditedWarning,
  prettyPrintResource,
  TRUNCATION_THRESHOLD,
  tryKeep,
}
export type { RestoreResult, Substitution, TruncatedPrint }
