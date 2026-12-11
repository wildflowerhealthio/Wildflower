/**
 * A representative literal map: each literal reference that names one record
 * of an import, mapped to the one literal reference that record is compared
 * by. Two literals naming one record have the same representative.
 *
 * @packageDocumentation
 */
import { literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { onlyElement, TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, flow, Function, Option } from 'effect'

import * as RecordWithCandidates from '../candidates/record-with-candidates.ts'
import * as IncomingRecord from '../records/incoming-record.ts'

/**
 * For each literal reference that names one record of the import, that
 * record's representative literal: its provisional literal
 * (`IncomingRecord.provisionalLiteralOf`).
 *
 * @remarks
 * A record is named by each of its provisional literals
 * (`IncomingRecord.Type`'s `provisionalLiterals`, how a format's hooks name
 * it in each file set that brought it; a record keyed by its source URL has
 * one per file set)
 * and by the literal of each of its server copies
 * (`RecordWithCandidates.candidateServerResources`). A literal several records claim names none
 * of them, so the map holds nothing under it.
 */
type Type = TextKeyedMap.Type<string, string>

/** Every literal reference that names `recordWithCandidates`' record: its provisional literals, then its server copies' literals. */
const literalsNaming = (recordWithCandidates: RecordWithCandidates.Type): readonly string[] => [
  ...recordWithCandidates.record.provisionalLiterals,
  ...RecordWithCandidates.candidateServerResources(recordWithCandidates).map(literalReferenceOf),
]

/** The representative literal map of `recordsWithCandidates`, each record named by its copies and its server copies. */
const of = (recordsWithCandidates: readonly RecordWithCandidates.Type[]): Type =>
  TextKeyedMap.filterMap(
    TextKeyedMap.fromGroupedEntries({
      textOf: Function.identity<string>,
      entries: recordsWithCandidates.flatMap((recordWithCandidates) => {
        const representativeLiteral = IncomingRecord.provisionalLiteralOf(
          recordWithCandidates.record
        )
        return literalsNaming(recordWithCandidates).map(
          (literal) => [literal, representativeLiteral] as const
        )
      }),
    }),
    flow(Arr.dedupe, onlyElement)
  )

/**
 * The literal `literal` is compared by: the representative literal of the
 * record it names, and `literal` itself when it names no one record of the
 * import.
 */
const representativeLiteralOf = (representativeLiteralMap: Type, literal: string): string =>
  Option.getOrElse(TextKeyedMap.get(representativeLiteralMap, literal), () => literal)

export { of, representativeLiteralOf }
export type { Type }
