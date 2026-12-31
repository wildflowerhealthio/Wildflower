/**
 * A record with matches: an incoming record beside the server records
 * matched to it, each graded.
 *
 * @packageDocumentation
 */
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResourceWithId,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Data, type Option } from 'effect'

import * as FileSetMember from '../records/file-set-member.ts'
import type * as IncomingRecord from '../records/incoming-record.ts'
import * as IncomingResource from '../records/incoming-resource.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'

/**
 * SKETCH (#1470). A match with another incoming record: what a
 * `ResourceMatch.Type` is, of a record of the import in place of a server
 * record. `incomingRecord` is that record's key, and `basis` what the two
 * are a match on, as the matcher graded them
 * (`gradeResourcesAgainstEachOther`), which gives its grade
 * (`MatchBasis.gradeOf`).
 *
 * @remarks
 * It holds a key and no resource: what the other record is, and where it
 * goes, is read from its plan entry as it is reviewed now.
 */
interface MatchWithIncomingRecord {
  readonly incomingRecord: RecordKey.Type
  readonly basis: MatchBasis.Type
}

/** What a record with matches is made of: every field of {@link RecordWithMatches}. */
interface Parts {
  readonly record: IncomingRecord.Type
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
   * server record is, so it is a step of planning's (`gradeCandidatesOfImport`),
   * and this holds what that step gave.
   */
  readonly matches: readonly ResourceMatch.Type[]
  /**
   * SKETCH (#1470). Every other record of the import matched to the record,
   * each once, best grade first, then in merge order
   * (`gradeIncomingRecordsAgainstEachOther`). Each of two that match holds
   * the other. None for a record that is no Patient or Practitioner.
   */
  readonly matchesWithIncomingRecords: readonly MatchWithIncomingRecord[]
}

/**
 * One incoming record and the server records matched to it ({@link Parts}).
 *
 * @remarks
 * A class, so that it is record keyed (`RecordKeyed.Type`), holds its
 * record's incoming resource (`IncomingResource.Type`) and is of a member
 * of file sets (`FileSetMember.Type`), each by asking its record, and only
 * {@link make} and {@link unmatched} make one.
 */
class RecordWithMatches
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

/** A record with matches ({@link RecordWithMatches}). */
type Type = RecordWithMatches

/**
 * `record` beside its `matches`.
 *
 * @param matches - The server records matched to the record, as graded
 *   (`gradeCandidatesOfImport`). Its caller keeps one rule: they are the
 *   matches of the record's candidates, each once, best grade first.
 */
const make = (record: IncomingRecord.Type, matches: readonly ResourceMatch.Type[]): Type =>
  new RecordWithMatches({ record, matches })

/** `record` with no server record matched to it. */
const unmatched = (record: IncomingRecord.Type): Type => make(record, [])

/**
 * The record's certain match: the only one of its matches graded
 * `certain` (`ResourceMatch.onlyCertainMatchAmong`), `None` when none is,
 * and when several are. A record is merged with nobody asked on this
 * answer.
 */
const certainMatchOf = ({ matches }: Type): Option.Option<FhirResourceWithId> =>
  ResourceMatch.onlyCertainMatchAmong(matches)

export { certainMatchOf, make, unmatched }
export type { MatchWithIncomingRecord, Parts, Type }
