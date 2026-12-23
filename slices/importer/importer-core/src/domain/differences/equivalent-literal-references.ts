/**
 * Equivalent literal references: the literal references that name one
 * record of an import, held as one set per record. Two literals in one set
 * name the same record, however each is spelt.
 *
 * @packageDocumentation
 */
import { literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, HashMap, HashSet, Option, pipe, Record } from 'effect'

import * as RecordWithCandidates from '../candidates/record-with-candidates.ts'
import * as IncomingRecord from '../records/incoming-record.ts'

/**
 * Under each literal reference that names one record of the import, the set
 * of every literal reference that names that record, itself among them.
 * Every literal of a set holds the same set.
 *
 * @remarks
 * A record is named by each of its provisional literals
 * (`IncomingRecord.Type`'s `provisionalLiterals`, how a format's hooks name
 * it in each file set that brought it; a record keyed by its source URL has
 * one per file set)
 * and by the literal of each of its identity matches
 * (`RecordWithCandidates.identityMatchesOf`), a stranger's among them:
 * `DifferencesMemo.differencesFromAnotherPatient` tells those apart. Records under one
 * provisional literal (`IncomingRecord.provisionalLiteralOf`) share a set. A
 * literal two sets would claim is in neither, so no two sets overlap.
 */
type Type = HashMap.HashMap<string, HashSet.HashSet<string>>

/** One literal reference that names a record, beside the provisional literal of that record. */
type Claim = readonly [literal: string, provisionalLiteral: string]

/** What a record's claims are read from: its record and what identifies its identity matches (`RecordWithCandidates.identityMatchesOf`). */
type ClaimingRecord = Pick<
  RecordWithCandidates.Parts,
  'record' | 'searchResult' | 'serverRecordUnderDerivedId'
>

/** Every claim `recordWithCandidates` makes: each of its provisional literals and each of its identity matches' literals names its record. */
const claimsOf = (recordWithCandidates: ClaimingRecord): readonly Claim[] => {
  const provisionalLiteral = IncomingRecord.provisionalLiteralOf(recordWithCandidates.record)
  return [
    ...recordWithCandidates.record.provisionalLiterals,
    ...RecordWithCandidates.identityMatchesOf(recordWithCandidates).map(literalReferenceOf),
  ].map((literal) => [literal, provisionalLiteral])
}

/** The claims among `claims` whose literal is claimed under one provisional literal alone, one per literal. */
const uncontested = (claims: readonly Claim[]): readonly Claim[] =>
  pipe(
    claims,
    Arr.groupBy(([literal]) => literal),
    Record.toEntries,
    Arr.filterMap(([literal, claimsOfLiteral]) =>
      Option.map(
        onlyElement(
          Arr.dedupe(claimsOfLiteral.map(([, provisionalLiteral]) => provisionalLiteral))
        ),
        (provisionalLiteral): Claim => [literal, provisionalLiteral]
      )
    )
  )

/** The set of each provisional literal in `claims`: every literal claimed under it. */
const setsOf = (claims: readonly Claim[]): readonly HashSet.HashSet<string>[] =>
  pipe(
    claims,
    Arr.groupBy(([, provisionalLiteral]) => provisionalLiteral),
    Record.toEntries,
    Arr.map(([, claimsUnderIt]) => HashSet.fromIterable(claimsUnderIt.map(([literal]) => literal)))
  )

/** The equivalent literal references of `recordsWithCandidates`, each record named by its file-set records and its identity matches. */
const make = (recordsWithCandidates: readonly ClaimingRecord[]): Type =>
  HashMap.fromIterable(
    setsOf(uncontested(recordsWithCandidates.flatMap(claimsOf))).flatMap((equivalents) =>
      Arr.fromIterable(equivalents).map((literal) => [literal, equivalents] as const)
    )
  )

/**
 * Every literal reference that names the record `literal` names, `literal`
 * among them; `literal` alone when it names no one record of the import.
 */
const equivalentsOf = (
  equivalentLiteralReferences: Type,
  literal: string
): HashSet.HashSet<string> =>
  Option.getOrElse(HashMap.get(equivalentLiteralReferences, literal), () => HashSet.make(literal))

export { equivalentsOf, make }
export type { ClaimingRecord, Type }
