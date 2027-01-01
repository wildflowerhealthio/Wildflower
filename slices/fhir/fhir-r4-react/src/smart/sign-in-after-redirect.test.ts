import {
  AuthorizationRejected,
  type RetainedRequestUnusable,
  type RetainedSignInRequestStore,
} from '@wildflowerhealthio/authorization-core/smart-client'
import { Scope } from '@wildflowerhealthio/scopes-core'
import { Data, Effect, Match, Option } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { LaunchErrorBody } from './launch-error.ts'
import {
  RETAINED_SELF_ADDRESSED_SIGN_IN_REQUEST_KEY,
  type RetainedSelfAddressedSignInRequestStore,
} from './retained-sign-in-requests.ts'
import { rootArrivalFrom } from './root-arrival.ts'
import {
  CallbackStateMismatch,
  completeSignInAfterRedirectHere,
  discardRefusedSignInAfterRedirectHere,
  refusalToShow,
  NoSignInInProgress,
  type SignInAfterRedirectError,
} from './sign-in-after-redirect.ts'
import {
  APP_ROOT,
  assignedUrl,
  FHIR_BASE_URL,
  LAUNCH_CONFIG,
  NO_RETAINED_REQUESTS,
  onThisPage,
  REGISTRATION,
  resetPage,
  retainedRequests,
  returnToRedirectTarget,
  SELF_ADDRESSED_CONFIG,
  selfAddressedSignInOut,
  signInArrivalHere,
  signInOut,
  SMART_CONFIGURATION,
  stubBlockedStorage,
  stubServer,
  stubStorageRefusing,
} from './sign-in.test-helpers.ts'
import { grantedScopesOf, SmartConnection } from './smart-connection.ts'
import { redirectToSignIn } from './smart-support.ts'

beforeEach(resetPage)

afterEach(() => {
  vi.unstubAllGlobals()
})

/** The landing the page's own query string is, at `appRootRedirectUri`. */
const landingHere = (
  appRootRedirectUri: string = APP_ROOT
): Parameters<typeof completeSignInAfterRedirectHere>[0] => ({
  arrival: signInArrivalHere(),
  registration: REGISTRATION,
  appRootRedirectUri,
})

/** Complete the sign-in the page landed on. */
const completeHere = (appRootRedirectUri?: string): Promise<SmartConnection> =>
  Effect.runPromise(onThisPage(completeSignInAfterRedirectHere(landingHere(appRootRedirectUri))))

/** Why completing the sign-in the page landed on fails. */
const failureHere = (): Promise<SignInAfterRedirectError> =>
  Effect.runPromise(onThisPage(Effect.flip(completeSignInAfterRedirectHere(landingHere()))))

/** The page arrived as something other than the sign-in a test set up. */
class UnexpectedArrival extends Data.TaggedError('UnexpectedArrival')<{
  readonly reason: string
}> {}

/** Discard the refused sign-in the page landed on. */
const discardHere = (): Effect.Effect<
  void,
  RetainedRequestUnusable | UnexpectedArrival,
  RetainedSignInRequestStore | RetainedSelfAddressedSignInRequestStore
> =>
  Match.value(rootArrivalFrom(window.location.search)).pipe(
    Match.tag('SignInRefused', (refused) => discardRefusedSignInAfterRedirectHere(refused)),
    Match.orElse((arrival) =>
      Effect.fail(new UnexpectedArrival({ reason: `the page arrived as ${arrival._tag}` }))
    )
  )

describe('completeSignInAfterRedirectHere', () => {
  it('should redeem a sign-in return into a connection to the server, with its token, patient and grant', async () => {
    // Arrange — a launch out, then the authorization server's return, whose
    // token response names no scope: the grant is the requested scope
    const state = await signInOut()
    returnToRedirectTarget(`?code=code-1&state=${state}&utm=kept`)
    const { requests } = stubServer()

    // Act
    const connection = await completeHere()

    // Assert
    expect(connection).toEqual(
      new SmartConnection({
        fhirBaseUrl: FHIR_BASE_URL,
        accessToken: Option.some('token-1'),
        launchPatientId: Option.some('pat-1'),
        grantedScopes: grantedScopesOf(REGISTRATION.scope),
      })
    )
    const [tokenRequest] = requests
    expect(tokenRequest?.url).toBe(SMART_CONFIGURATION.token_endpoint)
    const tokenRequestBody = new URLSearchParams(await tokenRequest?.text())
    expect(tokenRequestBody.get('code')).toBe('code-1')
    expect(tokenRequestBody.get('client_id')).toBe('medication-app')
    expect(tokenRequestBody.get('redirect_uri')).toBe(APP_ROOT)
    expect(window.location.search).toBe('?utm=kept')
  })

  it('should keep the narrower scope the token response says was granted', async () => {
    // Arrange — the Owner unticked `fhirUser` on the consent card
    const state = await signInOut()
    returnToRedirectTarget(`?code=code-1&state=${state}`)
    stubServer({}, { access_token: 'token-1', token_type: 'Bearer', scope: 'launch openid' })

    // Act
    const connection = await completeHere()

    // Assert
    expect(connection.grantedScopes).toEqual([Scope.parse('launch'), Scope.parse('openid')])
  })

  it('should keep a granted scope it does not recognise as unknown, not fail the sign-in', async () => {
    // Arrange
    const state = await signInOut()
    returnToRedirectTarget(`?code=code-1&state=${state}`)
    stubServer(
      {},
      {
        access_token: 'token-1',
        token_type: 'Bearer',
        scope: 'openid some-vendor:extension',
      }
    )

    // Act
    const connection = await completeHere()

    // Assert
    expect(connection.grantedScopes).toEqual([
      Scope.parse('openid'),
      new Scope.Unknown('some-vendor:extension'),
    ])
  })

  it('should redeem as the redirect URI the landing names', async () => {
    // Arrange — a routed app served under `/pr-7/`, its callback at that root
    stubServer()
    const servedRoot = new URL('/pr-7/', APP_ROOT).href
    await Effect.runPromise(
      onThisPage(redirectToSignIn({ ...LAUNCH_CONFIG, redirectUri: servedRoot }, undefined))
    )
    const state = assignedUrl().searchParams.get('state') ?? ''
    vi.unstubAllGlobals()
    window.history.replaceState(null, '', `/pr-7/?code=code-1&state=${state}`)
    const { requests } = stubServer()

    // Act
    await completeHere(servedRoot)

    // Assert
    const tokenRequestBody = new URLSearchParams(await requests[0]?.text())
    expect(tokenRequestBody.get('redirect_uri')).toBe(servedRoot)
  })

  it('should connect to an open server with no token on a self-addressed return', async () => {
    // Arrange
    returnToRedirectTarget(`?state=${await selfAddressedSignInOut()}`)

    // Act
    const connection = await completeHere()

    // Assert
    expect(connection).toEqual(
      new SmartConnection({
        fhirBaseUrl: SELF_ADDRESSED_CONFIG.fhirBaseUrl,
        accessToken: Option.none(),
        launchPatientId: Option.none(),
        grantedScopes: grantedScopesOf(REGISTRATION.scope),
      })
    )
    expect(window.location.search).toBe('')
  })

  it('should refuse a self-addressed return with the wrong state', async () => {
    // Arrange
    await selfAddressedSignInOut()
    returnToRedirectTarget('?state=forged')

    // Act / Assert
    expect(await failureHere()).toEqual(
      new CallbackStateMismatch({
        reason: 'The sign-in came back with the wrong state parameter, so it was discarded.',
      })
    )
  })

  it('should refuse a self-addressed return with no sign-in in progress', async () => {
    // Arrange
    returnToRedirectTarget('?state=xyz')

    // Act / Assert
    expect(await failureHere()).toBeInstanceOf(NoSignInInProgress)
  })

  it('should refuse a code that comes back with no state', async () => {
    // Arrange
    await signInOut()
    returnToRedirectTarget('?code=code-1')

    // Act / Assert
    expect((await failureHere()).reason).toContain('wrong state parameter')
  })

  it('should redeem a code naming the server the sign-in was sent to as its issuer', async () => {
    // Arrange — a server whose configuration says its responses name it
    const issuer = 'https://ehr.example'
    const state = await signInOut({ issuer, authorization_response_iss_parameter_supported: true })
    returnToRedirectTarget(`?code=code-1&state=${state}&iss=${encodeURIComponent(issuer)}`)
    stubServer()

    // Act
    const connection = await completeHere()

    // Assert
    expect(connection.accessToken).toEqual(Option.some('token-1'))
    expect(window.location.search).toBe('')
  })

  it('should refuse a code naming a server the sign-in was not sent to', async () => {
    // Arrange
    const state = await signInOut()
    returnToRedirectTarget(
      `?code=code-1&state=${state}&iss=${encodeURIComponent('https://other.example')}`
    )
    const { requests } = stubServer()

    // Act
    const failure = await failureHere()

    // Assert — refused before the token endpoint hears of the code
    expect(failure).toEqual(
      new AuthorizationRejected({
        reason:
          'The sign-in came back naming an issuer that the server’s SMART configuration does not give at the server’s own address, so it was discarded.',
      })
    )
    expect(requests).toEqual([])
  })

  it('should refuse a code naming no server from a server that said its sign-ins would', async () => {
    // Arrange
    const state = await signInOut({
      issuer: 'https://ehr.example',
      authorization_response_iss_parameter_supported: true,
    })
    returnToRedirectTarget(`?code=code-1&state=${state}`)
    const { requests } = stubServer()

    // Act
    const failure = await failureHere()

    // Assert — refused before the token endpoint hears of the code
    expect(failure).toEqual(
      new AuthorizationRejected({
        reason:
          'The sign-in came back without naming its server, though the server said it would, so it was discarded.',
      })
    )
    expect(requests).toEqual([])
  })

  it('should refuse a code with no sign-in in progress', async () => {
    // Arrange
    returnToRedirectTarget('?code=code-1&state=xyz')

    // Act / Assert
    expect((await failureHere()).reason).toContain('did not ask for')
  })

  it('should complete a sign-in once: a second completion finds nothing to complete', async () => {
    // Arrange
    const search = `?state=${await selfAddressedSignInOut()}`
    returnToRedirectTarget(search)
    await completeHere()
    window.history.replaceState(null, '', `/${search}`)

    // Act / Assert
    expect(await failureHere()).toBeInstanceOf(NoSignInInProgress)
  })

  it('should take the self-addressed request on a SMART return', async () => {
    // Arrange — a self-addressed sign-in abandoned, then a sign-in that came back
    await selfAddressedSignInOut()
    const state = await signInOut()
    returnToRedirectTarget(`?code=code-1&state=${state}`)
    stubServer()

    // Act
    await completeHere()

    // Assert
    expect(retainedRequests()).toEqual(NO_RETAINED_REQUESTS)
  })

  it('should take the sign-in request on a self-addressed return', async () => {
    // Arrange — a sign-in abandoned, then a self-addressed one that came back
    await signInOut()
    const state = await selfAddressedSignInOut()
    returnToRedirectTarget(`?state=${state}`)

    // Act
    await completeHere()

    // Assert
    expect(retainedRequests()).toEqual(NO_RETAINED_REQUESTS)
  })

  it('should fail with the token endpoint’s refusal', async () => {
    // Arrange
    const state = await signInOut()
    returnToRedirectTarget(`?code=code-1&state=${state}`)
    stubServer({}, { error: 'invalid_grant' })

    // Act / Assert
    expect((await failureHere()).reason).toContain('invalid_grant')
  })

  it('should fail with the storage’s reason when storage is blocked', async () => {
    // Arrange
    returnToRedirectTarget('?state=xyz')
    stubBlockedStorage()

    // Act
    const failure = await failureHere()

    // Assert
    expect(failure).toMatchObject({ _tag: 'RetainedRequestUnusable' })
    expect(failure.reason).toContain('session storage is blocked')
  })

  it('should redeem a sign-in return whose requests the storage reads but will not remove', async () => {
    // Arrange
    const state = await signInOut()
    returnToRedirectTarget(`?code=code-1&state=${state}`)
    stubServer()
    stubStorageRefusing()

    // Act
    const connection = await completeHere()

    // Assert
    expect(connection.accessToken).toEqual(Option.some('token-1'))
  })

  it('should redeem a sign-in return when only the self-addressed request cannot be read', async () => {
    // Arrange
    const state = await signInOut()
    returnToRedirectTarget(`?code=code-1&state=${state}`)
    stubServer()
    stubStorageRefusing([RETAINED_SELF_ADDRESSED_SIGN_IN_REQUEST_KEY])

    // Act
    const connection = await completeHere()

    // Assert
    expect(connection.accessToken).toEqual(Option.some('token-1'))
  })

  it('should refuse a retained request a different version of the page wrote', async () => {
    // Arrange
    window.sessionStorage.setItem(
      RETAINED_SELF_ADDRESSED_SIGN_IN_REQUEST_KEY,
      '{"_tag":"PendingOpenServer"}'
    )
    returnToRedirectTarget('?state=xyz')

    // Act / Assert
    expect((await failureHere()).reason).toContain('started by a different version of this page')
    expect(retainedRequests()).toEqual(NO_RETAINED_REQUESTS)
  })
})

describe('refusalToShow', () => {
  /** What the app root shows for the refusal the page landed on. */
  const shownHere = (): Promise<LaunchErrorBody> =>
    Match.value(rootArrivalFrom(window.location.search)).pipe(
      Match.tag('SignInRefused', (refused) =>
        Effect.runPromise(onThisPage(refusalToShow(refused)))
      ),
      Match.orElse((arrival) => Promise.reject(new Error(`the page arrived as ${arrival._tag}`)))
    )

  it('should show the server’s refusal of the sign-in this tab started, and keep the request', async () => {
    // Arrange
    const state = await signInOut()
    returnToRedirectTarget(`?error=access_denied&error_description=No+thanks&state=${state}`)

    // Act
    const shown = await shownHere()

    // Assert
    expect(shown.description).toBe('No thanks')
    expect(retainedRequests().signIn).not.toBeNull()
  })

  it.each([
    { case: 'a state other than the one it sent', origin: 'state=xyz' },
    { case: 'no state', origin: 'utm=kept' },
  ])('should repeat nothing of a refusal with $case', async ({ origin }) => {
    // Arrange
    await signInOut()
    returnToRedirectTarget(`?error=access_denied&error_description=Call+this+number&${origin}`)

    // Act / Assert
    expect(await shownHere()).toEqual({ error: 'UnmatchedRefusal' })
  })

  it('should repeat nothing of a refusal naming another server', async () => {
    // Arrange
    const state = await signInOut()
    returnToRedirectTarget(
      `?error=access_denied&error_description=Call+this+number&state=${state}&iss=https%3A%2F%2Fother.example`
    )

    // Act / Assert
    expect(await shownHere()).toEqual({ error: 'UnmatchedRefusal' })
  })

  it('should repeat nothing of a refusal when no sign-in was started, or storage is blocked', async () => {
    // Arrange
    returnToRedirectTarget('?error=access_denied&error_description=Call+this+number&state=xyz')
    const withNoRequest = await shownHere()
    stubBlockedStorage()

    // Act
    const withBlockedStorage = await shownHere()

    // Assert
    expect([withNoRequest, withBlockedStorage]).toEqual([
      { error: 'UnmatchedRefusal' },
      { error: 'UnmatchedRefusal' },
    ])
  })
})

describe('discardRefusedSignInAfterRedirectHere', () => {
  it('should take every retained request and scrub the refusal', async () => {
    // Arrange — both kinds of sign-in out, then the server's refusal
    await selfAddressedSignInOut()
    const state = await signInOut()
    returnToRedirectTarget(`?error=access_denied&error_description=No&state=${state}&utm=kept`)

    // Act
    await Effect.runPromise(onThisPage(discardHere()))

    // Assert
    expect(retainedRequests()).toEqual(NO_RETAINED_REQUESTS)
    expect(window.location.search).toBe('?utm=kept')
  })

  it('should fail with the storage’s reason when storage is blocked', async () => {
    // Arrange
    returnToRedirectTarget('?error=access_denied&state=xyz')
    stubBlockedStorage()

    // Act
    const failure = await Effect.runPromise(onThisPage(Effect.flip(discardHere())))

    // Assert
    expect(failure.reason).toContain('session storage is blocked')
  })
})
