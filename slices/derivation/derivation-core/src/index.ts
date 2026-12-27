/**
 * Derived data, as pure functions: a {@link Derivation} is a rule that works
 * {@link DerivedObservation}s out of a patient's record, and a
 * {@link RuleDevice} is the rule at one version, as the `Device` that made
 * them. A {@link DerivationPlan} says which of them are new, updated,
 * orphaned or current against what is stored; a {@link Generation} is that
 * plan as one transaction Bundle, each write with its
 * {@link DerivationProvenance}. {@link SleepPerDay} is the first rule, its
 * days cut into a night and a daytime {@link SleepWindow} each.
 *
 * No DOM, no React and no clock of its own: reading the record and posting
 * the transaction are the caller's.
 *
 * @packageDocumentation
 */
export * as Derivation from './derivation/derivation.ts'
export * as DerivationPlan from './derivation-plan/derivation-plan.ts'
export * as DerivationProvenance from './derivation-provenance/derivation-provenance.ts'
export * as DerivedObservation from './derived-observation/derived-observation.ts'
export * as Generation from './generation/generation.ts'
export * as RuleDevice from './rule-device/rule-device.ts'
export * as SleepPerDay from './sleep-per-day/sleep-per-day.ts'
export * as SleepWindow from './sleep-per-day/sleep-window.ts'
