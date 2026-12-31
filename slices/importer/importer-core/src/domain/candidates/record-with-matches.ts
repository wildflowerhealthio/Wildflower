/**
 * A record with matches: an incoming record beside the server records and
 * the other incoming records matched to it, each graded.
 *
 * @packageDocumentation
 */
import { MatchBasis, MatchGrade, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResourceWithId,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, HashMap, type Option } from 'effect'

import * as FileSetMember from '../records/file-set-member.ts'
import type * as IncomingRecord from '../records/incoming-record.ts'
import * as IncomingResource from '../records/incoming-resource.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'

/**
 * A match with another record of the import, `incomingRecord`: what a
 * `ResourceMatch.Type` is of a server record. `basis` is what the two are a
 * match on as the matcher graded them (`matchingPairsAmong`), which gives
 * its grade (`MatchBasis.gradeOf`).
 *
 * @remarks
 * It holds a key and no resource: what the other record is, and where it
 * goes, is read off its plan entry.
 */
interface MatchWithIncomingRecord {
  readonly incomingRecord: RecordKey.Type
  readonly basis: MatchBasis.Type
}

/**
 * `matches`, each of a record's (`ofRecord`), by that record's key, best
 * grade first (`MatchGrade.bestFirst`), those of one grade in the order
 * given. A record with none is absent.
 */
const byRecordBestGradeFirst = (
  matches: readonly {
    readonly ofRecord: RecordKey.Type
    readonly match: MatchWithIncomingRecord
  }[]
): HashMap.HashMap<RecordKey.Type, Arr.NonEmptyReadonlyArray<MatchWithIncomingRecord>> =>
  HashMap.fromIterable(
    groupInOrder(matches, ({ ofRecord }) => ofRecord).map(
      ({ key, items }) =>
        [
          key,
          Arr.sortWith(
            Arr.map(items, ({ match }) => match),
            ({ basis }) => MatchBasis.gradeOf(basis),
            MatchGrade.bestFirst
          ),
        ] as const
    )
  )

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
   * Every other record of the import matched to the record, each once, best
   * grade first, those of one grade in merge order. Each of two that match
   * holds the other. None for a record that is no Patient or Practitioner.
   */
  readonly matchesWithIncomingRecords: readonly MatchWithIncomingRecord[]
}

/**
 * One incoming record and what is matched to it ({@link Parts}).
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
 * A record beside its matches, as graded (`gradeCandidatesOfImport`). Its
 * caller keeps one rule: `matches` are those of the record's candidates and
 * `matchesWithIncomingRecords` those of the import's other records, each
 * once, best grade first.
 */
const make = (parts: Parts): Type => new RecordWithMatches(parts)

/** `record` with nothing matched to it. */
const unmatched = (record: IncomingRecord.Type): Type =>
  make({ record, matches: [], matchesWithIncomingRecords: [] })

/**
 * The record's certain match: the only one of its server matches graded
 * `certain` (`ResourceMatch.onlyCertainMatchAmong`), `None` when none is,
 * and when several are. A record is merged with nobody asked on this
 * answer.
 */
const certainMatchOf = ({ matches }: Type): Option.Option<FhirResourceWithId> =>
  ResourceMatch.onlyCertainMatchAmong(matches)

export { byRecordBestGradeFirst, certainMatchOf, make, unmatched }
export type { MatchWithIncomingRecord, Parts, Type }
