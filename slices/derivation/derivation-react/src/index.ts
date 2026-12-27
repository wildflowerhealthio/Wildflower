/**
 * Derived data in a SMART app, over `derivation-core`.
 *
 * - {@link DerivationNotice} — what an app mounts with a rule and a patient:
 *   nothing while what is stored is current, otherwise the counts, what
 *   could not be read, and a Generate button.
 * - {@link useDerivationPlan} — the reading behind it, for a page that shows
 *   a rule value by value: every page of the rule's sources and of its stored
 *   values read through the app's SMART client, the plan, and `generate`.
 * - {@link DerivationRead} — what a reading holds: the plan, each made value
 *   with its sources as they were read, and what could not be read.
 * - {@link useValueProvenance} — for a page that shows one saved value: the
 *   Provenance Generate wrote beside it, and what its `device` names
 *   ({@link SavedBy}).
 *
 * @packageDocumentation
 */
export { DerivationNotice, type DerivationNoticeProps } from './derivation-notice.tsx'
export { GenerateOutcome } from './generate-plan.ts'
export type { DerivationRead, EveryPageRead } from './read-derivation.ts'
export { SavedBy, type ValueProvenance } from './read-value-provenance.ts'
export {
  DerivationPlanReading,
  GenerateOffer,
  GenerateProgress,
  useDerivationPlan,
} from './use-derivation-plan.ts'
export { useValueProvenance, ValueProvenanceReading } from './use-value-provenance.ts'
