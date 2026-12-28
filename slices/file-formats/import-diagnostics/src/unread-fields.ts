/**
 * The schema layer's one generic diagnostic question: which fields of a JSON body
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
import * as DiagnosticQuestion from './diagnostic-question.ts'

/** The steps from a body to one of its fields, as `CopiedName.fieldPathWordOf` takes them. */
type Steps = readonly string[]

/**
 * Whether `issue` is of unread fields and nothing else, so the schema it is
 * from decodes the value once those are let go. A union's is, when one
 * member's is.
 */
const isOnlyOfUnreadFields = (issue: ParseResult.ParseIssue): boolean =>
  Match.value(issue).pipe(
    Match.tag('Unexpected', () => true),
    Match.tag('Pointer', 'Refinement', 'Transformation', ({ issue: inner }) =>
      isOnlyOfUnreadFields(inner)
    ),
    Match.tag('Composite', ({ ast, issues }) =>
      SchemaAST.isUnion(ast)
        ? Arr.ensure(issues).some(isOnlyOfUnreadFields)
        : Arr.ensure(issues).every(isOnlyOfUnreadFields)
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
        ? [[...steps, ...keys.map(String)]]
        : unreadFieldStepsOf(inner, holder, [...steps, ...keys.map(stepInto(holder))])
    }),
    Match.tag('Composite', ({ ast, issues }) =>
      SchemaAST.isUnion(ast)
        ? Option.match(Arr.findFirst(Arr.ensure(issues), isOnlyOfUnreadFields), {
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

/**
 * The fields of `json` that `schema` does not read, each counted under its
 * path (`CopiedName.fieldPathWordOf`) once per object holding it.
 *
 * @param schema - The schema that decodes `json`, without waiting on anything
 * @param json - A parsed JSON body
 * @returns No counts when `schema` reads every field
 *
 * @remarks
 * A value a union decodes is read by the first member that decodes it, so a
 * field only another member names is unread. Nothing is said of a union no
 * member decodes, nor of what a schema that catches its own failure caught.
 */
const unreadFieldsOf = <A, I>(
  schema: Schema.Schema<A, I>,
  json: unknown
): DiagnosticQuestion.Answer =>
  DiagnosticQuestion.countByWord(
    Either.match(
      ParseResult.decodeUnknownEither(schema, { errors: 'all', onExcessProperty: 'error' })(json),
      {
        onLeft: (issue) => unreadFieldStepsOf(issue, schema.ast, []),
        onRight: (): readonly Steps[] => [],
      }
    ),
    CopiedName.fieldPathWordOf
  )

export { unreadFieldsOf }
