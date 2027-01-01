import type { GrantDraft } from '@wildflowerhealthio/scopes-core'
import type { PatientOption } from '@wildflowerhealthio/scopes-react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useRef, useState } from 'react'

/** Options for {@link useDraftPatient}. */
interface UseDraftPatientOptions {
  readonly draft: GrantDraft.GrantDraft
  readonly setDraft: Dispatch<SetStateAction<GrantDraft.GrantDraft>>
  /** Whether what `draft` grants can't be approved without a patient. */
  readonly patientRequired: boolean
  /** The patients the composer's last search lists. */
  readonly listedPatients: readonly PatientOption[]
}

/** What {@link useDraftPatient} gives a consent card. */
interface DraftPatient {
  /** The listed patients, led by the picked one once a later search leaves them out. */
  readonly pickablePatients: readonly PatientOption[]
  /** Whether the draft takes a patient and names none, so it can't be approved yet. */
  readonly patientMissing: boolean
  /** Whether the patient bar says to select a patient: once asked, until one is picked. */
  readonly showsPatientMissing: boolean
  /** Say on the patient bar that a patient is missing, and bring the bar into view. */
  readonly askForMissingPatient: () => void
  readonly handlePatientChange: (patientId: string | null) => void
  /** Goes on the `PatientBar`, for {@link DraftPatient.askForMissingPatient} to scroll to. */
  readonly patientBarRef: RefObject<HTMLDivElement | null>
}

/**
 * The patient a consent card's draft names: who can be picked, the pick, and
 * asking for the one still missing when the Owner approves without it.
 */
const useDraftPatient = ({
  draft,
  setDraft,
  patientRequired,
  listedPatients,
}: UseDraftPatientOptions): DraftPatient => {
  const patientBarRef = useRef<HTMLDivElement>(null)
  const [askedForPatient, setAskedForPatient] = useState(false)
  // Kept so the picker still names the picked patient once a later name search
  // no longer lists them.
  const [pickedPatient, setPickedPatient] = useState<PatientOption | null>(null)
  const pickablePatients =
    pickedPatient !== null &&
    pickedPatient.id === draft.patient &&
    !listedPatients.some((patient) => patient.id === pickedPatient.id)
      ? [pickedPatient, ...listedPatients]
      : listedPatients
  const patientMissing = patientRequired && draft.patient === null

  return {
    pickablePatients,
    patientMissing,
    showsPatientMissing: askedForPatient && patientMissing,
    askForMissingPatient: () => {
      setAskedForPatient(true)
      patientBarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    },
    handlePatientChange: (patientId) => {
      setAskedForPatient(false)
      setPickedPatient(pickablePatients.find((patient) => patient.id === patientId) ?? null)
      setDraft((previous) => ({ ...previous, patient: patientId }))
    },
    patientBarRef,
  }
}

export { useDraftPatient }
export type { DraftPatient, UseDraftPatientOptions }
