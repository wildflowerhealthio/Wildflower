/**
 * Canonical coding-system and extension URLs that more than one
 * source maps vendor data onto, defined once here so neither a source nor a
 * reader spells them, and the bases the shared Wildflower-minted URLs are built
 * from.
 *
 * @remarks
 * Every value here is part of the persisted wire format: a resource written
 * with one of these URLs is only found again by the same URL. Changing a value
 * orphans already-stored data, so treat this file as append-mostly.
 *
 * Every stored Wildflower URL no single package owns is defined here or built
 * from a base defined here: the extensions and code systems below, and the
 * canonical urls of definitional resources. A URL one package owns lives
 * with it and is exported from there for its readers: the system a source
 * keys its own ids under (`…/fhir/sid/<source>`), a source's
 * practitioner-name system, and `web-trace-core`'s codec systems.
 */

/**
 * Canadian national coding systems, as registered with HL7.
 *
 * @remarks
 * A source keeps its own vendor coding beside the canonical one (additive, not a
 * replacement), so a reader that already knows the vendor system still finds it.
 */
const CanadianCodingSystem = {
  /**
   * Health Canada's Drug Identification Number (DIN) — the 8-digit number
   * every drug product sold in Canada carries on its label. The `NamingSystem`
   * URI HL7 publishes for it.
   */
  Din: 'http://hl7.org/fhir/NamingSystem/ca-hc-din',
} as const

/**
 * HL7 v2 table 0203's identifier type codings, the `Identifier.type` that
 * says what kind of number an identifier is whatever `system` it is in.
 */
const IdentifierTypeCoding = {
  /**
   * An accession number (`ACSN`): the number a department assigns the order
   * it performs, the type FHIR's DICOM mapping gives a study's Accession
   * Number.
   */
  AccessionNumber: { system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'ACSN' },
} as const

/**
 * Base for every Wildflower-minted extension URL — the same
 * `https://wildflowerhealth.io/fhir/StructureDefinition` namespace
 * `web-trace-core`'s extensions live under. Stable identifiers, not resolvable
 * documents: nothing is served at these URLs today.
 */
const WILDFLOWER_EXTENSION_BASE = 'https://wildflowerhealth.io/fhir/StructureDefinition'

/**
 * Base for every Wildflower-minted code-system URL, beside
 * {@link WILDFLOWER_EXTENSION_BASE}. Stable identifiers, not resolvable
 * documents: nothing is served at these URLs today.
 */
const WILDFLOWER_CODE_SYSTEM_BASE = 'https://wildflowerhealth.io/fhir/CodeSystem'

/**
 * Wildflower-minted code systems, for concepts no published terminology names
 * the way a Wildflower feature needs.
 *
 * @remarks
 * Only the system URLs live here; the codes inside each system belong to the
 * feature that writes them.
 */
const WildflowerCodeSystem = {
  /**
   * Strength-training exercises (`squat`, `bench-press`, …): a stable slug per
   * exercise, with its display name as the coding's `display`.
   */
  Exercise: `${WILDFLOWER_CODE_SYSTEM_BASE}/exercise`,
  /**
   * How a set of an exercise was performed, as an `Observation.component.code`
   * on the set's `Observation`, beside its reps: `clean` with a `valueBoolean`
   * of `false` for a set whose reps were made but not with clean form. A set
   * with no such component was clean.
   */
  ExerciseForm: `${WILDFLOWER_CODE_SYSTEM_BASE}/exercise-form`,
  /**
   * How a measurement stands to the exercise it names, as an
   * `Observation.component.code` whose value is an {@link Exercise} concept:
   * `rest-after` for one taken resting after it, and `warm-up-for` for one
   * taken warming up before its first set. One taken during it is LOINC's own
   * `73985-4`, Exercise activity; LOINC has none for the rest or the warm-up.
   */
  ExerciseRelation: `${WILDFLOWER_CODE_SYSTEM_BASE}/exercise-relation`,
  /**
   * Which parameter of an exercise a strength-training
   * `ServiceRequest.orderDetail` or `PlanDefinition.action.code` concept
   * gives: the load, the sets, the reps. Each such concept carries its value
   * in a {@link WildflowerExtension.ExerciseParameterValue} extension.
   */
  ExerciseParameter: `${WILDFLOWER_CODE_SYSTEM_BASE}/exercise-parameter`,
  /**
   * Which Wildflower feature a resource belongs to (`strength-training`), as
   * a `ServiceRequest.category`, a `Procedure.category` or a
   * `PlanDefinition.topic` — so a feature's resources can be searched for
   * (`category=<system>|<code>`, `topic=<system>|<code>`) apart from every
   * other on the record.
   */
  Feature: `${WILDFLOWER_CODE_SYSTEM_BASE}/feature`,
  /**
   * Which day of a strength-training training plan definition a workout
   * `Procedure` performs, as its `code`: the day's label (`A`, `B`) as the
   * code and the display. A label names a day only within one training plan
   * definition, so its url is the `Procedure.instantiatesCanonical` beside it.
   */
  TrainingPlanDefinitionDay: `${WILDFLOWER_CODE_SYSTEM_BASE}/training-plan-definition-day`,
} as const

/**
 * Base for every canonical url a Wildflower-minted definitional resource
 * (`PlanDefinition.url`) carries, and that an instance names in
 * `instantiatesCanonical`. Stable identifiers, not resolvable documents.
 */
const WILDFLOWER_CANONICAL_BASE = 'https://wildflowerhealth.io/fhir'

/** Wildflower-minted extension URLs for values R4 has no conventional slot for. */
const WildflowerExtension = {
  /**
   * On `MedicationRequest.dispenseRequest`: the repeats (refills) still
   * available, as a `valueInteger`. R4 carries only the total
   * `numberOfRepeatsAllowed`, not how many remain.
   */
  RepeatsAvailable: `${WILDFLOWER_EXTENSION_BASE}/repeats-available`,
  /**
   * On a `Medication`: a human-readable description of the drug product,
   * richer than `code.text` (e.g. `"20 mg - Tablet"`), as a `valueString`. Its
   * natural home is the narrative; it rides this extension only when the
   * narrative already holds other content that must not be overwritten.
   */
  MedicationDescription: `${WILDFLOWER_EXTENSION_BASE}/medication-description`,
  /**
   * On a strength-training `PlanDefinition.action` for one exercise: how its
   * load progresses, as a complex extension — no `value[x]` of its own, one
   * nested sub-extension per rule parameter. The sub-extension names are
   * relative to this extension and belong to the feature that writes it.
   */
  LiftingProgression: `${WILDFLOWER_EXTENSION_BASE}/lifting-progression`,
  /**
   * On a `CodeableConcept` coded in
   * {@link WildflowerCodeSystem.ExerciseParameter} — a
   * `ServiceRequest.orderDetail` or `PlanDefinition.action.code` entry: the
   * exercise parameter's value, a `valueQuantity` for a load and a
   * `valueInteger` for sets or reps.
   */
  ExerciseParameterValue: `${WILDFLOWER_EXTENSION_BASE}/exercise-parameter-value`,
} as const

export {
  CanadianCodingSystem,
  IdentifierTypeCoding,
  WILDFLOWER_CANONICAL_BASE,
  WILDFLOWER_CODE_SYSTEM_BASE,
  WILDFLOWER_EXTENSION_BASE,
  WildflowerCodeSystem,
  WildflowerExtension,
}
