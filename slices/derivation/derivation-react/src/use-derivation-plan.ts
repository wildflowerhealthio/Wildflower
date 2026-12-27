import {
  hashKey,
  type QueryKey,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import type { Derivation, DerivationPlan } from '@wildflowerhealthio/derivation-core'
import { useRunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, Match } from 'effect'

import { type GenerateOutcome, generatePlan } from './generate-plan.ts'
import { type DerivationRead, readDerivation } from './read-derivation.ts'

/**
 * Whether a reading's plan may be written.
 *
 * - `Offered`: `generate` writes the plan, then reads again however it ends.
 *   What it did is the reading's {@link GenerateProgress}.
 * - `SourcesNotWhole`: some entries a source search found did not decode as
 *   a FHIR resource at all. Each may be a source, so the plan may lack what
 *   they say, and writing it could shorten a value or withdraw it. Stored
 *   entries that do not decode withhold nothing: the rule writes their
 *   values again under the same ids.
 */
type GenerateOffer = Data.TaggedEnum<{
  Offered: { readonly generate: () => void }
  SourcesNotWhole: { readonly undecodedSourceEntryCount: number }
}>

const GenerateOffer = Data.taggedEnum<GenerateOffer>()
const { Offered: offered, SourcesNotWhole: sourcesNotWhole } = GenerateOffer

/**
 * What the last Generate did, kept whatever the reading after it finds, so
 * a failed re-read never hides it.
 *
 * - `NotPressed`: Generate has not been pressed.
 * - `Saving`: it is writing, or reading again after writing.
 * - `Answered`: it ended with an outcome: every part written, or stopped at
 *   one that could not be confirmed.
 * - `Crashed`: it ended in a defect, so what it wrote is not known.
 */
type GenerateProgress = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NotPressed: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Saving: Record<never, never>
  Answered: { readonly outcome: GenerateOutcome }
  Crashed: { readonly problem: unknown }
}>

const GenerateProgress = Data.taggedEnum<GenerateProgress>()
const {
  NotPressed: notPressed,
  Saving: saving,
  Answered: answered,
  Crashed: crashed,
} = GenerateProgress

/**
 * Where one rule's reading of one patient's record stands.
 *
 * - `Reading`: the pages are still arriving.
 * - `Unreadable`: a page failed, so there is no plan: a partial read would
 *   withdraw values whose sources it missed. `readAgain` reads every page
 *   again.
 * - `Read`: every page was read, and whether its plan may be written.
 *
 * `Unreadable` and `Read` both carry what the last Generate did.
 */
type DerivationPlanReading = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Reading: Record<never, never>
  Unreadable: {
    readonly problem: unknown
    readonly readAgain: () => void
    readonly generateProgress: GenerateProgress
  }
  Read: DerivationRead & {
    readonly generateOffer: GenerateOffer
    readonly generateProgress: GenerateProgress
  }
}>

const DerivationPlanReading = Data.taggedEnum<DerivationPlanReading>()
const {
  Reading: readingInProgress,
  Unreadable: unreadableReading,
  Read: completeReading,
} = DerivationPlanReading

/**
 * A plan to write, and the reading it was made from: what Generate did is
 * that reading's alone, and it is that reading that is read again after.
 */
interface PlanOfReading {
  readonly readingKey: QueryKey
  readonly plan: DerivationPlan.Type
}

/**
 * Reads every page of `derivation`'s sources and of what it has stored for
 * `patientId` through the app's SMART client, and makes the plan.
 *
 * @remarks
 * The app's sign-in must grant reading every type the rule reads, and
 * writing `Observation`, `Provenance` and `Device`.
 *
 * What Generate did lives here, beside the reading, so every page that shows
 * the reading shows it too, and only for the rule, version and patient it
 * wrote for.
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
  const generation = useMutation({
    mutationFn: ({ plan }: PlanOfReading) => runSmart(generatePlan(derivation, plan)),
    onSettled: (_outcome, _problem, { readingKey }) =>
      queryClient.invalidateQueries({ queryKey: readingKey }),
  })

  const lastGenerateProgress = Match.value(generation).pipe(
    Match.discriminatorsExhaustive('status')({
      idle: (): GenerateProgress => notPressed(),
      pending: (): GenerateProgress => saving(),
      success: ({ data }): GenerateProgress => answered({ outcome: data }),
      error: ({ error }): GenerateProgress => crashed({ problem: error }),
    })
  )
  const generateProgress =
    generation.variables !== undefined &&
    hashKey(generation.variables.readingKey) === hashKey(queryKey)
      ? lastGenerateProgress
      : notPressed()

  if (planQuery.isPending) return readingInProgress()
  if (planQuery.isError) {
    return unreadableReading({
      problem: planQuery.error,
      readAgain: () => {
        void planQuery.refetch()
      },
      generateProgress,
    })
  }
  const read = planQuery.data
  const { undecodedEntryCount: undecodedSourceEntryCount } = read.sources
  return completeReading({
    ...read,
    generateOffer:
      undecodedSourceEntryCount > 0
        ? sourcesNotWhole({ undecodedSourceEntryCount })
        : offered({
            generate: () => {
              generation.mutate({ readingKey: queryKey, plan: read.plan })
            },
          }),
    generateProgress,
  })
}

export { DerivationPlanReading, GenerateOffer, GenerateProgress, useDerivationPlan }
