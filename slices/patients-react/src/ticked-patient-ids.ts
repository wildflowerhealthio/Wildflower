/** What a checklist's ticks are worked out from. */
interface TickedPatients {
  /** Every listed patient's id, in the list's order. */
  readonly listedPatientIds: readonly string[]
  /** The ids the reader has ticked. They may leave out a fixed patient. */
  readonly tickedPatientIds: readonly string[]
  /** The ids whose ticks are on whatever the reader ticked, and can't be taken off. */
  readonly fixedPatientIds: readonly string[]
}

/** Whether `patientId`'s tick is on: they are fixed, or the reader ticked them. */
const isPatientTicked = (
  {
    tickedPatientIds,
    fixedPatientIds,
  }: Pick<TickedPatients, 'tickedPatientIds' | 'fixedPatientIds'>,
  patientId: string
): boolean => fixedPatientIds.includes(patientId) || tickedPatientIds.includes(patientId)

/**
 * The ticked ids once `toggledPatientId`'s tick is reported changed: the
 * listed patients whose ticks are on, with the toggled one's turned over. A
 * fixed patient stays ticked whoever is toggled.
 */
const tickedPatientIdsAfterToggle = (
  ticked: TickedPatients,
  toggledPatientId: string
): readonly string[] =>
  ticked.listedPatientIds.filter((patientId) => {
    const turnsOver = patientId === toggledPatientId && !ticked.fixedPatientIds.includes(patientId)
    return turnsOver ? !isPatientTicked(ticked, patientId) : isPatientTicked(ticked, patientId)
  })

export { isPatientTicked, tickedPatientIdsAfterToggle }
