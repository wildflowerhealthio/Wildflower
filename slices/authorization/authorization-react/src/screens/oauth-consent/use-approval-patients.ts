import { PatientLimit } from '@wildflowerhealthio/authorization-core/domain'
import type { PatientOption } from '@wildflowerhealthio/patients-react'
import type { GrantDraft } from '@wildflowerhealthio/scopes-core'
import { Array, Option, pipe } from 'effect'
import type { Dispatch, SetStateAction } from 'react'
import { useMemo, useState } from 'react'

import {
  approvalTakesPatient,
  grantsLaunchPatient,
  launchPatientOptionOf,
  useDraftPatient,
  type LaunchPatientNameRead,
} from '../patient-bar/index.ts'

/** Options for {@link useApprovalPatients}. */
interface UseApprovalPatientsOptions {
  readonly draft: GrantDraft.GrantDraft
  readonly setDraft: Dispatch<SetStateAction<GrantDraft.GrantDraft>>
  /** The patient the consent's launch names, or `null`. */
  readonly launchPatientId: string | null
  readonly launchPatientName: LaunchPatientNameRead
  /** The server's patients, as the card's composer lists them: all of them while the limit is asked for. */
  readonly listedPatients: readonly PatientOption[]
  /** The limit the app's standing grant already holds, or `null` when it has none. */
  readonly standingPatientLimit: PatientLimit.Type | null
}

/** Whom a consent card's approval is for, and what the card shows to choose them. */
interface ApprovalPatients {
  /**
   * Whether the card asks for a patient limit: the draft grants a `patient/`
   * scope, the only access a limit bounds.
   */
  readonly asksForPatientLimit: boolean
  /** The limit chosen on the card, which the approval sets while {@link asksForPatientLimit}. */
  readonly chosenPatientLimit: PatientLimit.Type
  readonly choosePatientLimit: (limit: PatientLimit.Type) => void
  /** The patients the limit's checklist offers, led by the launch's patient. */
  readonly checklistPatients: readonly PatientOption[]
  /**
   * The patients a sign-in no launch started can be for: the listed patients
   * the chosen limit admits.
   */
  readonly signInCandidates: readonly PatientOption[]
  /** The one of {@link signInCandidates} the sign-in is for: the only one, else the one picked. */
  readonly signInPatientId: string | null
  /**
   * Whether the card offers an optional patient: the draft grants
   * `launch/patient` and no `patient/` scope, and the launch names nobody.
   */
  readonly offersOptionalPatient: boolean
  /** The patients the optional patient is picked from. */
  readonly pickablePatients: readonly PatientOption[]
  /** The optional patient picked, or `null`. */
  readonly optionalPatientId: string | null
  /** Pick the patient a sign-in is for, or the optional patient. */
  readonly handlePatientChange: (patientId: string | null) => void
  /** The patient the approval's token is for, or `null` when it names nobody. */
  readonly approvalPatientId: string | null
  /** Whether the approval grants a `patient/` scope and still names nobody, so it can't be sent. */
  readonly approvalPatientMissing: boolean
  /**
   * What to do about {@link approvalPatientMissing}, or `null` when nothing
   * is missing or the limit's choice already says why nobody can be chosen.
   */
  readonly missingPatientNote: string | null
  /** The limit the approval sets. */
  readonly approvedLimit: PatientLimit.Type
  /**
   * Whether the app's `patient/` scopes may reach anybody but the approval's
   * patient, by the limit it approves or the one its grant already holds.
   */
  readonly reachesBeyondApprovalPatient: boolean
}

/**
 * Whom a consent card's approval is for: the patient limit it sets and the
 * one patient its token is for.
 *
 * @remarks
 * The token's patient is the launch's when the launch names one, whatever
 * the draft grants, since the server refuses an approval naming anybody else
 * (`LaunchPatientMismatch`). A sign-in no launch started, granting a
 * `patient/` scope, is for the only listed patient its limit admits, or the
 * one picked among them. With `launch/patient` alone it is the optional
 * patient, if one is picked. A draft granting neither names nobody: a
 * patient picked before pruning both is dropped.
 *
 * The limit is the chosen one while the draft grants a `patient/` scope.
 * Otherwise it bounds nothing the draft grants, and the server only asks
 * that it admit the token's patient, so it is that patient alone.
 */
const useApprovalPatients = ({
  draft,
  setDraft,
  launchPatientId,
  launchPatientName,
  listedPatients,
  standingPatientLimit,
}: UseApprovalPatientsOptions): ApprovalPatients => {
  const asksForPatientLimit = useMemo(() => approvalTakesPatient(draft), [draft])
  const offersOptionalPatient =
    launchPatientId === null && !asksForPatientLimit && grantsLaunchPatient(draft)
  const { pickablePatients, handlePatientChange } = useDraftPatient({
    draft,
    setDraft,
    // Allow waits for a missing patient, so nothing asks for one on approving.
    patientRequired: false,
    listedPatients,
  })
  const [chosenPatientLimit, setChosenPatientLimit] = useState<PatientLimit.Type>(() =>
    PatientLimit.onlyPatients(Array.fromNullable(launchPatientId))
  )

  // The launch's patient leads, as the server's list has them; where it
  // doesn't reach them, as their own read has them.
  const checklistPatients =
    launchPatientId === null
      ? listedPatients
      : [
          listedPatients.find((patient) => patient.id === launchPatientId) ??
            launchPatientOptionOf(launchPatientId, launchPatientName),
          ...listedPatients.filter((patient) => patient.id !== launchPatientId),
        ]
  const signInCandidates = listedPatients.filter((patient) =>
    PatientLimit.admits(chosenPatientLimit, patient.id)
  )
  const signInPatientId = pipe(
    signInCandidates.length === 1
      ? Array.head(signInCandidates)
      : Array.findFirst(signInCandidates, (patient) => patient.id === draft.patient),
    Option.map((patient) => patient.id),
    Option.getOrNull
  )
  const patientIdWithoutLaunch = asksForPatientLimit ? signInPatientId : draft.patient
  const approvalPatientId =
    launchPatientId ??
    (asksForPatientLimit || offersOptionalPatient ? patientIdWithoutLaunch : null)
  const limitOfApprovalPatient = PatientLimit.onlyPatients(Array.fromNullable(approvalPatientId))
  const approvedLimit = asksForPatientLimit ? chosenPatientLimit : limitOfApprovalPatient
  const approvalPatientMissing = asksForPatientLimit && approvalPatientId === null
  const missingPatientNoteWhenListed =
    signInCandidates.length === 0
      ? 'Tick at least one patient, or choose Anyone.'
      : 'Select the patient this sign-in is for.'

  return {
    asksForPatientLimit,
    chosenPatientLimit,
    choosePatientLimit: (limit) => {
      // Back on Specific patients nobody is ticked, so nobody is picked
      // either; and a pick goes with its patient's tick.
      const pickLeavesLimit = draft.patient !== null && !PatientLimit.admits(limit, draft.patient)
      if (chosenPatientLimit.kind === 'anyone' || pickLeavesLimit) handlePatientChange(null)
      setChosenPatientLimit(limit)
    },
    checklistPatients,
    signInCandidates,
    signInPatientId,
    offersOptionalPatient,
    pickablePatients,
    optionalPatientId: draft.patient,
    handlePatientChange,
    approvalPatientId,
    approvalPatientMissing,
    missingPatientNote:
      approvalPatientMissing && listedPatients.length > 0 ? missingPatientNoteWhenListed : null,
    approvedLimit,
    reachesBeyondApprovalPatient:
      asksForPatientLimit &&
      [approvedLimit, ...Array.fromNullable(standingPatientLimit)].some((heldLimit) =>
        PatientLimit.admitsSomeoneOutside(heldLimit, limitOfApprovalPatient)
      ),
  }
}

export { useApprovalPatients }
export type { ApprovalPatients, UseApprovalPatientsOptions }
