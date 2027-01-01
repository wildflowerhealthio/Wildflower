/**
 * The source files one picked file is stored as: one for each patient its
 * file set names, or one filed under no patient when the set names none.
 *
 * @remarks
 * A source file's `subject` is always a `Patient` or absent, so it sits in its
 * patient's compartment by FHIR's own definition: a `patient/` scope and a
 * `?patient=` search reach it on any FHIR server. A file naming two people is
 * therefore stored twice, each with the file's bytes, and nothing is shared
 * between the two.
 *
 * @packageDocumentation
 */

import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  DocumentReferenceContext,
  type FhirResourceWithId,
  literalReferenceOf,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Effect, Option, Order, type ParseResult, pipe, Schema } from 'effect'

import type * as AdoptedFileSet from './adopted-file-set.ts'
import type * as DecodedFileSet from './decoded-file-set.ts'
import type * as FileImporter from './file-importer.ts'
import * as Mention from './identity-map/mention.ts'
import * as MetaSource from './meta-source.ts'
import * as PickedFile from './picked-file.ts'
import type * as ReviewRow from './review-row.ts'
import * as SectionedList from './sectioned-list.ts'

/**
 * One picked file of a set beside a source file it is stored as, and the
 * `Patient` row of the set that source file is filed under.
 */
interface Type extends FileImporter.PickedSourceFile {
  /** The set's `Patient` row the source file names as `subject`; `None` in a set naming no patient. */
  readonly patient: Option.Option<ReviewRow.Type>
}

const rowsOfType = (
  adopted: AdoptedFileSet.Type,
  resourceType: 'Patient' | 'Practitioner'
): readonly ReviewRow.Type[] =>
  SectionedList.rows(adopted.sectionedList).filter(
    (row) => row.resource.resourceType === resourceType
  )

const encodeUnfiled = Schema.encode(PickedFile.FromDocumentReference)

/**
 * Mint every source file `picked` is stored as: one for each `Patient` row of
 * `adopted`, in row order, its `subject` that patient; one with no `subject`
 * when `adopted` holds no `Patient` row. Each carries what the picked file
 * identified itself as, as its `masterIdentifier`.
 */
const mintAll = (
  adopted: AdoptedFileSet.Type,
  { pickedFile, identifiedAs }: DecodedFileSet.PickedFileIdentity
): Effect.Effect<Arr.NonEmptyReadonlyArray<Type>, ParseResult.ParseError, PickedFile.Format> => {
  const filed = (
    patient: Option.Option<ReviewRow.Type>
  ): Effect.Effect<Type, ParseResult.ParseError, PickedFile.Format> =>
    Option.match(patient, {
      onNone: () => encodeUnfiled(pickedFile),
      onSome: ({ resource }) => PickedFile.filedUnder(pickedFile, resource.id),
    }).pipe(
      Effect.map((sourceFile) => ({
        pickedFile,
        sourceFile: { ...sourceFile, masterIdentifier: Option.getOrNull(identifiedAs) },
        patient,
      }))
    )
  return Arr.match(rowsOfType(adopted, 'Patient'), {
    onEmpty: () => Effect.map(filed(Option.none()), Arr.of),
    onNonEmpty: (patients) =>
      Effect.forEach(patients, (patient) => filed(Option.some(patient)), {
        concurrency: 'unbounded',
      }),
  })
}

/**
 * The literal reference of the patient `resource` is about: itself for a
 * `Patient`, else what its `subject` names by a relative literal.
 */
const patientReferenceOf = (resource: FhirResourceWithId): Option.Option<string> =>
  resource.resourceType === 'Patient'
    ? Option.some(literalReferenceOf(resource))
    : pipe(
        Mention.at(resource, Mention.SUBJECT_PATH),
        Option.flatMapNullable(({ reference }) => reference.reference)
      )

/** The literal references the records of `adopted` about `patient` make, in any field. */
const referencesOfRecordsAbout = (
  adopted: AdoptedFileSet.Type,
  patient: ReviewRow.Type
): ReadonlySet<string> =>
  new Set(
    pipe(
      SectionedList.rows(adopted.sectionedList),
      Arr.filter(({ resource }) =>
        Option.contains(patientReferenceOf(resource), literalReferenceOf(patient.resource))
      ),
      Arr.flatMap(({ resource }) => ResourceReferences.collect(resource)),
      Arr.filterMap(({ reference }) => Option.fromNullable(reference.reference))
    )
  )

/**
 * `filed` with `context.related` also naming each `Practitioner` row of
 * `adopted` that a record about its patient names and it does not name
 * already, in row order, after what is already there; every `Practitioner` row, for a source file filed under
 * no patient.
 *
 * @remarks
 * `related`, not `author`: a prescriber named in a pharmacy capture did not
 * write the capture.
 */
const relatedToPractitioners =
  (adopted: AdoptedFileSet.Type) =>
  (filed: Type): Type => {
    const context = filed.sourceFile.context ?? DocumentReferenceContext.empty
    const alreadyRelated = new Set(context.related.map(({ reference }) => reference))
    const practitioners = rowsOfType(adopted, 'Practitioner').filter(
      ({ resource }) => !alreadyRelated.has(literalReferenceOf(resource))
    )
    const named = Option.match(filed.patient, {
      onNone: () => practitioners,
      onSome: (patient) => {
        const references = referencesOfRecordsAbout(adopted, patient)
        return practitioners.filter(({ resource }) => references.has(literalReferenceOf(resource)))
      },
    })
    if (named.length === 0) return filed
    return {
      ...filed,
      sourceFile: {
        ...filed.sourceFile,
        context: {
          ...context,
          related: [
            ...context.related,
            ...named.map(({ resource }) => IdentifierAndReference.referenceTo(resource)),
          ],
        },
      },
    }
  }

/**
 * The source file a record's `meta.source` names: the representative among
 * the source files filed under the record's own patient, or among all of them
 * for a record about no patient of the set (a `Practitioner`, a `Medication`).
 *
 * @remarks
 * The representative is the smallest id. A source file's id is a content hash
 * of the file's bytes and name and of its patient, so the smallest of them is
 * a fact about the set and not about the order it was picked in, which is
 * what makes the same study, picked any way round, import identical resources.
 */
const sourceOf =
  (all: Arr.NonEmptyReadonlyArray<Type>) =>
  (resource: FhirResourceWithId): MetaSource.Reference => {
    const ofItsPatient = pipe(
      patientReferenceOf(resource),
      Option.map((reference) =>
        Arr.filter(all, ({ patient }) =>
          Option.exists(patient, ({ resource: one }) => literalReferenceOf(one) === reference)
        )
      ),
      Option.flatMap(Option.liftPredicate(Arr.isNonEmptyArray)),
      Option.getOrElse(() => all)
    )
    return MetaSource.makeReference(
      Arr.min(
        Arr.map(ofItsPatient, ({ sourceFile }) => sourceFile.id),
        Order.string
      )
    )
  }

export { mintAll, relatedToPractitioners, sourceOf }
export type { Type }
