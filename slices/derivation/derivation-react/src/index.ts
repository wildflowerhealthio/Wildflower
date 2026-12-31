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
 * - {@link useValueProvenance} and {@link useSavedBy} — for a page that
 *   shows one saved value: the Provenance Generate wrote beside it, and what
 *   its `device` names ({@link SavedBy}), each read on its own.
 * - {@link GENERATE_SAVING_LINE} and {@link RECORD_READING_AGAIN_LINE} — the
 *   notice's words while Generate saves, and while the record is read again
 *   and the plan in hand may be out of date, for a page to say them too;
 *   {@link noticeSaysStaleLine}, whether the notice is saying one of them,
 *   so a page beside it does not say it twice.
 * - {@link unreadStoredCountOf}, {@link unreadStoredAtCountOf} and
 *   {@link unreadEntriesOf} — how many entries among the values on the
 *   server could not be read and could be of a day, how many could be a
 *   value by its id, and the words for them: the counts and wording the
 *   notice and a page share.
 * - {@link relativeReferenceOf} — the one reading of a reference to a
 *   resource on the app's server: its type, id and version, relative or
 *   under the server's base, so a page compares references as this does.
 *
 * @packageDocumentation
 */
export { DerivationNotice, type DerivationNoticeProps } from './derivation-notice.tsx'
export { GenerateOutcome } from './generate-plan.ts'
export type { DerivationRead, EveryPageRead, SourcesRead, StoredRead } from './read-derivation.ts'
export { SavedBy } from './read-value-provenance.ts'
export { type RelativeReference, relativeReferenceOf } from './relative-reference.ts'
export {
  GENERATE_SAVING_LINE,
  noticeSaysStaleLine,
  RECORD_READING_AGAIN_LINE,
} from './stale-lines.ts'
export {
  DerivationPlanReading,
  GenerateOffer,
  GenerateProgress,
  useDerivationPlan,
} from './use-derivation-plan.ts'
export { unreadEntriesOf, unreadStoredAtCountOf, unreadStoredCountOf } from './unread-stored.ts'
export {
  SavedByReading,
  useSavedBy,
  useValueProvenance,
  ValueProvenanceReading,
} from './use-value-provenance.ts'
