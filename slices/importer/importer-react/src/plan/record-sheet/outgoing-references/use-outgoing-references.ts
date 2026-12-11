/**
 * Use outgoing references: what a record's sheet shows under **References**,
 * the references its record makes, off the review's resolution.
 *
 * @packageDocumentation
 */
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import { LiteralReference } from '@wildflowerhealthio/fhir-r4/resources'
import type { PlanResolution } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'
import { useMemo } from 'react'

import { DISPLAY_ONLY_STATE, LABEL_WORDING } from '../../wording/plan-text.ts'
import * as RowText from '../../wording/row-text.ts'

/**
 * One reference a record makes, as its sheet lists it: where it sits, the
 * type it names when it says one, what it shows, and the record of the
 * import it names, when it names one.
 */
interface OutgoingReference {
  /** Its path in the record's resource, which no other reference of the record shares. */
  readonly path: string
  /** The top-level field holding it. */
  readonly field: string
  readonly referencedType: Option.Option<string>
  readonly display: string
  /**
   * What the import does with what it names: the label of the record of
   * the import it names (`LABEL_WORDING`'s `referencedState`); "Display
   * only" when it names none and keeps its display alone; `None` otherwise.
   */
  readonly state: Option.Option<string>
  readonly record: Option.Option<RowText.ReferencedRecord>
}

/**
 * The type a `reference` that names no record of the import names: its own
 * `type`, else the R4 resource type its literal reference names
 * (`LiteralReference.parse`: relative, absolute or versioned). `None` when
 * it states neither: a literal that is a URL of no resource, a `urn:`, a
 * fragment.
 */
const typeStatedBy = (reference: ReferenceType): Option.Option<string> =>
  Option.fromNullable(reference.type).pipe(
    Option.orElse(() =>
      Option.fromNullable(reference.reference).pipe(
        Option.flatMap(LiteralReference.parse),
        Option.map(({ resourceType }) => resourceType)
      )
    )
  )

/** One reference `resolvedReference` as **References** lists it; `None` when it has nothing to show (`RowText.referenceDisplayOf`). */
const outgoingReferenceOf = (
  referencedRecords: RowText.ReferencedRecords,
  resolvedReference: PlanResolution.ResolvedReference
): Option.Option<OutgoingReference> => {
  const { path, reference } = resolvedReference
  const record = RowText.namedRecordOf(referencedRecords, resolvedReference)
  return Option.map(
    RowText.referenceDisplayOf(referencedRecords, resolvedReference),
    ({ display, isDisplayOnly }): OutgoingReference => ({
      path,
      field: RowText.topLevelFieldOf(path),
      referencedType: Option.orElse(
        Option.map(record, ({ resourceType }) => resourceType),
        () => typeStatedBy(reference)
      ),
      display,
      state: record.pipe(
        Option.map(({ label }) => LABEL_WORDING[label].referencedState),
        Option.orElse(() => (isDisplayOnly ? Option.some(DISPLAY_ONLY_STATE) : Option.none()))
      ),
      record,
    })
  )
}

/**
 * What **References** shows of `resolved`'s record: the references it
 * makes, in the order its resource holds them, every one with something
 * to show, the ones its row's detail lists, each beside the record of the
 * import it names (`RowText.namedRecordOf`). `None`, and no section, when
 * it makes none with something to show.
 */
const outgoingReferencesOf = (
  referencedRecords: RowText.ReferencedRecords,
  resolved: PlanResolution.ResolvedRecord
): Option.Option<Arr.NonEmptyReadonlyArray<OutgoingReference>> => {
  const references: readonly OutgoingReference[] = Arr.filterMap(
    resolved.resolvedReferences,
    (resolvedReference) => outgoingReferenceOf(referencedRecords, resolvedReference)
  )
  return Option.liftPredicate(references, Arr.isNonEmptyReadonlyArray)
}

/** {@link outgoingReferencesOf}, read again only when the titles or the record change. */
const useOutgoingReferences = (
  referencedRecords: RowText.ReferencedRecords,
  resolved: PlanResolution.ResolvedRecord
): Option.Option<Arr.NonEmptyReadonlyArray<OutgoingReference>> =>
  useMemo(() => outgoingReferencesOf(referencedRecords, resolved), [referencedRecords, resolved])

export { outgoingReferencesOf, useOutgoingReferences }
export type { OutgoingReference }
