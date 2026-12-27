import { useQuery } from '@tanstack/react-query'
import type { Derivation, DerivedObservation } from '@wildflowerhealthio/derivation-core'
import { useRunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data } from 'effect'

import { readValueProvenance, type ValueProvenance } from './read-value-provenance.ts'
import { derivationQueryKeyOf } from './use-derivation-plan.ts'

/**
 * Where the read of one stored value's Provenance and rule stands.
 *
 * - `Reading`: the server has not answered yet.
 * - `Unreadable`: a request failed, or what came back is no Provenance.
 * - `Read`: the Provenance, none where the server has none of the value's,
 *   and what the value's `device` names.
 */
type ValueProvenanceReading = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Reading: Record<never, never>
  Unreadable: { readonly problem: unknown }
  Read: ValueProvenance
}>

const ValueProvenanceReading = Data.taggedEnum<ValueProvenanceReading>()
const {
  Reading: readingInProgress,
  Unreadable: unreadableReading,
  Read: completeReading,
} = ValueProvenanceReading

/**
 * Reads the Provenance Generate wrote beside `stored`, `patientId`'s value of
 * `derivation`, and the rule's `Device` it names, through the app's SMART
 * client.
 *
 * @remarks
 * Keyed under the plan's reading of the same rule and patient, so Generate's
 * read again reads it again too.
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
  if (provenanceQuery.isPending) return readingInProgress()
  if (provenanceQuery.isError) {
    return unreadableReading({ problem: provenanceQuery.error })
  }
  return completeReading(provenanceQuery.data)
}

export { useValueProvenance, ValueProvenanceReading }
