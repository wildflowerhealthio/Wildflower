import { patientOptionLineOf, PatientRadioGroup } from '@wildflowerhealthio/patients-react'
import { Option } from 'effect'
import type { JSX } from 'react'

import {
  LaunchPatient,
  PatientBar,
  type LaunchPatientNameRead,
  type PatientNameSearch,
  type PatientOptionsState,
} from '../patient-bar/index.ts'
import { PatientAccessWideningWarning } from './patient-access-widening-warning.tsx'
import type { PatientAccessWidening } from './patient-access-widening.ts'
import { PatientLimitChoice } from './patient-limit-choice.tsx'
import type { ApprovalPatients } from './use-approval-patients.ts'
import styles from './approval-patients-section.module.css'

interface ApprovalPatientsSectionProps {
  /** The app's display name. */
  readonly appName: string
  readonly approvalPatients: ApprovalPatients
  /** The patient the consent's launch names, or `null`. */
  readonly launchPatientId: string | null
  readonly launchPatientName: LaunchPatientNameRead
  /** The server's patients, as the card's composer reads them. */
  readonly patients: PatientOptionsState
  /** A name search beside the optional patient's picker. */
  readonly patientSearch?: PatientNameSearch
  /** What approving gives a patient beyond what the card names, if anything. */
  readonly patientAccessWidening: Option.Option<PatientAccessWidening>
  readonly wideningAcknowledged: boolean
  readonly onWideningAcknowledgeChange: (acknowledged: boolean) => void
  /** The card's own frame around each part. */
  readonly partClassName: string
}

/**
 * The part of the consent card that says and asks whom the approval is for:
 * the line naming the launch's patient; the patient limit, while the draft
 * grants a `patient/` scope, and under it the patient a sign-in is for when
 * no launch names them and the limit admits several; the patient bar, for an
 * optional patient; and the callout for access beyond what the approval
 * names.
 */
const ApprovalPatientsSection = ({
  appName,
  approvalPatients,
  launchPatientId,
  launchPatientName,
  patients,
  patientSearch,
  patientAccessWidening,
  wideningAcknowledged,
  onWideningAcknowledgeChange,
  partClassName,
}: ApprovalPatientsSectionProps): JSX.Element => (
  <>
    {launchPatientId === null ? null : (
      <LaunchPatient
        className={partClassName}
        patientId={launchPatientId}
        nameRead={launchPatientName}
      />
    )}
    {approvalPatients.asksForPatientLimit ? (
      <PatientLimitChoice
        className={partClassName}
        appName={appName}
        patients={{
          options: approvalPatients.checklistPatients,
          loading: patients.loading || approvalPatients.awaitsAlreadyAllowedRead,
          error: patients.error,
        }}
        value={approvalPatients.chosenPatientLimit}
        launchPatientId={launchPatientId}
        alreadyAllowedFor={approvalPatients.alreadyAllowedFor}
        alreadyAllowedNamesUnreadable={approvalPatients.alreadyAllowedNamesUnreadable}
        fixedPatientIds={approvalPatients.fixedPatientIds}
        unfoundPatientIds={approvalPatients.unfoundPatientIds}
        onChange={approvalPatients.choosePatientLimit}
      >
        {launchPatientId === null && approvalPatients.signInCandidates.length > 1 ? (
          <PatientRadioGroup
            legend="This sign-in is for"
            patients={approvalPatients.signInCandidates}
            value={approvalPatients.signInPatientId}
            onChange={approvalPatients.handlePatientChange}
          />
        ) : null}
        {/* With one candidate the sign-in is theirs without asking, so say so. */}
        {launchPatientId === null && approvalPatients.signInCandidates.length === 1
          ? approvalPatients.signInCandidates.map((patient) => (
              <p key={patient.id} className={styles['approval-patients-section__sign-in']}>
                This sign-in is for {patientOptionLineOf(patient)}
              </p>
            ))
          : null}
      </PatientLimitChoice>
    ) : null}
    {approvalPatients.offersOptionalPatient ? (
      <PatientBar
        className={partClassName}
        patients={{ ...patients, options: approvalPatients.pickablePatients }}
        patientSearch={patientSearch}
        value={approvalPatients.optionalPatientId}
        optional
        showsPatientMissing={false}
        onChange={approvalPatients.handlePatientChange}
      />
    ) : null}
    {patientAccessWidening.pipe(
      Option.map((widening) => (
        <PatientAccessWideningWarning
          key="patient-access-widening"
          appName={appName}
          namedPatients={[
            ...approvalPatients.checklistPatients,
            ...approvalPatients.pickablePatients,
          ]}
          widening={widening}
          acknowledged={wideningAcknowledged}
          onAcknowledgeChange={onWideningAcknowledgeChange}
        />
      )),
      Option.getOrNull
    )}
  </>
)

export { ApprovalPatientsSection }
export type { ApprovalPatientsSectionProps }
