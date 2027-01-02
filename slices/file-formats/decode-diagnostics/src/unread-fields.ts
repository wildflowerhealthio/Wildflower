/**
 * The schema layer's one generic decode diagnostic question: which fields of a JSON body
 * does the schema that decodes it not read?
 *
 * @remarks
 * A field a wire schema does not name is dropped on decode and nothing says
 * so. An unread field may be the real start date or the days of supply the
 * decode works out some other way.
 *
 * Effect answers it: decoded with `onExcessProperty: 'error'`, a body fails
 * with an `Unexpected` issue at the path of every field its schema does not
 * name. This file turns those issues into counts.
 *
 * The answer names each unread field by its path, with array positions left
 * out (`dispenses[].din`), and counts the objects holding it. It names
 * nothing under an unread field, and no key of an object the schema reads as
 * a map from keys to values, since such keys are values: a path passes
 * through one as `{}`. Each path is bounded as any name copied from a file
 * is (`CopiedName.fieldPathWordOf`).
 *
 * @packageDocumentation
 */
import { Array as Arr, Either, Match, Option, ParseResult, type Schema, SchemaAST } from 'effect'

import * as CopiedName from './copied-name.ts'
import * as DecodeDiagnosticQuestion from './decode-diagnostic-question.ts'

/** The steps from a body to one of its fields, as `CopiedName.fieldPathWordOf` takes them. */
type Steps = readonly string[]

/**
 * Whether `issue` is of unread fields and nothing else, so the schema it is
 * from decodes the value once those are let go. A union's is, when one
 * member's is.
 */
const isIssueCausedByUnexpectedKeys = (issue: ParseResult.ParseIssue): boolean =>
  Match.value(issue).pipe(
    Match.tag('Unexpected', () => true),
    Match.tag('Pointer', 'Refinement', 'Transformation', ({ issue: inner }) =>
      isIssueCausedByUnexpectedKeys(inner)
    ),
    Match.tag('Composite', ({ ast, issues }) =>
      SchemaAST.isUnion(ast)
        ? Arr.ensure(issues).some(isIssueCausedByUnexpectedKeys)
        : Arr.ensure(issues).every(isIssueCausedByUnexpectedKeys)
    ),
    Match.orElse(() => false)
  )

/** The step into the value `holder` reads under `key`: an array's element, a map's value or a struct's field. */
const stepInto =
  (holder: SchemaAST.AST) =>
  (key: PropertyKey): string => {
    if (typeof key === 'number') return CopiedName.ARRAY_STEP
    const isFieldOfStruct =
      SchemaAST.isTypeLiteral(holder) && holder.propertySignatures.some(({ name }) => name === key)
    return isFieldOfStruct ? String(key) : CopiedName.MAP_STEP
  }

/**
 * The step to a key `holder` does not read: the key itself, unless `holder`
 * reads a map, whose keys are values. A map refuses a key its key schema does
 * not accept.
 */
const stepToUnread =
  (holder: SchemaAST.AST) =>
  (key: PropertyKey): string =>
    SchemaAST.isTypeLiteral(holder) && Arr.isNonEmptyReadonlyArray(holder.indexSignatures)
      ? CopiedName.MAP_STEP
      : String(key)

/**
 * The steps to each unread field `issue` reports, once per object holding it.
 *
 * @param holder - The schema whose value `issue` is in, which says whether a
 *   key on the way is a field's name or a map's key
 * @param steps - The steps to that value
 */
const unreadFieldStepsOf = (
  issue: ParseResult.ParseIssue,
  holder: SchemaAST.AST,
  steps: Steps
): readonly Steps[] =>
  Match.value(issue).pipe(
    Match.tag('Pointer', ({ path, issue: inner }) => {
      const keys = Arr.ensure(path)
      return inner._tag === 'Unexpected'
        ? [[...steps, ...keys.map(stepToUnread(holder))]]
        : unreadFieldStepsOf(inner, holder, [...steps, ...keys.map(stepInto(holder))])
    }),
    Match.tag('Composite', ({ ast, issues }) =>
      SchemaAST.isUnion(ast)
        ? Option.match(Arr.findFirst(Arr.ensure(issues), isIssueCausedByUnexpectedKeys), {
            onNone: () => [],
            onSome: (ofMemberRead) => unreadFieldStepsOf(ofMemberRead, ast, steps),
          })
        : Arr.ensure(issues).flatMap((inner) => unreadFieldStepsOf(inner, ast, steps))
    ),
    Match.tag('Refinement', 'Transformation', ({ issue: inner }) =>
      unreadFieldStepsOf(inner, holder, steps)
    ),
    Match.orElse(() => [])
  )

/** The word a body is counted under when its schema reads every field of it. */
const EVERY_FIELD_READ = 'every field read'

/**
 * The fields of `json` that `schema` does not read, each counted under its
 * path (`CopiedName.fieldPathWordOf`) once per object holding it, or the
 * body once under `every field read` when there are none.
 *
 * @param schema - The schema that decodes `json`, without waiting on anything
 * @param json - A parsed JSON body
 * @param stepsToJson - The steps each path starts with, where `json` sits
 *   in something larger (`['Patient']` for `Patient.name[].x`); none by
 *   default
 * @returns No counts when `schema` rejects `json` for something other than
 *   unread fields and reports none, so nothing can be said of its fields
 *
 * @remarks
 * A union's value is taken as read by a member that names all its fields,
 * else by the first member that fails on unread fields alone. So a field that
 * the decode drops because an earlier member matched is missed when a later
 * member names it. A filter or a transformation of a member with unread
 * fields does not run, so it cannot rule that member out.
 *
 * Nothing is said of what a schema that catches its own failure caught, nor
 * of `Schema.Struct({})`, which accepts anything.
 */
const unreadFieldsOf = <A, I>(
  schema: Schema.Schema<A, I>,
  json: unknown,
  stepsToJson: Steps = []
): DecodeDiagnosticQuestion.Answer =>
  DecodeDiagnosticQuestion.countByWord(
    Either.match(
      ParseResult.decodeUnknownEither(schema, { errors: 'all', onExcessProperty: 'error' })(json),
      {
        onLeft: (issue) =>
          unreadFieldStepsOf(issue, schema.ast, stepsToJson).map(CopiedName.fieldPathWordOf),
        onRight: () => [EVERY_FIELD_READ],
      }
    ),
    (word) => word
  )

export { unreadFieldsOf }
