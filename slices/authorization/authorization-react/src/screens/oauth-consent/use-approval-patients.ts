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
  type PatientOptionsState,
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
  /**
   * The patients `standingPatientLimit` admits, as the card's composer reads
   * them by id: one the read found nobody for isn't among its options.
   */
  readonly alreadyAllowedPatients: PatientOptionsState
}

/** Whom a consent card's approval is for, and what the card shows to choose them. */
interface ApprovalPatients {
  /**
   * Whether the card asks for a patient limit: the draft grants a `patient/`
   * scope, the only access a limit bounds.
   */
  readonly asksForPatientLimit: boolean
  /**
   * The limit the card shows as chosen: whom the app may be opened for once
   * approved. It is {@link alreadyAllowedFor} and the launch's patient, as
   * the consent has them now, with what the Owner added on this card.
   */
  readonly chosenPatientLimit: PatientLimit.Type
  readonly choosePatientLimit: (limit: PatientLimit.Type) => void
  /** Whom the app's standing grant already allows it for; nobody when it has none. */
  readonly alreadyAllowedFor: PatientLimit.Type
  /**
   * The patients whose ticks can't be taken off: the launch's, whom the
   * approval's token is for, and those already allowed, since an approval
   * only adds to a limit.
   */
  readonly fixedPatientIds: readonly string[]
  /**
   * The patients the limit's checklist offers: the launch's patient, the
   * server's, then any already allowed that the server's list doesn't reach,
   * as read by id, or under their ids.
   */
  readonly checklistPatients: readonly PatientOption[]
  /**
   * The patients already allowed whom the server has no record of that this
   * session can read: the read by id answered without them. Their rows say
   * so, and no sign-in can be for them.
   */
  readonly unfoundPatientIds: readonly string[]
  /**
   * Whether a patient already allowed is shown under their id because the
   * read by id failed.
   */
  readonly alreadyAllowedNamesUnreadable: boolean
  /**
   * Whether a patient already allowed is still being read by id. Until that
   * read answers, the card offers the sign-in for nobody.
   */
  readonly awaitsAlreadyAllowedRead: boolean
  /**
   * The patients a sign-in no launch started can be for: the checklist's
   * patients the chosen limit admits, but for {@link unfoundPatientIds};
   * nobody while {@link awaitsAlreadyAllowedRead}.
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
  /** The optional patient picked, or `null`: only one {@link pickablePatients} names. */
  readonly optionalPatientId: string | null
  /** Pick the patient a sign-in is for, or the optional patient. */
  readonly handlePatientChange: (patientId: string | null) => void
  /** The patient the approval's token is for, or `null` when it names nobody. */
  readonly approvalPatientId: string | null
  /** Whether the approval grants a `patient/` scope and still names nobody, so it can't be sent. */
  readonly approvalPatientMissing: boolean
  /**
   * What to do about {@link approvalPatientMissing}, or `null` when nothing
   * is missing or the limit's choice already says why nobody can be chosen
   * yet.
   */
  readonly missingPatientNote: string | null
  /**
   * The limit the approval sends, which the server adds to the grant's: what
   * the Owner added to {@link alreadyAllowedFor}, and the approval's patient.
   */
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
 * one picked among them; never one already allowed whom the server didn't
 * find. With `launch/patient` alone it is the optional patient, if one is
 * picked and the patient bar names them. A draft granting neither names
 * nobody: a patient picked before pruning both is dropped.
 *
 * While the draft grants a `patient/` scope, the limit sent is what the
 * chosen one adds to the grant's, with the token's patient, whom the server
 * asks it to admit. Whoever the grant already allows stays allowed without
 * being sent, so what the approval gives beyond what it names is judged of
 * what the Owner added alone. Otherwise the limit bounds nothing the draft
 * grants, so it is the token's patient alone.
 *
 * The hook keeps only what the Owner chose on this card. Whom the grant
 * already allows and whom the launch names are read from the consent on each
 * render, so when the consent is read again without the grant (revoked in
 * another tab), its patients leave the chosen limit with it.
 */
const useApprovalPatients = ({
  draft,
  setDraft,
  launchPatientId,
  launchPatientName,
  listedPatients,
  standingPatientLimit,
  alreadyAllowedPatients,
}: UseApprovalPatientsOptions): ApprovalPatients => {
  const asksForPatientLimit = useMemo(() => approvalTakesPatient(draft), [draft])
  const offersOptionalPatient =
    launchPatientId === null && !asksForPatientLimit && grantsLaunchPatient(draft)
  const alreadyAllowedFor = standingPatientLimit ?? PatientLimit.nobody
  const fixedPatientIds = Array.dedupe([
    ...Array.fromNullable(launchPatientId),
    ...(alreadyAllowedFor.kind === 'patients' ? alreadyAllowedFor.ids : []),
  ])
  const [addedOnCard, setAddedOnCard] = useState<PatientLimit.Type>(PatientLimit.nobody)

  // A patient already allowed whom the server's list doesn't reach is named
  // by the read by id. One it doesn't name is still being read, unreadable
  // because that read failed, or unfound because it answered without them.
  const unlistedFixedIds = fixedPatientIds.filter(
    (patientId) =>
      patientId !== launchPatientId && !listedPatients.some((patient) => patient.id === patientId)
  )
  const unnamedPatientIds = unlistedFixedIds.filter(
    (patientId) => !alreadyAllowedPatients.options.some((patient) => patient.id === patientId)
  )
  const alreadyAllowedNamesUnreadable =
    alreadyAllowedPatients.error !== null && unnamedPatientIds.length > 0
  const unfoundPatientIds =
    alreadyAllowedPatients.loading || alreadyAllowedPatients.error !== null ? [] : unnamedPatientIds
  const awaitsAlreadyAllowedRead = alreadyAllowedPatients.loading && unnamedPatientIds.length > 0
  // The launch's patient leads, as the server's list has them; where it
  // doesn't reach them, as their own read has them. A patient already
  // allowed whom the list doesn't reach goes last, as read by id, or under
  // their id: until they are read, or saying the server didn't find them.
  const checklistPatients = [
    ...Array.fromNullable(launchPatientId).map(
      (patientId) =>
        listedPatients.find((patient) => patient.id === patientId) ??
        launchPatientOptionOf(patientId, launchPatientName)
    ),
    ...listedPatients.filter((patient) => patient.id !== launchPatientId),
    ...unlistedFixedIds.map(
      (patientId) =>
        alreadyAllowedPatients.options.find((patient) => patient.id === patientId) ?? {
          id: patientId,
          displayName: unfoundPatientIds.includes(patientId)
            ? `${patientId} (couldn't be found or read)`
            : patientId,
        }
    ),
  ]
  const { pickablePatients, handlePatientChange } = useDraftPatient({
    draft,
    setDraft,
    // Allow waits for a missing patient, so nothing asks for one on approving.
    patientRequired: false,
    // A sign-in can be picked for anybody on the checklist, so the patient
    // bar keeps naming that pick if the `patient/` scope is turned off.
    listedPatients: asksForPatientLimit ? checklistPatients : listedPatients,
  })
  const chosenPatientLimit =
    alreadyAllowedFor.kind === 'anyone' || addedOnCard.kind === 'anyone'
      ? PatientLimit.anyone
      : PatientLimit.onlyPatients(
          checklistPatients
            .map((patient) => patient.id)
            .filter(
              (patientId) =>
                fixedPatientIds.includes(patientId) || addedOnCard.ids.includes(patientId)
            )
        )
  // Whom the sign-in can be for isn't settled until the read by id has
  // answered: offering the others meanwhile would make the only one of them
  // the sign-in's patient unasked. Somebody it didn't find is never offered;
  // when it failed there is no telling, and the sign-in can be theirs by id.
  const signInCandidates = awaitsAlreadyAllowedRead
    ? []
    : checklistPatients.filter(
        (patient) =>
          PatientLimit.admits(chosenPatientLimit, patient.id) &&
          !unfoundPatientIds.includes(patient.id)
      )
  const signInPatientId = pipe(
    signInCandidates.length === 1
      ? Array.head(signInCandidates)
      : Array.findFirst(signInCandidates, (patient) => patient.id === draft.patient),
    Option.map((patient) => patient.id),
    Option.getOrNull
  )
  // As the optional patient a pick counts only while the patient bar names
  // it, so what Allow sends is what the bar shows.
  const optionalPatientId = pickablePatients.some((patient) => patient.id === draft.patient)
    ? draft.patient
    : null
  const patientIdWithoutLaunch = asksForPatientLimit ? signInPatientId : optionalPatientId
  const approvalPatientId =
    launchPatientId ??
    (asksForPatientLimit || offersOptionalPatient ? patientIdWithoutLaunch : null)
  const limitOfApprovalPatient = PatientLimit.onlyPatients(Array.fromNullable(approvalPatientId))
  const addedToAlreadyAllowed =
    chosenPatientLimit.kind === 'anyone'
      ? PatientLimit.anyone
      : PatientLimit.onlyPatients(
          chosenPatientLimit.ids.filter(
            (patientId) =>
              patientId === approvalPatientId || !PatientLimit.admits(alreadyAllowedFor, patientId)
          )
        )
  const limitWhileAsked =
    alreadyAllowedFor.kind === 'anyone' ? limitOfApprovalPatient : addedToAlreadyAllowed
  const approvedLimit = asksForPatientLimit ? limitWhileAsked : limitOfApprovalPatient
  const approvalPatientMissing = asksForPatientLimit && approvalPatientId === null
  const missingPatientNoteWhenListed =
    signInCandidates.length === 0
      ? 'Tick at least one patient, or choose Anyone.'
      : 'Select the patient this sign-in is for.'

  return {
    asksForPatientLimit,
    chosenPatientLimit,
    choosePatientLimit: (limit) => {
      // A pick goes with its patient's tick: back on Specific patients only
      // the fixed ticks are on, so a pick of anybody else is dropped.
      const pickLeavesLimit = draft.patient !== null && !PatientLimit.admits(limit, draft.patient)
      if (pickLeavesLimit) handlePatientChange(null)
      setAddedOnCard(
        limit.kind === 'anyone'
          ? PatientLimit.anyone
          : PatientLimit.onlyPatients(
              limit.ids.filter((patientId) => !fixedPatientIds.includes(patientId))
            )
      )
    },
    alreadyAllowedFor,
    fixedPatientIds,
    checklistPatients,
    unfoundPatientIds,
    alreadyAllowedNamesUnreadable,
    awaitsAlreadyAllowedRead,
    signInCandidates,
    signInPatientId,
    offersOptionalPatient,
    pickablePatients,
    optionalPatientId,
    handlePatientChange,
    approvalPatientId,
    approvalPatientMissing,
    missingPatientNote:
      approvalPatientMissing &&
      !awaitsAlreadyAllowedRead &&
      checklistPatients.some((patient) => !unfoundPatientIds.includes(patient.id))
        ? missingPatientNoteWhenListed
        : null,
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
