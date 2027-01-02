/**
 * Row text: how a row of Decided automatically names its record and the
 * detail under its name.
 *
 * @packageDocumentation
 */
import { HumanName } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type FhirResourceWithId,
  literalReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  type BatchAsRead,
  type FileSetMember,
  RecordDesignation,
  type RecordKey,
  RecordKeyed,
  IncomingResource,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import { PlanResolution } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Data, type DateTime, HashMap, Match, Option, pipe } from 'effect'

import { summaryIfDescribed } from './describe-resource.ts'
import * as FieldValueText from './field-value-text.ts'
import {
  NO_IDENTIFIER,
  patientDetail,
  recordFromFileText,
  referencePart,
  referencesDetail,
} from './plan-text.ts'
import * as RecordText from './record-text.ts'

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
 * goes by at `now`, else its one-line summary (`summaryIfDescribed`), dated
 * in `now`'s time zone, the reader's when `now` is a review's `readAt`;
 * `None` when it has neither.
 */
const nameIfAny = (now: DateTime.Zoned, resource: FhirResource): Option.Option<string> => {
  const personName =
    resource.resourceType === 'Patient' || resource.resourceType === 'Practitioner'
      ? Option.fromNullable(HumanName.displayName(resource.name, now))
      : Option.none()
  return Option.orElse(personName, () => summaryIfDescribed(now.zone, resource))
}

/**
 * The name a row lists `record` under, read off its resource as reviewed
 * ({@link nameIfAny}), else its designation
 * (`RecordDesignation.designationOf`).
 */
const rowTitleOf = (
  now: DateTime.Zoned,
  record: RecordReviewed.Type & RecordDesignation.Type
): string =>
  nameIfAny(now, RecordReviewed.reviewedResourceOf(record)).pipe(
    Option.getOrElse(() => RecordDesignation.designationOf(record))
  )

/** The name `record` goes by as its file states it ({@link nameIfAny}), whatever the reviewer edited since, else its designation. */
const titleInFileOf = (
  now: DateTime.Zoned,
  record: IncomingResource.Type & RecordDesignation.Type
): string =>
  nameIfAny(now, IncomingResource.resourceOf(record)).pipe(
    Option.getOrElse(() => RecordDesignation.designationOf(record))
  )

/** `record` as a sentence names it, by its name in its file and the file in `batch`: "Tyra Banks from a.har". */
const recordFromFileOf = (
  now: DateTime.Zoned,
  batch: Pick<BatchAsRead, 'fileSets'>,
  record: IncomingResource.Type & RecordDesignation.Type & FileSetMember.Type
): string =>
  recordFromFileText({
    title: titleInFileOf(now, record),
    fileTitle: RecordText.fileTitleOf(batch, record),
  })

/**
 * The name a row's option names an existing record by ({@link nameIfAny}),
 * else its literal reference, `<Type>/<id>`.
 */
const existingRecordTitleOf = (now: DateTime.Zoned, existing: FhirResourceWithId): string =>
  nameIfAny(now, existing).pipe(Option.getOrElse(() => literalReferenceOf(existing)))

/**
 * A record of the plan a reference can name: its key, its FHIR resource
 * type, its row title, and how the plan counts it. It is all of a record
 * that another record's row or sheet reads.
 */
interface ReferencedRecord {
  readonly key: RecordKey.Type
  readonly resourceType: string
  readonly title: string
  readonly label: PlanResolution.Label
}

/** Every record of a resolved plan by its key, each titled once ({@link referencedRecordOf}). */
type ReferencedRecords = HashMap.HashMap<RecordKey.Type, ReferencedRecord>

/** `resolved` as a reference names it, titled at `now` ({@link rowTitleOf}). */
const referencedRecordOf = (
  now: DateTime.Zoned,
  resolved: PlanResolution.ResolvedRecord
): ReferencedRecord => ({
  key: RecordKeyed.keyOf(resolved),
  resourceType: IncomingResource.resourceTypeOf(resolved),
  title: rowTitleOf(now, resolved),
  label: PlanResolution.labelOf(resolved),
})

/**
 * The title of the record under `key` ({@link rowTitleOf}), as
 * `referencedRecords` holds it.
 *
 * @throws When it holds no record under `key`, a defect: it holds every
 *   record of the resolution it was built from.
 */
const titleOf = (referencedRecords: ReferencedRecords, key: RecordKey.Type): string =>
  HashMap.get(referencedRecords, key).pipe(
    Option.map(({ title }) => title),
    Option.getOrThrowWith(() => new Error('Every record of the resolution is titled'))
  )

/** The top-level field a reference at `path` sits in: `performer[0].actor` is in `performer`. */
const topLevelFieldOf = (path: string): string => path.split(/[.[]/u)[0] ?? path

/** The top-level fields that hold a resource's extensions. */
const EXTENSION_FIELDS: readonly string[] = ['extension', 'modifierExtension']

/**
 * Whether a row's detail may give `resolvedReference` a part of its own:
 * every reference but one held in an extension ({@link EXTENSION_FIELDS}),
 * whose field says only "extension" and whose target is a source's own
 * detail, so the detail counts those instead. The record's sheet lists
 * every reference.
 */
const isListedInRowDetail = ({ path }: PlanResolution.ResolvedReference): boolean =>
  !EXTENSION_FIELDS.includes(topLevelFieldOf(path))

/** What a reference shows: the text, and whether it names nothing a reader could follow. */
interface ReferenceDisplay {
  readonly display: string
  readonly isDisplayOnly: boolean
}

/**
 * Whether `resolvedReference`, as resolved, names nothing a reader could
 * follow: neither a literal nor an identifier, a display alone.
 */
const isDisplayOnly = ({ reference }: PlanResolution.ResolvedReference): boolean =>
  reference.reference === null && reference.identifier === null

/**
 * What `resolvedReference` to `referenced` shows: the record's title,
 * display only when the reference as resolved names nothing by literal or
 * identifier ({@link isDisplayOnly}). As a `Data` value: two are
 * `Equal.equals` when they show the same.
 */
const displayOfRecord = (
  referenced: ReferencedRecord,
  resolvedReference: PlanResolution.ResolvedReference
): ReferenceDisplay =>
  Data.struct({
    display: referenced.title,
    isDisplayOnly: isDisplayOnly(resolvedReference),
  })

/** The record of the import `resolvedReference` names (`PlanResolution.ResolvedReference`), whatever its choice. */
const namedRecordOf = (
  referencedRecords: ReferencedRecords,
  { namedRecordKey }: PlanResolution.ResolvedReference
): Option.Option<ReferencedRecord> =>
  Option.flatMap(namedRecordKey, (key) => HashMap.get(referencedRecords, key))

/**
 * What `resolvedReference` shows a reader: the title of the record of the
 * import it names ({@link namedRecordOf}); else its own non-blank
 * `display`. Either is display only when the reference as resolved names
 * nothing by literal or identifier ({@link isDisplayOnly}). `None` when it
 * names no record of the import and has no display, so a row's detail
 * leaves it off.
 */
const readableDisplayOf = (
  referencedRecords: ReferencedRecords,
  resolvedReference: PlanResolution.ResolvedReference
): Option.Option<ReferenceDisplay> => {
  const { reference } = resolvedReference
  return namedRecordOf(referencedRecords, resolvedReference).pipe(
    Option.map((referenced) => displayOfRecord(referenced, resolvedReference)),
    Option.orElse(() =>
      Option.fromNullable(reference.display).pipe(
        Option.filter((display) => display.trim() !== ''),
        Option.map((display): ReferenceDisplay => ({
          display,
          isDisplayOnly: isDisplayOnly(resolvedReference),
        }))
      )
    )
  )
}

/**
 * What `resolvedReference` shows in a record's sheet: what it shows a
 * reader ({@link readableDisplayOf}); else its literal reference; else its
 * identifier's value, as a reference to an identifier several records of
 * the import carry keeps it. `None` when it has nothing to show.
 */
const referenceDisplayOf = (
  referencedRecords: ReferencedRecords,
  resolvedReference: PlanResolution.ResolvedReference
): Option.Option<ReferenceDisplay> => {
  const { reference } = resolvedReference
  return readableDisplayOf(referencedRecords, resolvedReference).pipe(
    Option.orElse(() =>
      Option.map(Option.fromNullable(reference.reference), (literal): ReferenceDisplay => ({
        display: literal,
        isDisplayOnly: false,
      }))
    ),
    Option.orElse(() =>
      Option.map(
        Option.fromNullable(reference.identifier?.value),
        (identifierValue): ReferenceDisplay => ({ display: identifierValue, isDisplayOnly: false })
      )
    )
  )
}

/**
 * The detail under a row's title, read off its record as reviewed: a
 * Patient's birthDate and gender ("No birthDate" when it states none); a
 * Practitioner's first identifier (`IncomingResource.firstIdentifierOf`), in mono
 * ("No identifier" when it has none); any other record's references,
 * resolved, each that shows a reader something ({@link readableDisplayOf})
 * as `field: display`, two that read the same printed once, but those held
 * in an extension ({@link isListedInRowDetail}), which are counted last, "3
 * extension references"; "No references to these records" when it has
 * nothing to show.
 */
const detailOf = (
  now: DateTime.DateTime,
  referencedRecords: ReferencedRecords,
  resolved: PlanResolution.ResolvedRecord
): RowDetail => {
  const resource = RecordReviewed.reviewedResourceOf(resolved)
  const textOf = (field: string): Option.Option<string> =>
    Option.map(FieldValueText.shownValueOf(now, resource, field), ({ text }) => text)
  return Match.value(resource.resourceType).pipe(
    Match.when('Patient', () =>
      RowDetail.Text({
        text: patientDetail({ birthDate: textOf('birthDate'), gender: textOf('gender') }),
      })
    ),
    Match.when('Practitioner', () =>
      Option.match(IncomingResource.firstIdentifierOf(resolved), {
        onNone: () => RowDetail.Text({ text: NO_IDENTIFIER }),
        onSome: ({ value }) => RowDetail.Identifier({ value }),
      })
    ),
    Match.orElse(() => {
      const [inExtensions, listed] = Arr.partition(resolved.resolvedReferences, isListedInRowDetail)
      return RowDetail.Text({
        text: referencesDetail({
          parts: pipe(
            listed,
            Arr.filterMap((resolvedReference) =>
              Option.map(readableDisplayOf(referencedRecords, resolvedReference), (shown) =>
                referencePart({ field: topLevelFieldOf(resolvedReference.path), ...shown })
              )
            ),
            Arr.dedupe
          ),
          extensionReferences: inExtensions.length,
        }),
      })
    })
  )
}

/**
 * The subtitle under an existing record's title in the existing-record
 * picker, when its type has one, read off the stored resource: a Patient's
 * birthDate and gender ("No birthDate" when it states none), as
 * {@link detailOf} says them on a row. A Practitioner has none: the picker
 * lists its identifiers on their own line, and has nothing more to say of
 * it.
 */
const existingRecordSubtitleIfAny = (
  now: DateTime.DateTime,
  existing: FhirResourceWithId
): Option.Option<string> =>
  existing.resourceType === 'Patient'
    ? Option.some(
        patientDetail({
          birthDate: Option.map(
            FieldValueText.shownValueOf(now, existing, 'birthDate'),
            ({ text }) => text
          ),
          gender: Option.map(
            FieldValueText.shownValueOf(now, existing, 'gender'),
            ({ text }) => text
          ),
        })
      )
    : Option.none()

export {
  detailOf,
  displayOfRecord,
  existingRecordSubtitleIfAny,
  existingRecordTitleOf,
  namedRecordOf,
  referenceDisplayOf,
  RowDetail,
  recordFromFileOf,
  referencedRecordOf,
  rowTitleOf,
  titleInFileOf,
  titleOf,
  topLevelFieldOf,
}
export type { ReferenceDisplay, ReferencedRecord, ReferencedRecords }
