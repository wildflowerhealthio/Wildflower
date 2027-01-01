import { CheckboxGroup } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import { patientOptionLineOf, type PatientOption } from './patient-option.ts'

interface PatientChecklistProps {
  /** The checklist's accessible name. */
  readonly label: string
  readonly patients: readonly PatientOption[]
  /** The ticked patients' ids. */
  readonly value: readonly string[]
  /**
   * A patient whose tick is on and can't be taken off, whether or not `value`
   * holds them, or `null` when every tick is the reader's to change.
   */
  readonly fixedPatientId: string | null
  /**
   * Called with the ticked patients' ids after a tick changes: those of
   * `patients`, in their order, so the same ticks are always the same list.
   * The fixed patient is among them.
   */
  readonly onChange: (patientIds: readonly string[]) => void
  readonly className?: string
}

/**
 * A choice of any number of `patients`: one native checkbox per patient. It
 * hands back only patients it shows, so an id in `value` that `patients`
 * doesn't list is dropped at the next tick.
 */
const PatientChecklist = ({
  label,
  patients,
  value,
  fixedPatientId,
  onChange,
  className,
}: PatientChecklistProps): JSX.Element => {
  const isTicked = (patientId: string): boolean =>
    patientId === fixedPatientId || value.includes(patientId)
  return (
    <CheckboxGroup
      className={className}
      ariaLabel={label}
      items={patients.map((patient) => ({
        id: patient.id,
        label: patientOptionLineOf(patient),
        checked: isTicked(patient.id),
        locked: patient.id === fixedPatientId,
        disabled: false,
      }))}
      onToggle={(toggledId) => {
        onChange(
          patients
            .map((patient) => patient.id)
            .filter((patientId) =>
              patientId === toggledId ? !isTicked(patientId) : isTicked(patientId)
            )
        )
      }}
    />
  )
}

export { PatientChecklist }
export type { PatientChecklistProps }
