import { RadioGroup } from '@wildflowerhealthio/react-tundraish'
import { useId, type JSX } from 'react'

import { patientOptionLineOf, type PatientOption } from './patient-option.ts'

interface PatientRadioGroupProps {
  /** What the choice is of, shown above the radios and naming the group. */
  readonly legend: string
  readonly patients: readonly PatientOption[]
  /**
   * The chosen patient's id, or `null` when none is chosen (or "No patient"
   * is). An id `patients` doesn't list leaves every radio unchosen, "No
   * patient" too, so the page lists the chosen patient or clears the choice.
   */
  readonly value: string | null
  readonly onChange: (patientId: string) => void
  /**
   * Chooses no patient. Present ⇒ the radios lead with "No patient", which is
   * the one chosen while `value` is `null`. Absent ⇒ no radio is chosen while
   * `value` is `null`, and a patient has to be.
   */
  readonly onChooseNoPatient?: () => void
  readonly className?: string
}

/** The "No patient" radio's value: the empty string, which is no FHIR id. */
const NO_PATIENT_VALUE = ''

/**
 * A choice of one of `patients`, or of none where the page offers that: one
 * native radio per patient, under `legend`.
 */
const PatientRadioGroup = ({
  legend,
  patients,
  value,
  onChange,
  onChooseNoPatient,
  className,
}: PatientRadioGroupProps): JSX.Element => {
  const radioName = useId()
  return (
    <RadioGroup
      className={className}
      name={radioName}
      legend={legend}
      value={value ?? NO_PATIENT_VALUE}
      options={[
        ...(onChooseNoPatient === undefined
          ? []
          : [{ value: NO_PATIENT_VALUE, label: 'No patient' }]),
        ...patients.map((patient) => ({
          value: patient.id,
          label: patientOptionLineOf(patient),
        })),
      ]}
      onChange={(chosenValue) => {
        if (chosenValue === NO_PATIENT_VALUE) onChooseNoPatient?.()
        else onChange(chosenValue)
      }}
    />
  )
}

export { PatientRadioGroup }
export type { PatientRadioGroupProps }
