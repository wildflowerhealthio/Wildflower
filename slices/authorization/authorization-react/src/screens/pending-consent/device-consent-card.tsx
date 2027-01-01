/**
 * The device-consent card: the request decided by its code at the device page, for
 * the Owner to approve or decline. Either the RFC 8628 request a device made, or a
 * browser pairing: a remote browser that wants to sign in to the server.
 *
 * The device-code consent is **expandable**: the owner edits the request through
 * the shared {@link ScopePicker} in `expandable` mode, so they can add scopes the
 * device didn't request (up to the client's `allowedScopes`) as well as prune
 * them. The submitted grant is whatever the draft serializes to. While a device's
 * draft grants a `patient/` scope, the card asks whose records it is for.
 *
 * Renders the design-system "device authorization" card; its skin lives in
 * `device-consent-card.module.css` (token-driven). The surrounding chrome
 * (the page shell and its `PageHeader`) is the caller's.
 */

import type { UseMutationResult } from '@tanstack/react-query'
import { Chip, ErrorBanner, Field, FieldDescription } from '@wildflowerhealthio/react-tundraish'
import { GrantDraft, ScopeRequest } from '@wildflowerhealthio/scopes-core'
import { ScopePicker } from '@wildflowerhealthio/scopes-react'
import { Match, Option } from 'effect'
import type { JSX } from 'react'
import { useMemo, useState } from 'react'

import type {
  DeviceConsent,
  DeviceConsentDecision,
  DeviceConsentResult,
} from '../../queries/index.ts'
import {
  approvalTakesPatient,
  PatientBar,
  useDraftPatient,
  type PatientNameSearch,
  type PatientOptionsState,
} from '../patient-bar/index.ts'
import styles from './device-consent-card.module.css'

/**
 * What the card sends the Owner's decision through: a device-consent mutation's
 * `mutate`, and its pending state and failure. The card only reads these, so
 * the surface composing it decides whose session the decision runs on.
 */
type DeviceConsentMutation = Pick<
  UseMutationResult<DeviceConsentResult, Error, DeviceConsentDecision>,
  'mutate' | 'isPending' | 'error'
>

interface DeviceConsentCardProps {
  readonly consent: DeviceConsent
  readonly consentMutation: DeviceConsentMutation
  /**
   * The patients the patient bar offers. Read by the composing surface, which
   * asks for them only when `deviceConsentAsksForPatient` says the bar can show.
   */
  readonly patients: PatientOptionsState
  /** A name search beside the patient picker. Absent ⇒ the picker lists `patients` alone. */
  readonly patientSearch?: PatientNameSearch
  /** Called with the server's answer once the Owner's decision is recorded. */
  readonly onDone: (result: DeviceConsentResult) => void
}

/**
 * The device-consent card. What sends the decision and what reads the patients
 * come from its composer: the authorization server's own device page, on the
 * browser session.
 */
const DeviceConsentCard = ({
  consent,
  consentMutation,
  patients: patientOptions,
  patientSearch,
  onDone,
}: DeviceConsentCardProps): JSX.Element => {
  // Expandable envelope: seed the sections from the starting scopes, but let the approver grant
  // anything within the allowed set.
  const request = useMemo(
    () =>
      ScopeRequest.expandable({
        requested: consent.startingScopes,
        available: consent.allowedScopes,
      }),
    [consent]
  )
  const [draft, setDraft] = useState(() => GrantDraft.fromScopes(consent.startingScopes, null))
  const [denied, setDenied] = useState(false)
  // Tracks the draft, not the request: turning the last `patient/` scope off
  // takes the patient bar away, and a patient already picked is not sent unless
  // the scope comes back. A browser
  // pairing binds no patient, whatever its scopes.
  const draftTakesPatient = consent.kind === 'device' && approvalTakesPatient(draft)
  const draftPatient = useDraftPatient({
    draft,
    setDraft,
    patientRequired: draftTakesPatient,
    listedPatients: patientOptions.options,
  })

  const submitting = consentMutation.isPending
  // A genuine mutation failure (a `403` shows the permission surface) takes
  // precedence over a stale "denied" flag; `ErrorBanner` renders whichever is set.
  const error = consentMutation.error ?? (denied ? 'Authorization request was denied.' : null)

  // The statement subject: the name the device or browser supplied, or the
  // registered client name when it supplied none.
  const subjectName = (consent.deviceName ?? '') || consent.clientName

  const handleApprove = (): void => {
    setDenied(false)
    if (draftPatient.patientMissing) {
      draftPatient.askForMissingPatient()
      return
    }
    consentMutation.mutate(
      {
        kind: 'approve',
        userCode: consent.userCode,
        approvedScopes: GrantDraft.serializeAll(draft),
        patient: draftTakesPatient ? draft.patient : null,
      },
      {
        onSuccess: (result) => {
          if (result.status === 'approved') {
            onDone(result)
          } else {
            setDenied(true)
          }
        },
      }
    )
  }

  const handleDecline = (): void => {
    setDenied(false)
    consentMutation.mutate(
      { kind: 'deny', userCode: consent.userCode },
      {
        onSuccess: (result) => {
          onDone(result)
        },
      }
    )
  }

  return (
    <>
      <p className={styles['intro']}>{introOf(consent)}</p>

      <Field label="Pairing code">
        <div className={styles['code-box']}>{consent.userCode}</div>
      </Field>

      <WhatAsks consent={consent} />

      {draftTakesPatient ? (
        <PatientBar
          ref={draftPatient.patientBarRef}
          className={styles['patient-bar']}
          patients={{ ...patientOptions, options: draftPatient.pickablePatients }}
          patientSearch={patientSearch}
          value={draft.patient}
          optional={false}
          showsPatientMissing={draftPatient.showsPatientMissing}
          onChange={draftPatient.handlePatientChange}
        />
      ) : null}

      <ScopePicker
        subjectName={subjectName}
        request={request}
        draft={draft}
        onDraftChange={setDraft}
        mode="expandable"
        phrasing="asking"
        // Pin the subject to all patients and hide the one-patient / all-patients selector: only
        // a device that asked for one patient's records gets a section for them, whose patient
        // the bar above picks.
        forcedSubject="system"
      />

      <p className={styles['footnote']}>{footnoteOf(consent)}</p>

      <ErrorBanner error={error} />

      <div className={styles['actions']}>
        <button
          type="button"
          className="button-2 outline accent-red"
          disabled={submitting}
          onClick={handleDecline}
        >
          Decline
        </button>
        <button
          type="button"
          className="button-2 filled"
          // A fully-pruned draft serializes to no scopes, which the backend treats as a deny —
          // block the approve action rather than let an empty grant submit as an accidental denial.
          disabled={submitting || !GrantDraft.hasScopes(draft)}
          onClick={handleApprove}
        >
          Approve
        </button>
      </div>
    </>
  )
}

/** The card's lead line: what asks, and for what. */
const introOf = (consent: DeviceConsent): string =>
  Match.value(consent.kind).pipe(
    Match.when('device', () => 'A new device is requesting access to your account.'),
    Match.when('browser', () => 'A browser wants to sign in to your server.'),
    Match.exhaustive
  )

/** The reassurance line above the decision. */
const footnoteOf = (consent: DeviceConsent): string =>
  Match.value(consent.kind).pipe(
    Match.when('device', () => 'Only approve devices you recognize.'),
    Match.when('browser', () => 'Only approve a browser you recognize. It signs in for 24 hours.'),
    Match.exhaustive
  )

/**
 * Who asks: for a device, its name (read only, when it named itself) and the
 * application it runs; for a browser, its name, marked remote, since a browser
 * pairs only from off the server's device.
 */
const WhatAsks = ({ consent }: { readonly consent: DeviceConsent }): JSX.Element =>
  Match.value(consent.kind).pipe(
    Match.when('device', () => (
      <>
        {Option.fromNullable(consent.deviceName).pipe(
          Option.map((deviceName) => (
            <Field key="device-name" label="Device name">
              <span className={styles['app-name']}>{deviceName}</span>
            </Field>
          )),
          Option.getOrNull
        )}
        <Field label="Application">
          <span className={styles['app-name']}>{consent.clientName}</span>
          <FieldDescription>
            <code>{consent.clientId}</code>
          </FieldDescription>
        </Field>
      </>
    )),
    Match.when('browser', () => (
      <Field label="Browser">
        <span className={styles['app-name']}>{consent.deviceName ?? consent.clientName}</span>{' '}
        <Chip>Remote</Chip>
      </Field>
    )),
    Match.exhaustive
  )

export { DeviceConsentCard }
export type { DeviceConsentCardProps, DeviceConsentMutation }
