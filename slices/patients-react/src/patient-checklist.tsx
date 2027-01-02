import { CheckboxGroup } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import { patientOptionLineOf, type PatientOption } from './patient-option.ts'
import { isPatientTicked, tickedPatientIdsAfterToggle } from './ticked-patient-ids.ts'

interface PatientChecklistProps {
  /** The checklist's accessible name. */
  readonly label: string
  readonly patients: readonly PatientOption[]
  /** The ticked patients' ids. */
  readonly value: readonly string[]
  /**
   * The patients whose ticks are on and can't be taken off, whether or not
   * `value` holds them. Empty when every tick is the reader's to change. One
   * that `patients` doesn't list has no row, so the page lists every fixed
   * patient.
   */
  readonly fixedPatientIds: readonly string[]
  /** Why a fixed patient's tick can't be taken off, said on their row. */
  readonly fixedReasonOf?: (patientId: string) => string
  /**
   * Called with the ticked patients' ids after a tick changes: those of
   * `patients`, in their order, so the same ticks are always the same list.
   * The fixed patients that `patients` lists are among them.
   */
  readonly onChange: (patientIds: readonly string[]) => void
  readonly className?: string
}

/**
 * A choice of any number of `patients`: one native checkbox per patient. It
 * hands back only patients it shows, so an id in `value` that `patients`
 * doesn't list is dropped at the next tick: a page that reads patients in
 * pages lists every ticked and fixed patient before it offers the choice.
 */
const PatientChecklist = ({
  label,
  patients,
  value,
  fixedPatientIds,
  fixedReasonOf,
  onChange,
  className,
}: PatientChecklistProps): JSX.Element => {
  const isFixed = (patientId: string): boolean => fixedPatientIds.includes(patientId)
  return (
    <CheckboxGroup
      className={className}
      ariaLabel={label}
      items={patients.map((patient) => ({
        id: patient.id,
        label: patientOptionLineOf(patient),
        checked: isPatientTicked({ tickedPatientIds: value, fixedPatientIds }, patient.id),
        locked: isFixed(patient.id),
        disabled: false,
        reason: isFixed(patient.id) ? fixedReasonOf?.(patient.id) : undefined,
      }))}
      onToggle={(toggledId) => {
        onChange(
          tickedPatientIdsAfterToggle(
            {
              listedPatientIds: patients.map((patient) => patient.id),
              tickedPatientIds: value,
              fixedPatientIds,
            },
            toggledId
          )
        )
      }}
    />
  )
}

export { PatientChecklist }
export type { PatientChecklistProps }
