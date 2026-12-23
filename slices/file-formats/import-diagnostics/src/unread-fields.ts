/**
 * The schema layer's one generic diagnostic question: which fields of a JSON body
 * does the schema that decodes it not read?
 *
 * @remarks
 * Every wire schema here is a plain struct, so a field it does not name is
 * dropped on decode and nothing says so. An unread field may be the real
 * start date or the days of supply the decode works out some other way.
 *
 * The answer names each unread field by its path, with array positions left
 * out (`dispenses[].din`), and counts the objects holding it. It does not
 * descend into an unread field, so it names nothing under a field the
 * schema knows nothing of, and it names no key of an object the schema
 * reads as a map from keys to values, since such keys are values: a path
 * passes through one as `{}`. Each path is bounded as any name copied from
 * a file is (`CopiedName.fieldPathWordOf`).
 *
 * A declaration that wraps exactly one schema (an optional-or-null wrapper)
 * is read through to that schema; any other declaration reads its value
 * whole.
 *
 * One function serves every JSON source: the check for a response kind is
 * this, given that kind's schema.
 *
 * @packageDocumentation
 */
import { Array as Arr, Match, type Schema, SchemaAST } from 'effect'

import * as CopiedName from './copied-name.ts'
import * as DiagnosticQuestion from './diagnostic-question.ts'

/** Whether `json` is a parsed JSON object: not `null` and not an array. */
const isJsonObject = (json: unknown): json is Readonly<Record<string, unknown>> =>
  typeof json === 'object' && json !== null && !Array.isArray(json)

/**
 * The shapes `ast` may take on its encoded side, through every union,
 * suspension, refinement and transformation (its `from`), and every
 * declaration that wraps exactly one schema (its one type parameter, as a
 * wrapper that reads `null` or absence as nothing declares it). A suspension
 * met again within one expansion, a union that holds itself, adds nothing.
 */
const shapesOf = (
  ast: SchemaAST.AST,
  suspensionsMet: ReadonlySet<SchemaAST.AST> = new Set()
): readonly SchemaAST.AST[] =>
  Match.value(ast).pipe(
    Match.tag('Union', ({ types }) => types.flatMap((type) => shapesOf(type, suspensionsMet))),
    Match.tag('Suspend', (suspension) =>
      suspensionsMet.has(suspension)
        ? []
        : shapesOf(suspension.f(), new Set([...suspensionsMet, suspension]))
    ),
    Match.tag('Refinement', 'Transformation', ({ from }) => shapesOf(from, suspensionsMet)),
    Match.tag('Declaration', (declaration) =>
      Arr.match(declaration.typeParameters, {
        onEmpty: () => [declaration],
        onNonEmpty: ([wrapped, ...others]) =>
          others.length === 0 ? shapesOf(wrapped, suspensionsMet) : [declaration],
      })
    ),
    Match.orElse((shape) => [shape])
  )

/**
 * Whether a shape reads any value whole, so nothing under it is unread: a
 * declared type that wraps no one schema, `unknown`, `any` or `object`.
 */
const readsWhole = (shape: SchemaAST.AST): boolean =>
  SchemaAST.isDeclaration(shape) ||
  SchemaAST.isUnknownKeyword(shape) ||
  SchemaAST.isAnyKeyword(shape) ||
  SchemaAST.isObjectKeyword(shape)

/** The schemas of the field `key`, from every struct among `typeLiterals` that names it. */
const fieldSchemasOf = (
  typeLiterals: readonly SchemaAST.TypeLiteral[],
  key: string
): readonly SchemaAST.AST[] =>
  typeLiterals.flatMap(({ propertySignatures }) =>
    propertySignatures.filter(({ name }) => name === key).map(({ type }) => type)
  )

/** The schemas of a map's values, from every shape among `typeLiterals` that reads an object as a map from string keys. */
const mapValueSchemasOf = (
  typeLiterals: readonly SchemaAST.TypeLiteral[]
): readonly SchemaAST.AST[] =>
  typeLiterals.flatMap(({ indexSignatures }) =>
    indexSignatures
      .filter(({ parameter }) => !SchemaAST.isSymbolKeyword(parameter))
      .map(({ type }) => type)
  )

/** The schemas of an array's elements, from every tuple or array shape among `tuples`. */
const elementSchemasOf = (tuples: readonly SchemaAST.TupleType[]): readonly SchemaAST.AST[] =>
  tuples.flatMap(({ elements, rest }) => [
    ...elements.map(({ type }) => type),
    ...rest.map(({ type }) => type),
  ])

/**
 * The path of every field of `json`, reached by `steps`, that none of
 * `schemas` reads, once per object holding it.
 */
const unreadPathsOf = (
  schemas: readonly SchemaAST.AST[],
  json: unknown,
  steps: readonly string[]
): readonly Arr.NonEmptyReadonlyArray<string>[] => {
  const shapes = schemas.flatMap((schema) => shapesOf(schema))
  if (shapes.some(readsWhole)) return []
  if (Array.isArray(json)) {
    const elementSchemas = elementSchemasOf(shapes.filter(SchemaAST.isTupleType))
    return json.flatMap((element: unknown) =>
      unreadPathsOf(elementSchemas, element, [...steps, CopiedName.ARRAY_STEP])
    )
  }
  const typeLiterals = shapes.filter(SchemaAST.isTypeLiteral)
  if (!isJsonObject(json) || !Arr.isNonEmptyReadonlyArray(typeLiterals)) return []
  const mapValueSchemas = mapValueSchemasOf(typeLiterals)
  return Object.entries(json).flatMap(([key, value]) => {
    const schemasOfField = fieldSchemasOf(typeLiterals, key)
    if (Arr.isNonEmptyReadonlyArray(schemasOfField))
      return unreadPathsOf(schemasOfField, value, [...steps, key])
    if (Arr.isNonEmptyReadonlyArray(mapValueSchemas))
      return unreadPathsOf(mapValueSchemas, value, [...steps, CopiedName.MAP_STEP])
    return [Arr.append(steps, key)]
  })
}

/**
 * The fields of `json` that `schema` does not read, each counted under its
 * path (`CopiedName.fieldPathWordOf`) once per object holding it.
 *
 * @param schema - The schema that decodes `json`; its encoded side is read,
 *   each transformation's `from`
 * @param json - A parsed JSON body
 * @param stepsToJson - The steps each path starts with, where `json` sits
 *   in something larger (`['Patient']` for `Patient.name[].x`); none by
 *   default
 * @returns No counts when `schema` reads every field, or describes no
 *   object `json` holds
 *
 * @remarks
 * A key any member of a union names is read, and its value is read by
 * every member that names it. A map's keys are never named. An optional or
 * nullable field is read whether or not it is present; a field `json`
 * leaves out is not this question's concern.
 */
const unreadFieldsOf = <A, I, R>(
  schema: Schema.Schema<A, I, R>,
  json: unknown,
  stepsToJson: readonly string[] = []
): DiagnosticQuestion.Answer =>
  DiagnosticQuestion.countByWord(
    unreadPathsOf([schema.ast], json, stepsToJson),
    CopiedName.fieldPathWordOf
  )

export { unreadFieldsOf }
