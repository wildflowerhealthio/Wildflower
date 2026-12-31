/**
 * Names on the card: what a same-person question's card calls a record, and
 * the one person several of its records may be.
 *
 * @packageDocumentation
 */
import { HumanName } from '@wildflowerhealthio/fhir-r4/data-types'
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type PlanEntry,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, type DateTime, Option } from 'effect'

import * as CombinedRecordText from '../../wording/combined-record-text.ts'
import * as RecordText from '../../wording/record-text.ts'
import { rowTitleOf } from '../../wording/row-text.ts'
import type { RecordAskedAbout, ReviewOfQuestion } from '../who-is-asked-about.ts'

/** The names `resource` states of a person: a Patient's or a Practitioner's, none of anything else. */
const personNamesOf = (resource: FhirResource): readonly (typeof HumanName.Schema.Type)[] =>
  resource.resourceType === 'Patient' || resource.resourceType === 'Practitioner'
    ? resource.name
    : []

/**
 * The name the records of `entries`, said to be one person, go by: their
 * names as reviewed, combined as a combined record's are
 * (`HumanName.combinedNamesOf`: a name another covers left out, each word in
 * the most detailed casing they write), as a row shows a name; the first
 * one's row title when they state none.
 */
const nameOfOnePersonOf = (
  now: DateTime.Zoned,
  entries: Arr.NonEmptyReadonlyArray<PlanEntry.Type>
): string =>
  Option.fromNullable(
    HumanName.displayName(
      HumanName.combinedNamesOf(
        entries.flatMap((entry) => personNamesOf(RecordReviewed.reviewedResourceOf(entry)))
      ),
      now
    )
  ).pipe(Option.getOrElse(() => rowTitleOf(now, Arr.headNonEmpty(entries))))

/**
 * The name the records of `askedAbout` may all be ({@link nameOfOnePersonOf}):
 * of those presumed one (`tickedAtFirst`); or of them all when none is
 * presumed and they go by one name. `None` when none is and they go by
 * several names.
 */
const whomOf = (
  { readAt }: ReviewOfQuestion,
  askedAbout: readonly RecordAskedAbout[],
  tickedAtFirst: readonly RecordKey.Type[]
): Option.Option<string> => {
  const presumedOne = askedAbout.filter(({ entry }) =>
    tickedAtFirst.some((key) => RecordKeyed.sameKey(entry, key))
  )
  const isOneName =
    Arr.dedupe(askedAbout.map(({ entry }) => rowTitleOf(readAt, entry).toLowerCase())).length === 1
  const named = presumedOne.length === 0 && isOneName ? askedAbout : presumedOne
  return Option.liftPredicate(named, Arr.isNonEmptyReadonlyArray).pipe(
    Option.map((records) =>
      nameOfOnePersonOf(
        readAt,
        Arr.map(records, ({ entry }) => entry)
      )
    )
  )
}

/**
 * How a line of the card names another record of `listed`: by its file, since
 * the card lists the records by theirs, or, when another record listed is
 * from that file too, by its name and file.
 */
const namedInCard = (
  review: ReviewOfQuestion,
  listed: readonly RecordAskedAbout[],
  { entry }: RecordAskedAbout
): string => {
  const fileTitle = RecordText.fileTitleOf(review, entry)
  const listedFromFile = listed.filter(
    (record) => RecordText.fileTitleOf(review, record.entry) === fileTitle
  )
  return listedFromFile.length > 1
    ? CombinedRecordText.recordFromFileOf(review.readAt, review, entry)
    : fileTitle
}

export { namedInCard, nameOfOnePersonOf, whomOf }
