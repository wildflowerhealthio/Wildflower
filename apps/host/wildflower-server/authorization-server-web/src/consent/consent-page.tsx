import { HttpApiError, HttpClientError } from '@effect/platform'
import { useMutation, useQuery } from '@tanstack/react-query'
import { AuthorizationServerHttpApiClient } from '@wildflowerhealthio/authorization-core/clients'
import { OAuthConsent } from '@wildflowerhealthio/authorization-core/http-api-definition'
import {
  consentListsPatients,
  oauthConsentMutationOptions,
  OAuthConsentCard,
  type AuthorizationRouterContext,
  type OAuthConsentMutation,
  type OAuthConsentResource,
  type OAuthConsentResult,
} from '@wildflowerhealthio/authorization-react'
import { ErrorBanner, PageLoading } from '@wildflowerhealthio/react-tundraish'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Effect, Match, Option, Schema } from 'effect'
import { useEffect, useState, type JSX } from 'react'

import { followableClientCallback } from '../client-callback.ts'
import { DecidedThenBack } from '../decided-then-back.tsx'
import { searchPatientsByIds } from '../patient-reads.ts'
import {
  mightYetSucceed,
  NAME_READ_RETRIES,
  useLaunchPatientNameRead,
} from '../use-launch-patient-name-read.ts'
import { usePatientSearch } from '../use-patient-search.ts'
import styles from './consent-page.module.css'

/** What the page says when reading the request failed some other way. */
const REQUEST_UNREADABLE =
  "Couldn't read this request. Approve it on the device running your server instead."

/** What the page says once a decision has no callback it can leave for. */
const UNEXPECTED_ANSWER = 'The authorization server returned an unexpected answer.'

/** What the page says when asking the server's owner failed. */
const OWNER_UNASKED =
  "Couldn't ask the server's owner. Approve it on the device running your server instead."

interface ConsentPageProps {
  /** The pending authorization request the page decides, read from its path. */
  readonly requestId: string
  /** The runner over the browser session (see `browserSessionRunner`). */
  readonly runAuthed: AuthorizationRouterContext.RunAuthed
  /** The wait page for the same request, `…/authorize/{id}/wait`. */
  readonly waitPage: URL
  /** Leave the page for `destination`, replacing it in the browser's history. */
  readonly leaveFor: (destination: URL) => void
  /**
   * In `then=back` mode (see `goBackOnceDecidedOf`), the step back out of the
   * page once the Owner has decided, in place of the client callback: the
   * browser that made the request finishes the flow from its wait page.
   * `None` leaves for the callback.
   */
  readonly goBackOnceDecided: Option.Option<() => void>
}

/** Where the page stands once the Owner has decided. */
type Exit =
  | { readonly kind: 'leaving' }
  /**
   * Settled in `then=back` mode, as `decision` (`elsewhere` when the read
   * found it no longer pending): the page steps back out through `goBack`
   * rather than leave for the callback.
   */
  | {
      readonly kind: 'done'
      readonly decision: 'approved' | 'denied' | 'elsewhere'
      readonly goBack: () => void
    }
  | { readonly kind: 'declined' }
  | { readonly kind: 'unexpected' }
  /** Asking the server's owner failed, so nobody was told. */
  | { readonly kind: 'owner-unasked' }

/** What reading the pending request answered. */
type ConsentLookup =
  | { readonly kind: 'decidable'; readonly consent: OAuthConsentResource }
  /** This browser's session can't decide the request here. */
  | { readonly kind: 'undecidable-here' }
  /** The request is no longer pending: decided elsewhere, or expired. */
  | { readonly kind: 'no-longer-pending' }

/**
 * Whether a failed consent read means this browser can't decide the request
 * here: it isn't signed in as the Owner (`401`), or its session can't read
 * consents (`403`).
 */
const isUndecidableHere = (error: unknown): boolean =>
  error instanceof HttpApiError.Unauthorized ||
  (error instanceof HttpClientError.ResponseError && error.response.status === 401) ||
  isInsufficientScopeBody(error)

/** The pending consent `requestId`, as a {@link ConsentLookup}. */
const lookUpConsent = (
  requestId: string
): Effect.Effect<ConsentLookup, unknown, AuthorizationServerHttpApiClient> =>
  Effect.flatMap(AuthorizationServerHttpApiClient, (client) =>
    client['oauth-consent'].GetOAuthConsent({ path: { id: requestId } })
  ).pipe(
    Effect.map((consent): ConsentLookup => ({ kind: 'decidable', consent })),
    Effect.catchIf(isUndecidableHere, () =>
      Effect.succeed<ConsentLookup>({ kind: 'undecidable-here' })
    ),
    Effect.catchIf(Schema.is(OAuthConsent.OAuthConsentNotFoundSchema), () =>
      Effect.succeed<ConsentLookup>({ kind: 'no-longer-pending' })
    )
  )

/**
 * Raise the pending request `requestId` for the server's Owner, so the host
 * notifies them. A request no longer pending needs no asking.
 */
const askOwner = (
  requestId: string
): Effect.Effect<void, unknown, AuthorizationServerHttpApiClient> =>
  Effect.flatMap(AuthorizationServerHttpApiClient, (client) =>
    client['oauth-consent'].AskOwnerOAuthConsent({ path: { id: requestId } })
  ).pipe(Effect.catchIf(Schema.is(OAuthConsent.OAuthConsentNotFoundSchema), () => Effect.void))

/**
 * The consent card on the authorization server's own origin, for the browser
 * signed in as the Owner: it reads the pending request, lets the Owner narrow
 * and decide it, and leaves for the client callback the decision's answer
 * carries, or, in `then=back` mode, says how the Owner decided and steps back
 * out of the page. A browser that can't decide the request here, or finds it no
 * longer pending, goes to the wait page instead, which follows the client
 * callback once the request is decided; in `then=back` mode a request no
 * longer pending says so and steps back out instead, since that callback is
 * not this browser's to follow. A browser whose session lacks an approval
 * scope this request takes (`missingApprovalScopes`) is offered "Ask the
 * server's owner" in place of Allow, which raises the request for the Owner
 * (so the host notifies them, `POST …/ask-owner`) and then leaves for the
 * wait page too; if the server can't be asked, the page says so.
 *
 * @remarks
 * Everything goes through `runAuthed` on the browser session: the
 * consent read and the decision through the authorization API, and the
 * patients through FHIR: the search through `GET /Patient`, so it lists
 * exactly the patients the Owner's token may read; the patient a launch
 * names through `GET /Patient/{id}`; and the patients the app's grant
 * already admits through one `GET /Patient?_id=…`.
 */
const ConsentPage = ({
  requestId,
  runAuthed,
  waitPage,
  leaveFor,
  goBackOnceDecided,
}: ConsentPageProps): JSX.Element => {
  const consentQuery = useQuery({
    queryKey: ['consent-page', 'oauth-consent', requestId],
    queryFn: () => runAuthed(lookUpConsent(requestId)),
    // The read is the page's first; a retry only delays the wait page.
    retry: false,
  })
  const consentMutation = useMutation(oauthConsentMutationOptions(runAuthed))
  const [exit, setExit] = useState<Exit | null>(null)
  const askOwnerMutation = useMutation({
    mutationFn: () => runAuthed(askOwner(requestId)),
    onSuccess: () => {
      leaveFor(waitPage)
    },
    onError: () => {
      setExit({ kind: 'owner-unasked' })
    },
  })

  // In `then=back` mode a request no longer pending is settled as far as
  // this page goes; otherwise the wait page takes over.
  const lookupKind = consentQuery.data?.kind
  const settledElsewhere: Exit | null =
    lookupKind === 'no-longer-pending' && Option.isSome(goBackOnceDecided)
      ? { kind: 'done', decision: 'elsewhere', goBack: goBackOnceDecided.value }
      : null
  const leavesForWaitPage =
    lookupKind === 'undecidable-here' ||
    (lookupKind === 'no-longer-pending' && Option.isNone(goBackOnceDecided))
  useEffect(() => {
    if (leavesForWaitPage) leaveFor(waitPage)
  }, [leavesForWaitPage, leaveFor, waitPage])

  // Step back out only once the decision is on screen, so a window the
  // browser refuses to close still says how it went.
  const shownExit = exit ?? settledElsewhere
  const done = shownExit?.kind === 'done'
  useEffect(() => {
    if (done && Option.isSome(goBackOnceDecided)) goBackOnceDecided.value()
  }, [done, goBackOnceDecided])

  const leaveWith = (result: OAuthConsentResult): void => {
    if (result.status !== 'error' && Option.isSome(goBackOnceDecided)) {
      setExit({ kind: 'done', decision: result.status, goBack: goBackOnceDecided.value })
      return
    }
    const redirect = result.status === 'error' ? undefined : result.redirect
    if (redirect === undefined) {
      setExit({ kind: result.status === 'denied' ? 'declined' : 'unexpected' })
      return
    }
    Option.match(followableClientCallback(redirect), {
      onNone: () => {
        setExit({ kind: 'unexpected' })
      },
      onSome: (callback) => {
        setExit({ kind: 'leaving' })
        leaveFor(callback)
      },
    })
  }

  if (shownExit !== null) return <ConsentExit exit={shownExit} />
  // Only the first read's failure: a failed refetch keeps the card, and with
  // it what the Owner has unticked.
  if (consentQuery.isLoadingError) {
    return <p className={styles['consent-page__message']}>{REQUEST_UNREADABLE}</p>
  }
  if (consentQuery.data?.kind !== 'decidable') {
    return <PageLoading message="Loading the request…" />
  }
  const { consent } = consentQuery.data
  return (
    <DecidableConsent
      key={consent.id}
      consent={consent}
      consentMutation={consentMutation}
      runAuthed={runAuthed}
      onDone={leaveWith}
      onAskOwner={() => {
        askOwnerMutation.mutate()
      }}
    />
  )
}

interface DecidableConsentProps {
  readonly consent: OAuthConsentResource
  readonly consentMutation: OAuthConsentMutation
  readonly runAuthed: AuthorizationRouterContext.RunAuthed
  readonly onDone: (result: OAuthConsentResult) => void
  /** Raise the request for the Owner, then leave for the wait page. */
  readonly onAskOwner: () => void
}

/**
 * The card for a consent this browser can decide. When the launch names the
 * patient, the card is given their name, read by id; and, when it can list
 * them (`consentListsPatients`), the server's patients, and those the app's
 * grant already admits, read by id in one search. A reader who can't allow
 * the request is shown no patient, so none is read.
 */
const DecidableConsent = ({
  consent,
  consentMutation,
  runAuthed,
  onDone,
  onAskOwner,
}: DecidableConsentProps): JSX.Element => {
  const { launchBoundPatient } = consent
  // The card shows a patient, listed or named, only to a reader who can
  // allow the request; for any other, no patient is read.
  const showsPatient = consent.missingApprovalScopes.length === 0
  const { patients, patientSearch } = usePatientSearch({
    runAuthed,
    enabled: showsPatient && consentListsPatients(consent),
  })
  const launchPatientName = useLaunchPatientNameRead({
    runAuthed,
    launchBoundPatient,
    enabled: showsPatient,
  })
  // The patients the app's grant already admits have rows on the card's
  // checklist whether or not the list above reaches them, so they are read
  // by id. Until that read lands, and if it fails, the card names them by id.
  // Like the list, it is read once for as long as the page is open, failed
  // or not: while it is out the card offers the sign-in for nobody, so a
  // read started again behind the Owner would take their pick off the card.
  const standingLimit = consent.standingPatientAccess?.patientLimit
  const alreadyAllowedIds = standingLimit?.kind === 'patients' ? standingLimit.ids : []
  const readsAlreadyAllowed =
    showsPatient && consentListsPatients(consent) && alreadyAllowedIds.length > 0
  const alreadyAllowedPatientsQuery = useQuery({
    queryKey: ['authorization-pages', 'patients-by-id', alreadyAllowedIds],
    queryFn: () => runAuthed(searchPatientsByIds(alreadyAllowedIds)),
    enabled: readsAlreadyAllowed,
    // As for the launch patient's name: a refusal or a body that doesn't
    // read would come back the same, and Allow waits on this read.
    retry: (failureCount, error) => failureCount < NAME_READ_RETRIES && mightYetSucceed(error),
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  return (
    <OAuthConsentCard
      consent={consent}
      consentMutation={consentMutation}
      patients={patients}
      patientSearch={patientSearch}
      launchPatientName={launchPatientName}
      alreadyAllowedPatients={{
        options: alreadyAllowedPatientsQuery.data ?? [],
        // Pending, not loading: a read paused while the browser is offline
        // hasn't answered, and the card takes an answer without a patient
        // to mean the server has no record of them it could read.
        loading: readsAlreadyAllowed && alreadyAllowedPatientsQuery.isPending,
        error: alreadyAllowedPatientsQuery.error,
      }}
      onDone={onDone}
      onAskOwner={onAskOwner}
    />
  )
}

/** What the page shows once the Owner has decided. */
const ConsentExit = ({ exit }: { readonly exit: Exit }): JSX.Element =>
  Match.value(exit).pipe(
    Match.discriminatorsExhaustive('kind')({
      leaving: () => <p className={styles['consent-page__message']}>Returning you to the app…</p>,
      done: ({ decision, goBack }) => <DecidedThenBack decision={decision} goBack={goBack} />,
      declined: () => <p className={styles['consent-page__message']}>The request was declined.</p>,
      unexpected: () => <ErrorBanner error={new Error(UNEXPECTED_ANSWER)} />,
      'owner-unasked': () => <p className={styles['consent-page__message']}>{OWNER_UNASKED}</p>,
    })
  )

export { ConsentPage }
export type { ConsentPageProps }
