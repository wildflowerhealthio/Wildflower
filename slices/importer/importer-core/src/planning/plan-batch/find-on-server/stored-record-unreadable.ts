/**
 * A stored record the server answered with that the client cannot read:
 * one the narrowed schema it is decoded through refuses.
 *
 * @packageDocumentation
 */
import { Array as Arr, Data, Effect, Match, Option, ParseResult, pipe, Schema } from 'effect'

/**
 * A search or a read answered with a stored record the client cannot read,
 * the record named by its literal reference. Not "no match": the record
 * may be a record of an entity the import holds.
 */
class StoredRecordUnreadable extends Data.TaggedError('StoredRecordUnreadable')<{
  /** The stored record's literal reference, `<Type>/<id>`. */
  readonly storedLiteral: string
}> {}

/** Just enough of a stored record to name it: its type and its id. */
const StoredRecordName = Schema.Struct({
  resourceType: Schema.String.pipe(Schema.filter((resourceType) => resourceType !== 'Bundle')),
  id: Schema.String,
})

/** The literal reference of `value` when it is a stored record other than a Bundle, else `None`. */
const storedLiteralIfStoredRecord = (value: unknown): Option.Option<string> =>
  Schema.decodeUnknownOption(StoredRecordName)(value).pipe(
    Option.map(({ resourceType, id }) => `${resourceType}/${id}`)
  )

/** The issues directly under an issue, on the way to the values that failed. */
const issuesUnder: (issue: ParseResult.ParseIssue) => readonly ParseResult.ParseIssue[] =
  Match.type<ParseResult.ParseIssue>().pipe(
    Match.tagsExhaustive({
      Pointer: ({ issue }) => [issue],
      Refinement: ({ issue }) => [issue],
      Transformation: ({ issue }) => [issue],
      Composite: ({ issues }) => Arr.ensure(issues),
      Type: () => [],
      Missing: () => [],
      Unexpected: () => [],
      Forbidden: () => [],
    })
  )

/**
 * The literal reference of the outermost stored record on the way from
 * `issue` to the first value that failed: the record that value is part of,
 * not a resource it holds, such as a contained one.
 */
const storedLiteralUnder = (issue: ParseResult.ParseIssue): Option.Option<string> =>
  pipe(
    storedLiteralIfStoredRecord(issue.actual),
    Option.orElse(() => Arr.findFirst(issuesUnder(issue), (under) => storedLiteralUnder(under)))
  )

/**
 * `error` as {@link StoredRecordUnreadable} when the value it failed on is
 * part of a stored record, a Bundle's entry or a read's answer, naming that
 * record; else `error` as it is, a whole answer the client cannot read.
 */
const storedRecordUnreadableOf = <E extends ParseResult.ParseError>(
  error: E
): E | StoredRecordUnreadable =>
  Option.match(storedLiteralUnder(error.issue), {
    onNone: () => error,
    onSome: (storedLiteral) => new StoredRecordUnreadable({ storedLiteral }),
  })

/** `effect` with every `ParseError` it fails with read by {@link storedRecordUnreadableOf}. */
const namingStoredRecordUnreadable = <A, E, R>(
  effect: Effect.Effect<A, E, R>
): Effect.Effect<A, E | StoredRecordUnreadable, R> =>
  Effect.mapError(effect, (error) =>
    ParseResult.isParseError(error) ? storedRecordUnreadableOf(error) : error
  )

export { namingStoredRecordUnreadable, StoredRecordUnreadable }
