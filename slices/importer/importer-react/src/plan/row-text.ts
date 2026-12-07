/**
 * Row text: how a row of Decided automatically names its record and the
 * detail under its name.
 *
 * @packageDocumentation
 */
import { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import { HumanName, type ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type FhirResourceWithId,
  literalReferenceOf,
  LogicalReference,
} from '@wildflowerhealthio/fhir-r4/resources'
import { IncomingRecord, PlanEntry, type RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { type PlanResolution } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Data, type DateTime, HashMap, Match, Option } from 'effect'

import { summaryIfDescribed } from './describe-resource.ts'
import * as FieldValueText from './field-value-text.ts'
import { NO_IDENTIFIER, patientDetail, referencePart, referencesDetail } from './plan-text.ts'

/**
 * The line under a row's title: plain `Text`, or an `Identifier`'s value,
 * shown in mono.
 */
type RowDetail = Data.TaggedEnum<{
  Text: { readonly text: string }
  Identifier: { readonly value: string }
}>

const RowDetail = Data.taggedEnum<RowDetail>()

/**
 * The name `resource` goes by in a row: the name a Patient or Practitioner
 * goes by at `now`, else its one-line summary (`summaryIfDescribed`); `None`
 * when it has neither.
 */
const nameIfAny = (now: DateTime.DateTime, resource: FhirResource): Option.Option<string> => {
  const personName =
    resource.resourceType === 'Patient' || resource.resourceType === 'Practitioner'
      ? Option.fromNullable(HumanName.displayName(resource.name, now))
      : Option.none()
  return Option.orElse(personName, () => summaryIfDescribed(resource))
}

/**
 * The name a row lists `entry`'s record under, read off its resource as reviewed
 * ({@link nameIfAny}), else the title the plan shows it under
 * (`IncomingRecord.titleOf`).
 */
const rowTitleOf = (now: DateTime.DateTime, entry: PlanEntry.Type): string =>
  nameIfAny(now, PlanEntry.reviewedResourceOf(entry)).pipe(
    Option.getOrElse(() => IncomingRecord.titleOf(entry.record))
  )

/**
 * The name a row's option names an existing record by ({@link nameIfAny}),
 * else its literal reference, `<Type>/<id>`.
 */
const existingRecordTitleOf = (now: DateTime.DateTime, existing: FhirResourceWithId): string =>
  nameIfAny(now, existing).pipe(Option.getOrElse(() => literalReferenceOf(existing)))

/** A record of the plan a reference can name: its key, its FHIR resource type, its row title, and how the plan counts it. */
interface ReferencedRecord {
  readonly key: RecordKey.Type
  readonly resourceType: string
  readonly title: string
  readonly label: PlanResolution.Label
}

/**
 * Every record of a resolved plan, titled once ({@link rowTitleOf}), by its
 * key and by everything a resolved reference can name it by: a literal
 * reference (`<Type>/<id>` where it is written or linked, then each copy's
 * provisional literal, which a reference to a record with no choice yet keeps),
 * and each logical reference by a qualified identifier it carries.
 */
interface ReferencedRecords {
  readonly byKey: HashMap.HashMap<RecordKey.Type, ReferencedRecord>
  readonly byLiteral: HashMap.HashMap<string, ReferencedRecord>
  readonly byLogicalReference: HashMap.HashMap<LogicalReference.Key, ReferencedRecord>
}

/** `entries` as a map, the first entry under a key kept. */
const firstKept = <K, V>(entries: readonly (readonly [K, V])[]): HashMap.HashMap<K, V> =>
  HashMap.fromIterable(entries.toReversed())

/** The records of `resolution`, each titled once at `now` ({@link ReferencedRecords}). */
const referencedRecordsOf = (
  now: DateTime.DateTime,
  resolution: PlanResolution.Type
): ReferencedRecords => {
  const records = resolution.map((resolved) => ({
    resolved,
    referenced: {
      key: resolved.entry.record.key,
      resourceType: IncomingRecord.resourceTypeOf(resolved.entry.record),
      title: rowTitleOf(now, resolved.entry),
      label: resolved.label,
    } satisfies ReferencedRecord,
  }))
  return {
    byKey: HashMap.fromIterable(records.map(({ referenced }) => [referenced.key, referenced])),
    byLiteral: firstKept([
      ...records.flatMap(({ resolved, referenced }) =>
        Option.toArray(resolved.id).map(
          (id) =>
            [IncomingRecord.literalReferenceUnder(resolved.entry.record, id), referenced] as const
        )
      ),
      ...records.flatMap(({ resolved, referenced }) =>
        resolved.entry.record.provisionalLiterals.map(
          (provisionalLiteral) => [provisionalLiteral, referenced] as const
        )
      ),
    ]),
    byLogicalReference: firstKept(
      records.flatMap(({ resolved, referenced }) => {
        const resource = IncomingRecord.resourceOf(resolved.entry.record)
        return MatchQuery.qualifiedIdentifiersOf(resource).map(
          (identifier) =>
            [
              LogicalReference.key(LogicalReference.make(resource.resourceType, identifier)),
              referenced,
            ] as const
        )
      })
    ),
  }
}

/**
 * The title of the record under `key` ({@link rowTitleOf}), as
 * `referencedRecords` holds it.
 *
 * @throws When it holds no record under `key`, a defect: it holds every
 *   record of the resolution it was built from.
 */
const titleOf = (referencedRecords: ReferencedRecords, key: RecordKey.Type): string =>
  HashMap.get(referencedRecords.byKey, key).pipe(
    Option.map(({ title }) => title),
    Option.getOrThrowWith(() => new Error('Every record of the resolution is titled'))
  )

/** The top-level field a reference at `path` sits in: `performer[0].actor` is in `performer`. */
const topLevelFieldOf = (path: string): string => path.split(/[.[]/u)[0] ?? path

/** What a reference shows: the text, and whether it names nothing a reader could follow. */
interface ReferenceDisplay {
  readonly display: string
  readonly isDisplayOnly: boolean
}

/** What `referenced` shows a reference to it as: its title, display only when it is not added. */
const displayOfRecord = (referenced: ReferencedRecord): ReferenceDisplay => ({
  display: referenced.title,
  isDisplayOnly: referenced.label === 'DontAdd',
})

/**
 * The record of the import `reference` names, by literal or by identifier,
 * whatever its choice; `None` when it names none of them.
 *
 * @remarks
 * A resolved reference names the first record in plan order among those
 * that merge into one existing record. A reference as its record states
 * it, by a provisional literal or an identifier, names the one record it
 * was written for.
 */
const recordNamedBy = (
  referencedRecords: ReferencedRecords,
  reference: ReferenceType
): Option.Option<ReferencedRecord> =>
  Option.fromNullable(reference.reference).pipe(
    Option.flatMap((literal) => HashMap.get(referencedRecords.byLiteral, literal)),
    Option.orElse(() =>
      Option.flatMap(LogicalReference.tryFromReference(reference), (logicalReference) =>
        HashMap.get(referencedRecords.byLogicalReference, LogicalReference.key(logicalReference))
      )
    )
  )

/**
 * What a resolved `reference` shows: the title of the record of the import
 * it names ({@link recordNamedBy}), display only when
 * it is not added; else its own `display`, display only when it names
 * nothing by literal or identifier; else its literal reference. `None` when
 * it has nothing to show.
 */
const referenceDisplayOf = (
  referencedRecords: ReferencedRecords,
  reference: ReferenceType
): Option.Option<ReferenceDisplay> =>
  recordNamedBy(referencedRecords, reference).pipe(
    Option.map(displayOfRecord),
    Option.orElse(() =>
      Option.fromNullable(reference.display).pipe(
        Option.filter((display) => display.trim() !== ''),
        Option.map((display): ReferenceDisplay => ({
          display,
          isDisplayOnly: reference.reference === null && reference.identifier === null,
        }))
      )
    ),
    Option.orElse(() =>
      Option.map(Option.fromNullable(reference.reference), (literal): ReferenceDisplay => ({
        display: literal,
        isDisplayOnly: false,
      }))
    )
  )

/**
 * The detail under a row's title, read off its record as reviewed: a
 * Patient's birthDate and gender ("No birthDate" when it states none); a
 * Practitioner's key identifier (`IncomingRecord.keyIdentifierOf`), in mono
 * ("No identifier" when it has none); any other record's references,
 * resolved, each as `field: display` ({@link referenceDisplayOf}), "No
 * references" when none has anything to show.
 */
const detailOf = (
  now: DateTime.DateTime,
  referencedRecords: ReferencedRecords,
  resolved: PlanResolution.ResolvedRecord
): RowDetail => {
  const resource = PlanEntry.reviewedResourceOf(resolved.entry)
  const textOf = (field: string): Option.Option<string> =>
    Option.map(FieldValueText.textOf(now, resource, field), ({ text }) => text)
  return Match.value(resource.resourceType).pipe(
    Match.when('Patient', () =>
      RowDetail.Text({
        text: patientDetail({ birthDate: textOf('birthDate'), gender: textOf('gender') }),
      })
    ),
    Match.when('Practitioner', () =>
      Option.match(IncomingRecord.keyIdentifierOf(resolved.entry.record), {
        onNone: () => RowDetail.Text({ text: NO_IDENTIFIER }),
        onSome: ({ value }) => RowDetail.Identifier({ value }),
      })
    ),
    Match.orElse(() =>
      RowDetail.Text({
        text: referencesDetail(
          Arr.filterMap(resolved.resolvedReferences, ({ path, reference }) =>
            Option.map(referenceDisplayOf(referencedRecords, reference), (shown) =>
              referencePart({ field: topLevelFieldOf(path), ...shown })
            )
          )
        ),
      })
    )
  )
}

/**
 * The detail under an existing person's title in the existing-record
 * picker, read off the stored resource as {@link detailOf} reads a row's: a
 * Patient's birthDate and gender ("No birthDate" when it states none); a
 * Practitioner's first qualified identifier, in mono ("No identifier" when
 * it has none).
 */
const existingDetailOf = (now: DateTime.DateTime, existing: FhirResourceWithId): RowDetail =>
  existing.resourceType === 'Patient'
    ? RowDetail.Text({
        text: patientDetail({
          birthDate: Option.map(
            FieldValueText.textOf(now, existing, 'birthDate'),
            ({ text }) => text
          ),
          gender: Option.map(FieldValueText.textOf(now, existing, 'gender'), ({ text }) => text),
        }),
      })
    : Option.match(Arr.head(MatchQuery.qualifiedIdentifiersOf(existing)), {
        onNone: () => RowDetail.Text({ text: NO_IDENTIFIER }),
        onSome: ({ value }) => RowDetail.Identifier({ value }),
      })

export {
  detailOf,
  displayOfRecord,
  existingDetailOf,
  existingRecordTitleOf,
  recordNamedBy,
  referenceDisplayOf,
  RowDetail,
  referencedRecordsOf,
  rowTitleOf,
  titleOf,
  topLevelFieldOf,
}
export type { ReferencedRecord, ReferencedRecords }
