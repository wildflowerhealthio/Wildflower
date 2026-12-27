import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Derivation } from '@wildflowerhealthio/derivation-core'
import { useRunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data } from 'effect'

import { type GenerateOutcome, generatePlan } from './generate-plan.ts'
import { type DerivationRead, readDerivation } from './read-derivation.ts'

/**
 * Whether a reading's plan may be written.
 *
 * - `Offered`: `generate` writes the plan, reads again whether it lands,
 *   stops or crashes, and answers what it wrote once the new reading is in.
 * - `SourcesNotWhole`: some entries a source search found did not decode as
 *   a FHIR resource at all. Each may be a source, so the plan may lack what
 *   they say, and writing it could shorten a value or withdraw it. Stored
 *   entries that do not decode withhold nothing: the rule writes their
 *   values again under the same ids.
 */
type GenerateOffer = Data.TaggedEnum<{
  Offered: { readonly generate: () => Promise<GenerateOutcome> }
  SourcesNotWhole: { readonly undecodedSourceEntryCount: number }
}>

const GenerateOffer = Data.taggedEnum<GenerateOffer>()
const { Offered: offered, SourcesNotWhole: sourcesNotWhole } = GenerateOffer

/**
 * Where one rule's reading of one patient's record stands.
 *
 * - `Reading`: the pages are still arriving.
 * - `Unreadable`: a page failed, so there is no plan: a partial read would
 *   withdraw values whose sources it missed.
 * - `Read`: every page was read, and whether its plan may be written.
 */
type DerivationPlanReading = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Reading: Record<never, never>
  Unreadable: { readonly problem: unknown }
  Read: DerivationRead & { readonly generateOffer: GenerateOffer }
}>

const DerivationPlanReading = Data.taggedEnum<DerivationPlanReading>()
const {
  Reading: readingInProgress,
  Unreadable: unreadableReading,
  Read: completeReading,
} = DerivationPlanReading

/**
 * Reads every page of `derivation`'s sources and of what it has stored for
 * `patientId` through the app's SMART client, and makes the plan.
 *
 * @remarks
 * The app's sign-in must grant reading every type the rule reads, and
 * writing `Observation`, `Provenance` and `Device`.
 */
const useDerivationPlan = <Source extends FhirResourceWithId>(
  derivation: Derivation.Type<Source>,
  patientId: string
): DerivationPlanReading => {
  const runSmart = useRunSmart()
  const queryClient = useQueryClient()
  const queryKey = ['derivation', derivation.canonical.href, derivation.version, patientId]
  const planQuery = useQuery({
    queryKey,
    queryFn: () => runSmart(readDerivation(derivation, patientId)),
  })

  if (planQuery.isPending) return readingInProgress()
  if (planQuery.isError) return unreadableReading({ problem: planQuery.error })
  const read = planQuery.data
  const { undecodedEntryCount: undecodedSourceEntryCount } = read.sources
  return completeReading({
    ...read,
    generateOffer:
      undecodedSourceEntryCount > 0
        ? sourcesNotWhole({ undecodedSourceEntryCount })
        : offered({
            generate: async () => {
              try {
                return await runSmart(generatePlan(derivation, read.plan))
              } finally {
                await queryClient.invalidateQueries({ queryKey })
              }
            },
          }),
  })
}

export { DerivationPlanReading, GenerateOffer, useDerivationPlan }
