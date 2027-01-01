import type { UseMutationResult } from '@tanstack/react-query'
import { PatientLimit } from '@wildflowerhealthio/authorization-core/domain'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner, StatusBadge } from '@wildflowerhealthio/react-tundraish'
import { GrantDraft, ScopeRequest } from '@wildflowerhealthio/scopes-core'
import type { GrantDraft as GrantDraftModel } from '@wildflowerhealthio/scopes-core'
import { ScopePicker } from '@wildflowerhealthio/scopes-react'
import { Equal, Option } from 'effect'
import type { JSX } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'

import type {
  OAuthConsentDecision,
  OAuthConsentResource,
  OAuthConsentResult,
} from '../../queries/index.ts'
import {
  approvalTakesPatient,
  LaunchPatient,
  PatientBar,
  useDraftPatient,
  launchPatientNameOf,
  type LaunchPatientNameRead,
  type PatientNameSearch,
  type PatientOptionsState,
} from '../patient-bar/index.ts'
import { AppAvatar } from './app-avatar.tsx'
import { PatientAccessWideningWarning } from './patient-access-widening-warning.tsx'
import { makePatientAccessWidening } from './patient-access-widening.ts'
import type { PatientAccessWidening } from './patient-access-widening.ts'
import { RegistrationWarning } from './registration-warning.tsx'
import styles from '../../styles/consent-card.module.css'

/**
 * What the card sends the Owner's decision through: a consent mutation's
 * `mutate`, and its pending state and failure. The card only reads these, so
 * the surface composing it decides whose session the decision runs on.
 */
type OAuthConsentMutation = Pick<
  UseMutationResult<OAuthConsentResult, Error, OAuthConsentDecision>,
  'mutate' | 'isPending' | 'error'
>

interface OAuthConsentCardProps {
  readonly consent: OAuthConsentResource
  readonly consentMutation: OAuthConsentMutation
  /**
   * The patients the patient bar offers. Read by the composing surface, which
   * asks for them only when `consentAsksForPatient` says the bar can show and
   * the reader can allow the request.
   */
  readonly patients: PatientOptionsState
  /** A name search beside the patient picker. Absent ⇒ the picker lists `patients` alone. */
  readonly patientSearch?: PatientNameSearch
  /**
   * How far the composing surface has read the name of the patient the
   * consent's launch names (its `launchBoundPatient`). The card names that
   * patient in place of the patient bar, and approves for them alone. Unused
   * when the launch names nobody.
   */
  readonly launchPatientName: LaunchPatientNameRead
  readonly onDone: (result: OAuthConsentResult) => void
  /**
   * Hand the request to the server's Owner, for a reader whose token lacks
   * some of the consent's `missingApprovalScopes`: the card offers it in place
   * of Allow, and in place of Deny too when the reader can't decide the
   * request at all.
   */
  readonly onAskOwner: () => void
}

/** The host `redirectUri` sends the browser back to, or the raw string if it doesn't parse. */
const redirectHostOf = (redirectUri: string): string => {
  try {
    return new URL(redirectUri).host
  } catch {
    return redirectUri
  }
}

/** Why the card offers "Ask the server's owner" in place of Allow. */
const CANNOT_ALLOW = "This browser can't allow this app."

/**
 * The approval scope that decides a request at all, approving or denying it
 * (`authorization-server-rust`'s `consent_decider_scopes`): a reader missing it
 * can't deny either.
 */
const DECIDING_SCOPE = 'wildflower/AuthorizationRequest.u'

/**
 * The OAuth consent card: the app-identity header with where it sends the
 * browser back to, the patient bar (or, when the launch names the patient,
 * the line naming them), the shared {@link ScopePicker}
 * editing surface, and the approve/deny decision wiring. A reader lacking
 * some of the consent's `missingApprovalScopes` gets none of the patient bar,
 * registration warning or scope editing, and "Ask the server's owner" in place
 * of Allow, with no Deny when what it lacks includes deciding the request at
 * all. The scope editing
 * itself (statements ⇄ grid, exclusions, flags) is `scopes-react`'s; this card
 * owns the draft and the result routing. What sends the decision and what
 * reads the patients come from its composer: the authorization server's own
 * consent page, on the browser session.
 */
const OAuthConsentCard = ({
  consent,
  consentMutation,
  patients: patientOptions,
  patientSearch,
  launchPatientName,
  onDone,
  onAskOwner,
}: OAuthConsentCardProps): JSX.Element => {
  const request = useMemo(
    () => ScopeRequest.fromRequestedScopes({ optional: consent.scopes }),
    [consent]
  )

  // The app's display identity: the registered client name, with the raw
  // client_id demoted to a small mono line (and doubling as the fallback
  // subject when registration didn't carry a name).
  const appName = consent.clientName === '' ? consent.clientId : consent.clientName

  const launchPatientId = consent.launchBoundPatient
  // Deliberate behavior change: seed every *requested* scope as granted (not just the
  // pre-approved subset) — the user prunes rather than builds.
  const [draft, setDraft] = useState<GrantDraftModel.GrantDraft>(() =>
    GrantDraft.fromScopes(consent.scopes, launchPatientId)
  )
  const [resultError, setResultError] = useState<string | null>(null)
  // The trust-on-first-use acknowledgment: required before Approve is enabled
  // whenever `registration.status` is `new`/`changed`; irrelevant (and never
  // shown) for `registered`, so it always sends `false` in that case.
  const [registrationAcknowledged, setRegistrationAcknowledged] = useState(false)
  const registrationNeedsAcknowledgment = consent.registration.status !== 'registered'
  // A reader whose token lacks an approval scope (to decide the request, to
  // create the grant or write the client registration, or a resource scope
  // the request asks for) can't allow; the server would refuse it. One that
  // can't decide the request at all can't deny it either.
  const canAllow = consent.missingApprovalScopes.length === 0
  const canDeny = !consent.missingApprovalScopes.includes(DECIDING_SCOPE)

  // Whether approving the *current draft* still grants a FHIR patient-context scope.
  // The requirement to supply a launch patient tracks this, not the original
  // request: while any patient-context scope remains, a patient must be chosen —
  // so the picker offers no "No patient" escape hatch.
  const draftHasPatientContextScope = useMemo(() => approvalTakesPatient(draft), [draft])
  // Whether the current draft asks for a launch patient at all: a patient-context
  // scope, or `launch/patient`. With `launch/patient` alone the patient is
  // optional — the picker offers "No patient". If the user prunes both, the
  // picker disappears and no patient is sent.
  const draftHasPatientScope =
    draftHasPatientContextScope || draft.known.some((known) => known.name === 'launch/patient')
  // The patient the approval names: the launch's, whatever the draft grants,
  // since the server refuses an approval naming anybody else
  // (`LaunchPatientMismatch`). Otherwise only while the draft still grants a
  // patient-context scope or `launch/patient`; a patient chosen before pruning
  // both is dropped.
  const approvalPatient = launchPatientId ?? (draftHasPatientScope ? draft.patient : null)
  const draftPatient = useDraftPatient({
    draft,
    setDraft,
    // The launch's patient leaves nobody to pick, and no patient bar to ask on.
    patientRequired: draftHasPatientContextScope && launchPatientId === null,
    listedPatients: patientOptions.options,
  })
  // What the card calls the patient the approval names: the launch's as its
  // line does, else the one picked.
  const approvalPatientName =
    launchPatientId === null
      ? (draftPatient.pickablePatients.find((patient) => patient.id === approvalPatient)
          ?.displayName ?? 'this patient')
      : launchPatientNameOf(launchPatientId, launchPatientName)
  // What approving gives a patient beyond what the card names. The Owner
  // acknowledges it first; the server refuses the approval otherwise. Their
  // tick is for exactly what the callout said, so a change of patient or of
  // the added scopes takes another.
  // The card approves for one patient, so the limit it approves is that
  // patient alone; an approval naming nobody yet is shown no callout.
  const patientAccessWidening =
    approvalPatient === null
      ? Option.none<PatientAccessWidening>()
      : makePatientAccessWidening(consent, draft, PatientLimit.onlyPatient(approvalPatient))
  const [acknowledgedWidening, setAcknowledgedWidening] = useState<
    Option.Option<PatientAccessWidening>
  >(Option.none())
  const wideningAcknowledged =
    Option.isSome(patientAccessWidening) &&
    Equal.equals(patientAccessWidening, acknowledgedWidening)

  const errorRef = useRef<HTMLDivElement>(null)

  const submitting = consentMutation.isPending
  // A result message (a denial / result error) takes precedence over the raw
  // mutation error; `ErrorBanner` renders whichever is set. A `403
  // InsufficientScope` (approving a resource scope the approver's own token
  // doesn't cover) renders as the app's permission surface, which offers a
  // step-up sign-in that returns here to approve again.
  const error = resultError ?? consentMutation.error
  const hasError = resultError !== null || consentMutation.error !== null

  // The error banner sits at the top of the card, but the buttons that trigger
  // it are at the bottom — scroll it into view whenever an error appears *or
  // changes* (e.g. a mutation error replaced by a fresh denial message) so a
  // scrolled-down user sees why their approval/denial didn't go through. Keyed on
  // the rendered error identity, not a boolean, so a swap between two non-null
  // errors still re-scrolls.
  useEffect(() => {
    if (error !== null) {
      errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [error])

  const handleApprove = (): void => {
    setResultError(null)
    // A patient-context grant needs a launch patient — surface the miss beside
    // the patient bar instead of sending a patientless approval. This holds even
    // when there is no patient to pick (an empty or unreadable list): the way
    // forward then is to prune the patient-context scopes, not to approve without one.
    if (draftPatient.patientMissing) {
      draftPatient.askForMissingPatient()
      return
    }
    consentMutation.mutate(
      {
        kind: 'approve',
        id: consent.id,
        payload: {
          approvedScopes: GrantDraft.serializeAll(draft),
          patient: approvalPatient,
          patientLimit:
            approvalPatient === null
              ? PatientLimit.nobody
              : PatientLimit.onlyPatient(approvalPatient),
          // `registered` shows no checkbox and always sends `false`; the server
          // ignores the flag for that status anyway.
          acknowledgedRegistrationChange:
            registrationNeedsAcknowledgment && registrationAcknowledged,
          acknowledgedPatientAccessWidening: wideningAcknowledged,
        },
      },
      {
        // The server records an approval that keeps none of the requested
        // scopes as a denial. Either way the request is decided, so both leave
        // the card with the result, which carries the client's callback.
        onSuccess: (result) => {
          if (result.status === 'approved' || result.status === 'denied') {
            onDone(result)
          } else {
            setResultError(result.message)
          }
        },
      }
    )
  }

  const handleDecline = (): void => {
    setResultError(null)
    consentMutation.mutate(
      { kind: 'deny', id: consent.id },
      {
        onSuccess: (result) => {
          if (result.status === 'denied' || result.status === 'approved') {
            onDone(result)
          } else {
            setResultError(result.message)
          }
        },
      }
    )
  }

  return (
    <section className={styles['card']}>
      <header className={styles['header']}>
        <AppAvatar name={appName} redirectUri={consent.redirectUri} />
        <div className={styles['identity']}>
          <h2 className={styles['name']}>{appName}</h2>
          <p className={styles['subtitle']}>wants to connect to your health records</p>
          <code className={styles['client-id']}>{consent.clientId}</code>
          <p className={styles['redirect-host']}>
            Returns you to <code>{redirectHostOf(consent.redirectUri)}</code>
          </p>
        </div>
        <StatusBadge tone="info">Review request</StatusBadge>
      </header>

      {hasError ? (
        <div ref={errorRef} className={styles['result-error']}>
          <ErrorBanner error={error} />
        </div>
      ) : null}

      {/* A reader who can't allow gets none of the decision's controls: they
          only shape an approval it can't make. */}
      {canAllow && launchPatientId !== null ? (
        <LaunchPatient
          className={styles['patient-bar']}
          patientId={launchPatientId}
          nameRead={launchPatientName}
        />
      ) : null}
      {canAllow && launchPatientId === null && draftHasPatientScope ? (
        <PatientBar
          ref={draftPatient.patientBarRef}
          className={styles['patient-bar']}
          patients={{ ...patientOptions, options: draftPatient.pickablePatients }}
          patientSearch={patientSearch}
          value={draft.patient}
          optional={!draftHasPatientContextScope}
          showsPatientMissing={draftPatient.showsPatientMissing}
          onChange={draftPatient.handlePatientChange}
        />
      ) : null}

      {canAllow
        ? patientAccessWidening.pipe(
            Option.map((widening) => (
              <PatientAccessWideningWarning
                key="patient-access-widening"
                appName={appName}
                patientName={approvalPatientName}
                widening={widening}
                acknowledged={wideningAcknowledged}
                onAcknowledgeChange={(acknowledged) => {
                  setAcknowledgedWidening(acknowledged ? patientAccessWidening : Option.none())
                }}
              />
            )),
            Option.getOrNull
          )
        : null}

      {canAllow ? (
        <>
          <RegistrationWarning
            registration={consent.registration}
            clientId={consent.clientId}
            redirectUri={consent.redirectUri}
            acknowledged={registrationAcknowledged}
            onAcknowledgeChange={setRegistrationAcknowledged}
          />
          <ScopePicker
            subjectName={appName}
            request={request}
            draft={draft}
            onDraftChange={setDraft}
            // The callout above says the app's access isn't this patient's alone.
            reachesOtherPatients={Option.isSome(patientAccessWidening)}
          />
        </>
      ) : null}

      <div className={styles['footer']}>
        {canAllow ? null : (
          <p role="note" className={styles['ask-owner-reason']}>
            {CANNOT_ALLOW}
          </p>
        )}
        <div className={styles['buttons']}>
          {canDeny ? (
            <button
              type="button"
              className={cn('button-2 outline accent-red', styles['deny'])}
              disabled={submitting}
              onClick={handleDecline}
            >
              Deny
            </button>
          ) : null}
          {canAllow ? (
            <button
              type="button"
              className={cn('button-2 filled', styles['allow'])}
              // A fully-pruned draft serializes to no scopes, which the backend
              // treats as a deny — block the approve action rather than let an
              // empty grant submit as an accidental denial. A `new`/`changed`
              // registration additionally gates on the acknowledgment checkbox,
              // as does giving a patient more than the card names.
              disabled={
                submitting ||
                !GrantDraft.hasScopes(draft) ||
                (registrationNeedsAcknowledgment && !registrationAcknowledged) ||
                (Option.isSome(patientAccessWidening) && !wideningAcknowledged)
              }
              onClick={handleApprove}
            >
              Allow access
            </button>
          ) : (
            <button
              type="button"
              className={cn('button-2 filled', styles['allow'])}
              disabled={submitting}
              onClick={onAskOwner}
            >
              Ask the server's owner
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

export { OAuthConsentCard }
export type { OAuthConsentCardProps, OAuthConsentMutation }
