/**
 * Derived data, as pure functions: a {@link Derivation} is a rule that works
 * {@link DerivedObservation}s out of a patient's record; a
 * {@link DerivationPlan} says which of them are new, updated, orphaned or
 * current against what is stored; a {@link Generation} is that plan as one
 * transaction, each write with its {@link DerivationProvenance}.
 * {@link SleepPerDay} is the first rule.
 *
 * SKETCH: signatures only, for agreeing the model. It does not compile.
 *
 * @packageDocumentation
 */
export * as Derivation from './derivation/derivation.ts'
export * as DerivedObservation from './derived-observation/derived-observation.ts'
export * as DerivationPlan from './derivation-plan/derivation-plan.ts'
export * as DerivationProvenance from './derivation-provenance/derivation-provenance.ts'
export * as Generation from './generation/generation.ts'
export * as SleepPerDay from './sleep-per-day/sleep-per-day.ts'
