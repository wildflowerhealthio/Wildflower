/**
 * Record text: when a stored resource was last updated, the title of the
 * file a record is listed under, and which of a resource's identity fields
 * it states.
 *
 * @packageDocumentation
 */
import { type FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type BatchAsRead,
  fileSetWithId,
  FileSetMember,
} from '@wildflowerhealthio/importer-core/domain'
import { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, DateTime, Option, Record } from 'effect'

import * as FieldValueText from './field-value-text.ts'

/** When `resource` was last updated, `YYYY-MM-DD` in UTC; `None` when it does not say. */
const updatedOnOf = (resource: FhirResource): Option.Option<string> =>
  Option.fromNullable(resource.meta).pipe(
    Option.flatMapNullable(({ lastUpdated }) => lastUpdated),
    Option.map(DateTime.formatIsoDateUtc)
  )

/**
 * The title of the file set of `batch` that `holder`'s record is listed
 * under, the one its resource was taken from (`FileSetMember.takenFrom`):
 * its picked files' names.
 */
const fileTitleOf = (batch: Pick<BatchAsRead, 'fileSets'>, holder: FileSetMember.Type): string =>
  FormatDecode.titleOf(fileSetWithId(batch, FileSetMember.takenFrom(holder)).pickedFiles)

/** The titles of the file sets {@link fileTitleOf} lists `holders`' records under, each once, in order. */
const fileTitlesOf = (
  batch: Pick<BatchAsRead, 'fileSets'>,
  holders: readonly FileSetMember.Type[]
): readonly string[] => Arr.dedupe(holders.map((holder) => fileTitleOf(batch, holder)))

/**
 * The fields that say who a resource of each type is, in the order a reader
 * names them.
 */
const IDENTITY_FIELDS: Record.ReadonlyRecord<string, readonly string[]> = {
  Patient: ['name', 'birthDate', 'gender'],
  Practitioner: ['name'],
}

/**
 * The identity fields of `resource`'s type ({@link IDENTITY_FIELDS}) it has
 * a value for, in that order; none for a type with no identity fields.
 */
const statedIdentityFieldsOf = (resource: FhirResource): readonly string[] =>
  Record.get(IDENTITY_FIELDS, resource.resourceType).pipe(
    Option.getOrElse((): readonly string[] => []),
    (fields) => fields.filter((field) => Option.isSome(FieldValueText.valueOf(resource, field)))
  )

export { fileTitleOf, fileTitlesOf, statedIdentityFieldsOf, updatedOnOf }
