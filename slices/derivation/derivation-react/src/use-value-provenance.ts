import { useQuery } from '@tanstack/react-query'
import type {
  Derivation,
  DerivationProvenance,
  DerivedObservation,
} from '@wildflowerhealthio/derivation-core'
import { useRunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, Option, Schema } from 'effect'

import { readSavedBy, readValueProvenance, type SavedBy } from './read-value-provenance.ts'
import { derivationQueryKeyOf } from './use-derivation-plan.ts'

/**
 * Where the read of one stored value's Provenance stands.
 *
 * - `Reading`: the server has not answered yet.
 * - `Unreadable`: the request failed, or what came back is no Provenance.
 * - `Read`: the Provenance; none when the server holds none of the value's.
 */
type ValueProvenanceReading = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Reading: Record<never, never>
  Unreadable: { readonly problem: unknown }
  Read: { readonly provenance: Option.Option<DerivationProvenance.Type> }
}>

const ValueProvenanceReading = Data.taggedEnum<ValueProvenanceReading>()
const {
  Reading: provenanceReading,
  Unreadable: unreadableProvenance,
  Read: readProvenance,
} = ValueProvenanceReading

/**
 * Where the read of what one stored value's `device` names stands.
 *
 * - `Reading`: the server has not answered yet.
 * - `Unreadable`: the request for the Device failed.
 * - `Read`: what the `device` names ({@link SavedBy}).
 */
type SavedByReading = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Reading: Record<never, never>
  Unreadable: { readonly problem: unknown }
  Read: { readonly savedBy: SavedBy }
}>

const SavedByReading = Data.taggedEnum<SavedByReading>()
const {
  Reading: savedByReading,
  Unreadable: unreadableSavedBy,
  Read: readSavedByReading,
} = SavedByReading

/**
 * Reads the Provenance Generate wrote beside `stored`, `patientId`'s value of
 * `derivation`, through the app's SMART client.
 *
 * @remarks
 * Keyed by the value's id under the plan's reading of the same rule and
 * patient, so Generate's read again and the reading's `readAgain` read it
 * again too. The sign-in must grant reading `Provenance`.
 */
const useValueProvenance = <Source extends FhirResourceWithId>(
  derivation: Derivation.Type<Source>,
  patientId: string,
  stored: DerivedObservation.Stored
): ValueProvenanceReading => {
  const runSmart = useRunSmart()
  const provenanceQuery = useQuery({
    queryKey: [...derivationQueryKeyOf(derivation, patientId), 'provenance', stored.id],
    queryFn: () => runSmart(readValueProvenance(derivation, stored)),
  })
  if (provenanceQuery.isPending) return provenanceReading()
  if (provenanceQuery.isError) {
    return unreadableProvenance({ problem: provenanceQuery.error })
  }
  return readProvenance({ provenance: provenanceQuery.data })
}

/** `device` as one string, the whole of what it says, for a query key. */
const deviceKeyOf = (device: IdentifierAndReference.ReferenceType | null): string | null =>
  Option.match(Option.fromNullable(device), {
    onNone: () => null,
    onSome: (named) =>
      JSON.stringify(Schema.encodeSync(IdentifierAndReference.ReferenceSchema)(named)),
  })

/**
 * Reads what `stored`'s `device` names, through the app's SMART client.
 *
 * @remarks
 * Keyed by the `device` itself, all it says, under the plan's reading of the
 * same rule and patient: every value naming one Device reads it once, a
 * `device` that changes under the same value id is read afresh, and
 * Generate's read again and the reading's `readAgain` read it again too. A
 * failed Device read is this reading's alone. The sign-in must grant reading
 * `Device`.
 */
const useSavedBy = <Source extends FhirResourceWithId>(
  derivation: Derivation.Type<Source>,
  patientId: string,
  stored: DerivedObservation.Stored
): SavedByReading => {
  const runSmart = useRunSmart()
  const savedByQuery = useQuery({
    queryKey: [
      ...derivationQueryKeyOf(derivation, patientId),
      'device',
      deviceKeyOf(stored.device),
    ],
    queryFn: () => runSmart(readSavedBy(stored.device)),
  })
  if (savedByQuery.isPending) return savedByReading()
  if (savedByQuery.isError) return unreadableSavedBy({ problem: savedByQuery.error })
  return readSavedByReading({ savedBy: savedByQuery.data })
}

export { SavedByReading, useSavedBy, useValueProvenance, ValueProvenanceReading }
