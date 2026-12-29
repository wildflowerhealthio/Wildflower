import {
  type Mutation,
  type QueryKey,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import type { Derivation, DerivationPlan } from '@wildflowerhealthio/derivation-core'
import { useRunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, Match, Option } from 'effect'

import { type GenerateOutcome, generatePlan } from './generate-plan.ts'
import { type DerivationRead, readDerivation } from './read-derivation.ts'

/**
 * Whether a reading's plan may be written.
 *
 * - `Offered`: `generate` writes the plan, then reads again however it ends.
 *   What it did is the reading's {@link GenerateProgress}. It starts nothing
 *   while a Generate for the same rule, version and patient is saving.
 * - `SourcesNotWhole`: some entries a source search found did not decode as
 *   a FHIR resource at all. Each may be a source, so the plan may lack what
 *   they say, and writing it could shorten a value or withdraw it. Stored
 *   entries that do not decode withhold nothing: the rule writes their
 *   values again under the same ids.
 * - `ReadingAgain`: the record is being read again, so the plan in hand may
 *   already be out of date: written now, it could say new what is stored.
 */
type GenerateOffer = Data.TaggedEnum<{
  Offered: { readonly generate: () => void }
  SourcesNotWhole: { readonly undecodedSourceEntryCount: number }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ReadingAgain: Record<never, never>
}>

const GenerateOffer = Data.taggedEnum<GenerateOffer>()
const {
  Offered: offered,
  SourcesNotWhole: sourcesNotWhole,
  ReadingAgain: readingAgain,
} = GenerateOffer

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
 *   again, and every read under the reading's key.
 * - `Read`: every page was read, and whether its plan may be written.
 *   `readAgain` reads every page again, and every read under the reading's
 *   key: a saved value's Provenance and Device ({@link derivationQueryKeyOf}).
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
    readonly readAgain: () => void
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
 * The query key of `derivation`'s reading of `patientId`'s record: a prefix
 * of every other read of what the rule saved for them, so Generate's read
 * again, which invalidates it, reads those again too.
 */
const derivationQueryKeyOf = <Source extends FhirResourceWithId>(
  derivation: Derivation.Type<Source>,
  patientId: string
): QueryKey => ['derivation', derivation.canonical.href, derivation.version, patientId]

/** The key every Generate for the reading under `readingKey` runs under. */
const generateKeyOf = (readingKey: QueryKey): QueryKey => ['derivation-generate', ...readingKey]

/** What a Generate in the mutation cache did, as a reading says it. */
const progressOf = ({ state }: Mutation<GenerateOutcome, Error, PlanOfReading>): GenerateProgress =>
  Match.value(state).pipe(
    Match.discriminatorsExhaustive('status')({
      idle: (): GenerateProgress => notPressed(),
      pending: (): GenerateProgress => saving(),
      success: ({ data }): GenerateProgress => answered({ outcome: data }),
      error: ({ error }): GenerateProgress => crashed({ problem: error }),
    })
  )

/**
 * Reads every page of `derivation`'s sources and of what it has stored for
 * `patientId` through the app's SMART client, and makes the plan.
 *
 * @remarks
 * The app's sign-in must grant reading every type the rule reads, and
 * writing `Observation`, `Provenance` and `Device`; a page that shows how a
 * value was saved (`useValueProvenance`, `useSavedBy`) reads `Provenance`
 * and `Device` too.
 *
 * Every Generate runs under a mutation key made from the reading's key, and
 * {@link GenerateProgress} is the latest such Generate in the `QueryClient`'s
 * mutation cache. So every mount of this hook on one `QueryClient` for the
 * same rule, version and patient says the same progress, a remount says it
 * too until the cache lets the mutation go (TanStack's `gcTime`), another
 * rule or patient says `NotPressed`, and `generate` starts nothing while a
 * Generate under that key is saving.
 */
const useDerivationPlan = <Source extends FhirResourceWithId>(
  derivation: Derivation.Type<Source>,
  patientId: string
): DerivationPlanReading => {
  const runSmart = useRunSmart()
  const queryClient = useQueryClient()
  const queryKey = derivationQueryKeyOf(derivation, patientId)
  const generateKey = generateKeyOf(queryKey)
  const planQuery = useQuery({
    queryKey,
    queryFn: () => runSmart(readDerivation(derivation, patientId)),
  })
  const generation = useMutation({
    mutationKey: generateKey,
    mutationFn: ({ plan }: PlanOfReading) => runSmart(generatePlan(derivation, plan)),
    // Generate settles once the plan is read again: what sits under the
    // reading's key (a saved value's Provenance and Device) is read again
    // too, without the write waiting on it.
    onSettled: (_outcome, _problem, { readingKey }) => {
      void queryClient.invalidateQueries({
        queryKey: readingKey,
        predicate: ({ queryKey: underKey }) => underKey.length > readingKey.length,
      })
      return queryClient.invalidateQueries({ queryKey: readingKey, exact: true })
    },
  })
  const progressUnderKey = useMutationState({
    filters: { mutationKey: generateKey, exact: true },
    select: progressOf,
  })
  const generateProgress = Option.getOrElse(Arr.last(progressUnderKey), () => notPressed())
  // Everything read under the reading's key, a saved value's Provenance and
  // Device too, is read again with it: one way to read again per page.
  const readAgain = (): void => {
    void queryClient.invalidateQueries({ queryKey })
  }

  if (planQuery.isPending) return readingInProgress()
  if (planQuery.isError) {
    return unreadableReading({ problem: planQuery.error, readAgain, generateProgress })
  }
  const read = planQuery.data
  const { undecodedEntryCount: undecodedSourceEntryCount } = read.sources
  const isSaving = GenerateProgress.$is('Saving')(generateProgress)
  const generateOfferNow = (): GenerateOffer => {
    if (planQuery.isFetching && !isSaving) return readingAgain()
    if (undecodedSourceEntryCount > 0) return sourcesNotWhole({ undecodedSourceEntryCount })
    return offered({
      generate: () => {
        if (queryClient.isMutating({ mutationKey: generateKey, exact: true }) > 0) return
        generation.mutate({ readingKey: queryKey, plan: read.plan })
      },
    })
  }
  return completeReading({
    ...read,
    readAgain,
    generateOffer: generateOfferNow(),
    generateProgress,
  })
}

export {
  DerivationPlanReading,
  derivationQueryKeyOf,
  GenerateOffer,
  GenerateProgress,
  useDerivationPlan,
}
