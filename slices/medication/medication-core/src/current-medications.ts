import { dedupeMedicationsByName } from './dedupe.ts'
import type { Medication } from './medication.ts'

/** The medications of one FHIR `MedicationRequest.status`, one per name, the most recent. */
const latestOfStatus = (
  medications: readonly Medication[],
  status: 'active' | 'completed'
): readonly Medication[] =>
  dedupeMedicationsByName(medications.filter((medication) => medication.status === status))

/**
 * The medications a patient currently takes: the `active` ones, duplicate
 * names collapsed to the most recent prescription
 * ({@link dedupeMedicationsByName}).
 *
 * @param medications - A patient's prescriptions, of any status
 */
const currentMedicationsOf = (medications: readonly Medication[]): readonly Medication[] =>
  latestOfStatus(medications, 'active')

/**
 * The medications a patient took and no longer takes: the `completed` ones,
 * duplicate names collapsed to the most recent prescription, less any name
 * among the {@link currentMedicationsOf | current} ones.
 *
 * @param medications - A patient's prescriptions, of any status
 */
const pastMedicationsOf = (medications: readonly Medication[]): readonly Medication[] => {
  const currentNames = new Set(
    currentMedicationsOf(medications).map((medication) => medication.displayName)
  )
  return latestOfStatus(medications, 'completed').filter(
    (medication) => !currentNames.has(medication.displayName)
  )
}

export { currentMedicationsOf, pastMedicationsOf }
