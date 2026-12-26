/**
 * A record with candidates: an incoming record beside what the server holds
 * of it, the server records matched to it, and the id its record is written
 * under if it is saved as new.
 *
 * @packageDocumentation
 */
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResourceWithId,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Data, Option } from 'effect'

import * as FileSetMember from '../records/file-set-member.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as IncomingResource from '../records/incoming-resource.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'

/**
 * What a record with candidates is made of: every field of
 * {@link RecordWithCandidates}.
 *
 * @remarks
 * `searchResult` is what `ResourceMatch.search` found for it:
 * exact matches by identifier, fuzzy matches by name, or nothing.
 * `serverRecordUnderDerivedId` is read for every record whose provisional id
 * is derived (`ProvisionalId.Derived`), whatever was found for it by
 * identifier; `None` when its id is minted or the server holds nothing there.
 * `idIfSavedAsNew` follows from it ({@link make}).
 */
interface Parts {
  readonly record: IncomingRecord.Type
  readonly searchResult: ResourceMatch.SearchResult
  readonly serverRecordUnderDerivedId: Option.Option<FhirResourceWithId>
  readonly idIfSavedAsNew: string
  /**
   * Every server record matched to the record, each once
   * (`sameStoredResource`), best grade first: those that answer to an
   * identifier of it, by carrying one or by sitting under its derived id,
   * and those its search found by name only. Each is held with what it is a
   * match on (`MatchBasis.Type`), which gives its grade: the one answer to
   * how sure it is that the two are records of one entity. Sources reuse
   * numbers, so one that shares an identifier can be a stranger's.
   *
   * @remarks
   * Grading them takes the rest of the import, which says whose record a
   * server record is, so it is a step of planning's (`gradeMatchesOfImport`),
   * and this holds what that step gave.
   */
  readonly matches: readonly ResourceMatch.GradedMatch[]
}

/**
 * One incoming record, what the server holds of it, and the id its record
 * is written under if it is saved as new ({@link Parts}).
 *
 * @remarks
 * A class, so that it is record keyed (`RecordKeyed.Type`), holds its
 * record's incoming resource (`IncomingResource.Type`) and is of a member
 * of file sets (`FileSetMember.Type`), each by asking its record, and only
 * {@link make} and {@link nothingFound} make one.
 */
class RecordWithCandidates
  extends Data.Class<Parts>
  implements RecordKeyed.Type, IncomingResource.Type, FileSetMember.Type
{
  /** The key of its record. */
  [RecordKeyed.symbol](): RecordKey.Type {
    return RecordKeyed.keyOf(this.record)
  }

  /** The incoming resource of its record. */
  [IncomingResource.symbol](): FhirResourceWithoutId {
    return IncomingResource.resourceOf(this.record)
  }

  /** Its record's membership of file sets. */
  [FileSetMember.symbol](): FileSetMember.Membership {
    return FileSetMember.membershipOf(this.record)
  }
}

/** A record with candidates ({@link RecordWithCandidates}). */
type Type = RecordWithCandidates

/** What Find candidates found for one record: the record, what its search found, and the server record under its derived id. */
type Found = Pick<Parts, 'record' | 'searchResult' | 'serverRecordUnderDerivedId'>

/**
 * A record beside what was `found` for it, its `matches`, and its id if
 * saved as new. That id is its provisional id
 * (`IncomingRecord.provisionalIdOf`) unless a server record sits under it
 * (`serverRecordUnderDerivedId`). A record is never saved as new under an id
 * a server record holds; it draws a fresh id instead.
 *
 * @param mintId - Draws one id each time it is called; `ProvisionalId.randomResourceId`
 *   outside tests. Called once when a server record sits under the
 *   provisional id, and not otherwise.
 * @param matches - The server records of `found` matched to the record, as
 *   graded (`gradeMatchesOfImport`). Its caller keeps one rule: they are the
 *   matches of `found`, each once, best grade first.
 */
const make = (
  mintId: () => string,
  found: Found,
  matches: readonly ResourceMatch.GradedMatch[]
): Type =>
  new RecordWithCandidates({
    record: found.record,
    searchResult: found.searchResult,
    serverRecordUnderDerivedId: found.serverRecordUnderDerivedId,
    idIfSavedAsNew: Option.match(found.serverRecordUnderDerivedId, {
      onNone: () => IncomingRecord.provisionalIdOf(found.record).id,
      onSome: () => mintId(),
    }),
    matches,
  })

/**
 * `record` with nothing found: nothing by search, and nothing under its derived
 * id. Nothing sits under its provisional id, so that is its id if saved as
 * new ({@link make}), and no id is drawn.
 */
const nothingFound = (record: IncomingRecord.Type): Type =>
  new RecordWithCandidates({
    record,
    searchResult: ResourceMatch.NothingFound(),
    serverRecordUnderDerivedId: Option.none(),
    idIfSavedAsNew: IncomingRecord.provisionalIdOf(record).id,
    matches: [],
  })

/**
 * The record's certain match: the only one of its matches graded
 * `certain` (`ResourceMatch.onlyCertainMatchAmong`), `None` when none is,
 * and when several are. A record is merged with nobody asked on this
 * answer.
 */
const certainMatchOf = (
  recordWithCandidates: Pick<Parts, 'matches'>
): Option.Option<FhirResourceWithId> =>
  ResourceMatch.onlyCertainMatchAmong(recordWithCandidates.matches)

export { certainMatchOf, make, nothingFound }
export type { Found, Parts, Type }
