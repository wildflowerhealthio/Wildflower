/** What a tick's change is worked out from. */
interface TickedPatients {
  /** Every listed patient's id, in the list's order. */
  readonly listedPatientIds: readonly string[]
  readonly tickedPatientIds: readonly string[]
  readonly fixedPatientIds: readonly string[]
}

/**
 * The ticked ids once `toggledPatientId`'s tick is reported changed: the
 * listed patients who are fixed, or were ticked and aren't the one toggled,
 * or weren't and are. A fixed patient stays ticked whoever is toggled.
 */
const tickedPatientIdsAfterToggle = (
  { listedPatientIds, tickedPatientIds, fixedPatientIds }: TickedPatients,
  toggledPatientId: string
): readonly string[] =>
  listedPatientIds.filter(
    (patientId) =>
      fixedPatientIds.includes(patientId) ||
      (patientId === toggledPatientId
        ? !tickedPatientIds.includes(patientId)
        : tickedPatientIds.includes(patientId))
  )

export { tickedPatientIdsAfterToggle }
export type { TickedPatients }
