import { QueryClient } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import type { PatientOption } from '@wildflowerhealthio/patients-react'
import {
  ErrorBodyRendererContext,
  type ErrorBodyRenderer,
} from '@wildflowerhealthio/react-tundraish'
import { Grant, GrantDraft, ScopeRequest } from '@wildflowerhealthio/scopes-core'
import { FastCheck as fc } from 'effect'
import { type JSX, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

import type { OAuthConsentResource, OAuthConsentResult } from '../../queries/index.ts'
import { LaunchPatientNameRead } from '../patient-bar/index.ts'
import { consentListsPatients } from './consent-lists-patients.ts'
import { OAuthConsentCard, type OAuthConsentMutation } from './oauth-consent-card.tsx'

/**
 * `OAuthConsentCard` renders the scopes-react consent surface (plain-language
 * statements + the resource×interaction grid) over a `GrantDraft`, and submits
 * the *edited* grant. The tests drive the real card through the two seams its
 * composer fills:
 *
 *   - `consentMutation` — a spy `mutate` that records the approve/deny payload
 *     and drives `onSuccess` with a configurable result, so the tests can
 *     assert the exact `approvedScopes` the card emits.
 *   - `patients` — the server's patients, for the limit's checklist and the
 *     patient bar; empty by default, with per-test overrides via
 *     `patientOptions` / `patientsError`.
 *
 * A patient-context grant cannot be approved without a patient, so
 * {@link makeConsent}'s launch names one by default (`launchBoundPatient`) and
 * the tests about scope editing stay about scopes; the tests of a sign-in no
 * launch started begin from {@link unboundConsent}.
 */

type ApproveVars = {
  readonly kind: 'approve'
  readonly id: string
  readonly payload: { readonly approvedScopes: readonly string[]; readonly patient: string | null }
}
type DenyVars = { readonly kind: 'deny'; readonly id: string }
type MutateVars = ApproveVars | DenyVars
type MutateOptions = { readonly onSuccess?: (result: OAuthConsentResult) => void }

const mutate = vi.fn<(variables: MutateVars, options?: MutateOptions) => void>()

/** The stubbed `scrollIntoView` (jsdom has none); re-armed each test. */
let scrollIntoView = vi.fn()

/** The mutation's failure (what a rejected approve leaves on it), or `null`. */
let mutationError: Error | null = null

/**
 * The card's `consentMutation` over the {@link mutate} spy. The spy's
 * `onSuccess` takes the result alone, which is all the card reads; the rest of
 * TanStack's `onSuccess` arguments are filled in here.
 */
const stubConsentMutation = (error: Error | null): OAuthConsentMutation => ({
  mutate: (variables, options) => {
    mutate(variables, {
      onSuccess: (result) => {
        options?.onSuccess?.(result, variables, undefined, {
          client: new QueryClient(),
          meta: undefined,
        })
      },
    })
  },
  isPending: false,
  error,
})

/** The patients the composer lists. */
let patientOptions: readonly PatientOption[] = []
/** The patients the composer has read by id, of those the app is already allowed for. */
let alreadyAllowedPatients: readonly PatientOption[] = []
/** That read's failure, or `null` when it reads. */
let alreadyAllowedPatientsError: Error | null = null
/** Whether that read is still out. */
let alreadyAllowedPatientsLoading = false
/** Whether the patient list is still being read. */
let patientsLoading = false
/** The patient list's read failure, or `null` when it reads. */
let patientsError: Error | null = null
/** How far the composer has read the name of the patient a consent's launch names. */
let launchPatientName: LaunchPatientNameRead = LaunchPatientNameRead.Read({
  patient: { id: 'pat-launch', displayName: 'Jordan Lee' },
})

beforeEach(() => {
  mutationError = null
  patientOptions = []
  alreadyAllowedPatients = []
  alreadyAllowedPatientsError = null
  alreadyAllowedPatientsLoading = false
  patientsLoading = false
  patientsError = null
  launchPatientName = LaunchPatientNameRead.Read({
    patient: { id: 'pat-launch', displayName: 'Jordan Lee' },
  })
  // jsdom doesn't implement scrollIntoView; the card calls it to bring the error
  // banner / patient bar into view. Stub it so those code paths don't throw (and
  // so tests can assert the scroll-into-view happened).
  scrollIntoView = vi.fn()
  Element.prototype.scrollIntoView = scrollIntoView
  mutate.mockReset()
  // Default: the server records the decision the user asked for.
  mutate.mockImplementation((variables, options) => {
    options?.onSuccess?.(
      variables.kind === 'approve'
        ? { status: 'approved', redirect: 'https://app.example/cb?code=xyz' }
        : { status: 'denied' }
    )
  })
})

afterEach(() => {
  cleanup()
})

/** The `approvedScopes` recorded by the last approve call, or `undefined` if none. */
const lastApprovedScopes = (): readonly string[] | undefined => {
  for (let i = mutate.mock.calls.length - 1; i >= 0; i -= 1) {
    const variables = mutate.mock.calls[i]?.[0]
    if (variables?.kind === 'approve') return variables.payload.approvedScopes
  }
  return undefined
}

const consentFor = (scopes: readonly string[]): OAuthConsentResource => ({
  id: 'consent-1',
  clientId: 'fitbit-sync',
  clientName: 'Fitbit Sync',
  scopes,
  redirectUri: 'https://app.example/cb',
  preApprovedScopes: [],
  launchBoundPatient: null,
  registration: { status: 'registered' },
  missingApprovalScopes: [],
  standingPatientAccess: null,
})

describe('consentListsPatients', () => {
  test.each([
    [['launch/patient', 'openid'], null, true],
    [['patient/Observation.rs'], null, true],
    [['user/Observation.rs', 'openid'], null, false],
    [['openid', 'fhirUser'], null, false],
    [['patient/Observation.rs'], 'pat-launch', true],
    [['launch/patient', 'openid'], 'pat-launch', false],
  ])('%j, launched for %j → %s', (scopes, launchBoundPatient, expected) => {
    expect(consentListsPatients({ ...consentFor(scopes), launchBoundPatient })).toBe(expected)
  })
})

describe('OAuthConsentCard — patient search', () => {
  const renderCard = (
    patientSearch?: Parameters<typeof OAuthConsentCard>[0]['patientSearch']
  ): void => {
    render(
      <OAuthConsentCard
        consent={consentFor(['launch/patient', 'openid'])}
        consentMutation={{ mutate: vi.fn(), isPending: false, error: null }}
        patients={{ options: [], loading: false, error: null }}
        patientSearch={patientSearch}
        launchPatientName={LaunchPatientNameRead.Reading()}
        alreadyAllowedPatients={{ options: [], loading: false, error: null }}
        onDone={vi.fn()}
        onAskOwner={vi.fn()}
      />
    )
  }

  test('without a search the patient bar has the picker alone', () => {
    renderCard()

    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.getByRole('button', { name: /No patient/ })).toBeDefined()
  })

  test('the search field shows the name and hands each edit to its composer', async () => {
    const onNameChange = vi.fn<(name: string) => void>()
    renderCard({ name: 'Le', onNameChange })

    const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Find a patient' })
    expect(search.value).toBe('Le')
    await userEvent.setup({ delay: null }).type(search, 'e')

    expect(onNameChange).toHaveBeenLastCalledWith('Lee')
  })
})

describe('OAuthConsentCard — searching for a patient', () => {
  const jordan = { id: 'pat-1', displayName: 'Jordan Lee' }
  const sam = { id: 'pat-2', displayName: 'Sam Rivera' }

  const cardFor = (
    scopes: readonly string[],
    patients: readonly { readonly id: string; readonly displayName: string }[],
    name: string,
    onNameChange: (name: string) => void = vi.fn()
  ): JSX.Element => (
    <OAuthConsentCard
      consent={consentFor(scopes)}
      consentMutation={stubConsentMutation(null)}
      patients={{ options: patients, loading: false, error: null }}
      patientSearch={{ name, onNameChange }}
      launchPatientName={LaunchPatientNameRead.Reading()}
      alreadyAllowedPatients={{ options: [], loading: false, error: null }}
      onDone={vi.fn()}
      onAskOwner={vi.fn()}
    />
  )

  test('the picked patient stays named once a later search no longer lists them', async () => {
    const user = userEvent.setup({ delay: null })
    const { rerender } = render(cardFor(['launch/patient'], [jordan], 'Lee'))
    await user.click(screen.getByRole('button', { name: /No patient/ }))
    await user.click(screen.getByRole('option', { name: /Jordan Lee/ }))

    rerender(cardFor(['launch/patient'], [sam], 'Rivera'))

    expect(screen.getByRole('button', { name: /Jordan Lee/ })).toBeDefined()
  })

  test("bringing the patient limit back clears the name search, so the checklist is the server's patients", async () => {
    const user = userEvent.setup({ delay: null })
    const scopes = ['patient/Observation.r', 'launch/patient']
    const onNameChange = vi.fn<(name: string) => void>()
    const { rerender } = render(cardFor(scopes, [jordan, sam], '', onNameChange))
    await user.click(patientTick('Jordan Lee'))
    // With the patient/ scope off, the optional patient's search shows.
    await turnOffPatientAccess(user)
    rerender(cardFor(scopes, [sam], 'Sam', onNameChange))
    expect(onNameChange).not.toHaveBeenCalled()

    await user.click(screen.getByRole('checkbox', { name: /Read/ }))
    expect(onNameChange.mock.calls).toEqual([['']])
    rerender(cardFor(scopes, [jordan, sam], '', onNameChange))

    // Everybody the approval will name is on the card.
    expect(patientTick('Jordan Lee').checked).toBe(true)
    expect(patientTick('Sam Rivera').checked).toBe(false)
    expect(screen.queryByRole('note')).toBeNull()
    await user.click(allowButton())
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: 'pat-1', patientLimit: { kind: 'patients', ids: ['pat-1'] } },
    })
  })
})

describe('OAuthConsentCard — app identity', () => {
  test('the header names the app, demoting the client id to a mono line', () => {
    renderCard(makeConsent({ scopes: ['patient/Observation.r'], clientId: 'fitbit-sync' }), vi.fn())

    expect(screen.getByRole('heading', { name: 'Fitbit Sync' })).toBeDefined()
    expect(screen.getByText('fitbit-sync')).toBeDefined()
  })

  test('the header names the host the app sends the browser back to', () => {
    renderCard(
      makeConsent({
        scopes: ['patient/Observation.r'],
        redirectUri: 'https://sync.fitbit.example:8443/oauth/cb?x=1',
      }),
      vi.fn()
    )

    expect(screen.getByText('Returns you to', { exact: false }).textContent).toBe(
      'Returns you to sync.fitbit.example:8443'
    )
  })

  test('falls back to the client id as the subject when the name is empty', () => {
    renderCard(makeConsent({ scopes: ['patient/Observation.r'], clientName: '' }), vi.fn())

    expect(screen.getByRole('heading', { name: 'app.example' })).toBeDefined()
  })

  test('the app name subjects the statement lead-in (via ScopePicker)', () => {
    renderCard(makeConsent({ scopes: ['patient/Observation.r'] }), vi.fn())

    expect(screen.getByText('Fitbit Sync can')).toBeDefined()
  })
})

describe('OAuthConsentCard — seeding', () => {
  test('seeds every requested scope as granted, ignoring the pre-approved subset', async () => {
    // Arrange — pre-approval is a strict subset of the request; the form must ignore it.
    const scopes = ['patient/Observation.rs', 'patient/Condition.r', 'openid']
    const { user } = renderCard(
      makeConsent({ scopes, preApprovedScopes: ['patient/Condition.r'] }),
      vi.fn()
    )

    // Act — approve immediately, without touching anything.
    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    // Assert — the full requested set (canonicalized) is granted, not just the subset.
    expect(lastApprovedScopes()).toEqual(GrantDraft.serializeAll(GrantDraft.fromScopes(scopes)))
  })
})

describe('OAuthConsentCard — statement editing', () => {
  test('un-ticking one interaction drops it from the approved payload', async () => {
    // Arrange — a single Observation read/search statement.
    const { user } = renderCard(makeConsent({ scopes: ['patient/Observation.rs'] }), vi.fn())

    // Act — open the statement's picker and untick Read.
    await user.click(screen.getByRole('button', { name: /Read . Search/ }))
    await user.click(screen.getByRole('checkbox', { name: /Read/ }))
    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    // Assert — the grant is now search-only.
    expect(lastApprovedScopes()).toEqual(['patient/Observation.s'])
  })

  test('an out-of-envelope interaction renders disabled and cannot change the payload', async () => {
    // Arrange — only r/s were requested, so c/u/d are outside the envelope.
    const { user } = renderCard(makeConsent({ scopes: ['patient/Observation.rs'] }), vi.fn())
    await user.click(screen.getByRole('button', { name: /Read . Search/ }))

    // Assert — Create is disabled…
    const create = screen.getByRole<HTMLInputElement>('checkbox', { name: /Create/ })
    expect(create.disabled).toBe(true)

    // Act — clicking it does nothing…
    await user.click(create)
    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    // Assert — the payload is unchanged.
    expect(lastApprovedScopes()).toEqual(['patient/Observation.rs'])
  })
})

describe('OAuthConsentCard — flags', () => {
  test('a requested known flag toggles out of the payload', async () => {
    const { user } = renderCard(
      makeConsent({ scopes: ['patient/Observation.r', 'openid'] }),
      vi.fn()
    )

    // Sanity — openid is seeded in.
    await user.click(screen.getByRole('button', { name: 'Allow access' }))
    expect(lastApprovedScopes()).toContain('openid')

    // Act — toggle openid off (its plain-language row), then approve again.
    await user.click(screen.getByRole('switch', { name: /Confirm who you are/ }))
    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    // Assert — openid is gone, the resource scope remains.
    expect(lastApprovedScopes()).toEqual(['patient/Observation.r'])
  })

  test('a requested unknown scope round-trips through its own toggle', async () => {
    const { user } = renderCard(
      makeConsent({ scopes: ['patient/Observation.r', 'x-custom-scope'] }),
      vi.fn()
    )

    await user.click(screen.getByRole('switch', { name: /x-custom-scope/ }))
    await user.click(screen.getByRole('button', { name: 'Allow access' }))
    expect(lastApprovedScopes()).toEqual(['patient/Observation.r'])
  })

  // The server no longer filters scopes against a grammar, so `scopes` can carry
  // arbitrary strings with no established shape — neither the FHIR/Wildflower
  // resource grammar nor a known flag. `Grant.parse`'s total-parse fallback
  // (`UnknownScope`) and the picker's opaque-toggle row must handle these without
  // throwing or silently dropping them.
  test('unparseable scope strings render as opaque named toggles without throwing', async () => {
    let user!: ReturnType<typeof userEvent.setup>
    expect(() => {
      ;({ user } = renderCard(
        makeConsent({ scopes: ['patient/Observation.r', 'totally/unknown.thing', 'weird'] }),
        vi.fn()
      ))
    }).not.toThrow()

    expect(screen.getByRole('switch', { name: /totally\/unknown\.thing/ })).toBeDefined()
    expect(screen.getByRole('switch', { name: /weird/ })).toBeDefined()

    await user.click(screen.getByRole('button', { name: 'Allow access' }))
    expect(lastApprovedScopes()).toEqual(
      expect.arrayContaining(['patient/Observation.r', 'totally/unknown.thing', 'weird'])
    )
  })
})

describe('OAuthConsentCard — exclusions', () => {
  test('curated exclusion lines render without an action button', () => {
    renderCard(makeConsent({ scopes: ['patient/Observation.r'] }), vi.fn())

    // The informational line is present…
    expect(screen.getByText('Read or write other health record types')).toBeDefined()
    // …and carries no "+ Allow" / "Remove" affordance (`spec.md §8`).
    expect(screen.queryByRole('button', { name: '+ Allow' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
  })
})

describe('OAuthConsentCard — decision routing', () => {
  test('an approval passes the result through to onDone', async () => {
    const onDone = vi.fn()
    const { user } = renderCard(makeConsent({ scopes: ['patient/Observation.r'] }), onDone)

    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onDone).toHaveBeenCalledWith({
      status: 'approved',
      redirect: 'https://app.example/cb?code=xyz',
    })
  })

  test('a decline passes the denied result through to onDone', async () => {
    const onDone = vi.fn()
    const { user } = renderCard(makeConsent({ scopes: ['patient/Observation.r'] }), onDone)

    await user.click(screen.getByRole('button', { name: 'Deny' }))

    expect(onDone).toHaveBeenCalledWith({ status: 'denied' })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('an error result surfaces on the form and does not finish', async () => {
    mutate.mockImplementation((_variables, options) => {
      options?.onSuccess?.({ status: 'error', message: 'Something went wrong' })
    })
    const onDone = vi.fn()
    const { user } = renderCard(makeConsent({ scopes: ['patient/Observation.r'] }), onDone)

    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    // `ErrorBanner` prefixes an aria-hidden glyph + sr-only "Error:", so assert
    // the message is present rather than the exact textContent.
    expect((await screen.findByRole('alert')).textContent).toContain('Something went wrong')
    // The error banner sits above the form, so it's scrolled into view.
    expect(scrollIntoView).toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
  })

  test('an approver-scope 403 renders through the app error surface, offering the step-up', () => {
    // Arrange — the approve failed: the approver's token lacks a ticked scope.
    mutationError = Object.assign(new Error('InsufficientScope'), {
      error: 'InsufficientScope',
      missingScopes: ['patient/Condition.rs'],
    })
    const renderer = vi.fn((error: unknown) =>
      typeof error === 'object' && error !== null && 'missingScopes' in error ? (
        <button type="button">Request access</button>
      ) : null
    )

    // Act
    renderCard(makeConsent({ scopes: ['patient/Observation.r'] }), vi.fn(), renderer)

    // Assert — the decoded body reaches the app's renderer, which owns the step-up.
    expect(renderer).toHaveBeenCalledWith(mutationError)
    expect(screen.getByRole('button', { name: 'Request access' })).toBeTruthy()
  })

  test('an approval the server records as a denial passes the denied result to onDone', async () => {
    const denied = {
      status: 'denied' as const,
      redirect: 'https://app.example/cb?error=access_denied',
    }
    mutate.mockImplementation((_variables, options) => {
      options?.onSuccess?.(denied)
    })
    const onDone = vi.fn()
    const { user } = renderCard(makeConsent({ scopes: ['patient/Observation.r'] }), onDone)

    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    expect(onDone).toHaveBeenCalledWith(denied)
  })
})

describe('OAuthConsentCard — empty grant', () => {
  test('Allow is disabled once every requested scope is pruned', async () => {
    const { user } = renderCard(makeConsent({ scopes: ['openid'] }), vi.fn())
    const allow = (): HTMLButtonElement =>
      screen.getByRole<HTMLButtonElement>('button', { name: 'Allow access' })
    expect(allow().disabled).toBe(false)

    // Toggle the only scope (the openid flag) off — the draft is now empty, which
    // the backend treats as a deny, so the approve action is blocked outright.
    await user.click(screen.getByRole('switch', { name: /Confirm who you are/ }))

    expect(allow().disabled).toBe(true)
  })
})

describe("OAuthConsentCard — asking the server's owner", () => {
  test('a reader lacking an approval scope asks the owner in place of Allow, saying why above the buttons', async () => {
    const onAskOwner = vi.fn()
    const { user } = renderCard(
      makeConsent({
        scopes: ['system/Observation.r'],
        registration: { status: 'new' },
        missingApprovalScopes: ['wildflower/Client.c'],
      }),
      vi.fn(),
      null,
      onAskOwner
    )

    expect(screen.queryByRole('button', { name: 'Allow access' })).toBeNull()
    const reason = screen.getByText("This browser can't allow this app.")
    const askOwner = screen.getByRole('button', { name: "Ask the server's owner" })
    expect(reason.compareDocumentPosition(askOwner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await user.click(askOwner)
    expect(onAskOwner).toHaveBeenCalledOnce()
    expect(mutate).not.toHaveBeenCalled()
  })

  test('a reader lacking an approval scope gets none of the decision controls', () => {
    renderCard(
      makeConsent({
        scopes: ['patient/Observation.r'],
        registration: { status: 'new' },
        missingApprovalScopes: ['wildflower/Client.c'],
      }),
      vi.fn()
    )

    expect(screen.queryByText('This app has never been seen before')).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByText('Patient')).toBeNull()
  })

  test('a reader lacking nothing gets Allow and no reason', () => {
    renderCard(makeConsent({ scopes: ['system/Observation.r'] }), vi.fn())

    expect(screen.getByRole('button', { name: 'Allow access' })).toBeDefined()
    expect(screen.queryByRole('button', { name: "Ask the server's owner" })).toBeNull()
    expect(screen.queryByText("This browser can't allow this app.")).toBeNull()
  })

  test('a reader asking the owner can still deny', async () => {
    const onDone = vi.fn()
    const { user } = renderCard(
      makeConsent({
        scopes: ['system/Observation.r'],
        missingApprovalScopes: ['wildflower/Grant.c'],
      }),
      onDone
    )

    await user.click(screen.getByRole('button', { name: 'Deny' }))
    expect(mutate.mock.calls.at(-1)?.[0]).toEqual({ kind: 'deny', id: 'consent-1' })
    expect(onDone).toHaveBeenCalledWith({ status: 'denied' })
  })

  test("a reader that can't decide the request at all gets no Deny, only Ask the server's owner", () => {
    renderCard(
      makeConsent({
        scopes: ['system/Observation.r'],
        missingApprovalScopes: ['wildflower/AuthorizationRequest.u', 'wildflower/Grant.c'],
      }),
      vi.fn()
    )

    expect(screen.queryByRole('button', { name: 'Deny' })).toBeNull()
    expect(screen.getByRole('button', { name: "Ask the server's owner" })).toBeDefined()
  })
})

describe('OAuthConsentCard — registration warning', () => {
  test('a registered app shows no callout and no checkbox, and Approve works as before', async () => {
    const { user } = renderCard(
      makeConsent({ scopes: ['system/Observation.r'], registration: { status: 'registered' } }),
      vi.fn()
    )

    expect(screen.queryByRole('note')).toBeNull()
    expect(screen.queryByRole('checkbox', { name: /recognise/ })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Allow access' }))
    expect(lastApprovedScopes()).toEqual(['system/Observation.r'])
    const lastCall = mutate.mock.calls.at(-1)?.[0]
    expect(lastCall).toMatchObject({
      kind: 'approve',
      payload: { acknowledgedRegistrationChange: false },
    })
  })

  test('a new app names the client id and redirect address, and blocks Approve until acknowledged', async () => {
    const { user } = renderCard(
      makeConsent({
        scopes: ['system/Observation.r'],
        clientId: 'unknown-app.example',
        redirectUri: 'https://unknown-app.example/callback',
        registration: { status: 'new' },
      }),
      vi.fn()
    )

    const callout = within(screen.getByRole('note'))
    expect(callout.getByText('This app has never been seen before')).toBeDefined()
    expect(callout.getByText('unknown-app.example')).toBeDefined()
    expect(callout.getByText('https://unknown-app.example/callback')).toBeDefined()

    const allow = screen.getByRole<HTMLButtonElement>('button', { name: 'Allow access' })
    expect(allow.disabled).toBe(true)

    await user.click(screen.getByRole('checkbox', { name: /recognise this app/ }))
    expect(allow.disabled).toBe(false)

    await user.click(allow)
    const lastCall = mutate.mock.calls.at(-1)?.[0]
    expect(lastCall).toMatchObject({
      kind: 'approve',
      payload: { acknowledgedRegistrationChange: true },
    })
  })

  test('a changed redirect shows the new address once', () => {
    renderCard(
      makeConsent({
        scopes: ['system/Observation.r'],
        redirectUri: 'https://new-app.example/',
        registration: {
          status: 'changed',
          redirectUriIsNew: true,
          newScopes: [],
        },
      }),
      vi.fn()
    )

    const callout = within(screen.getByRole('note'))
    expect(callout.getByText("This app's request differs from its registration")).toBeDefined()
    const addresses = callout.getAllByText(/new-app\.example/)
    expect(addresses.map((address) => address.textContent)).toEqual(['https://new-app.example/'])
  })

  test('changed scopes render as a list, falling back to the raw string for a resource scope', () => {
    renderCard(
      makeConsent({
        scopes: ['system/Observation.r', 'openid'],
        registration: {
          status: 'changed',
          redirectUriIsNew: false,
          newScopes: ['system/Observation.r', 'openid'],
        },
      }),
      vi.fn()
    )

    // `openid` is a known flag with a plain-language label; the resource scope
    // has no single-line label outside the picker grid, so it falls back to raw.
    const callout = within(screen.getByRole('note'))
    expect(callout.getByText('Confirm who you are')).toBeDefined()
    expect(callout.getByText('system/Observation.r')).toBeDefined()
  })

  test('unticking the checkbox after approving re-disables Approve', async () => {
    const { user } = renderCard(
      makeConsent({ scopes: ['patient/Observation.r'], registration: { status: 'new' } }),
      vi.fn()
    )
    const checkbox = screen.getByRole('checkbox', { name: /recognise this app/ })
    const allow = screen.getByRole<HTMLButtonElement>('button', { name: 'Allow access' })

    await user.click(checkbox)
    expect(allow.disabled).toBe(false)

    await user.click(checkbox)
    expect(allow.disabled).toBe(true)
  })

  const newScopesArb = fc.uniqueArray(scopeStringArb, { minLength: 1, maxLength: 5 })

  test('every changed newScope appears in the callout', () => {
    fc.assert(
      fc.property(newScopesArb, (newScopes) => {
        const { unmount } = render(
          <OAuthConsentCard
            consent={makeConsent({
              scopes: newScopes,
              registration: { status: 'changed', redirectUriIsNew: false, newScopes },
            })}
            consentMutation={stubConsentMutation(null)}
            patients={{ options: [], loading: false, error: null }}
            launchPatientName={launchPatientName}
            alreadyAllowedPatients={{
              options: alreadyAllowedPatients,
              loading: false,
              error: alreadyAllowedPatientsError,
            }}
            onDone={vi.fn()}
            onAskOwner={vi.fn()}
          />
        )

        for (const scope of newScopes) {
          expect(screen.getAllByText(scope).length).toBeGreaterThan(0)
        }

        unmount()
      }),
      { numRuns: numRunsFor({ base: 20 }) }
    )
  })
})

describe('OAuthConsentCard — a sign-in no launch started', () => {
  const jordan = { id: 'pat-1', displayName: 'Jordan Lee' }
  const sam = { id: 'pat-2', displayName: 'Sam Rivera' }

  test('opens on Specific patients with nobody ticked, and waits for a tick', async () => {
    patientOptions = [jordan, sam]
    const { user } = renderCard(unboundConsent(['patient/Observation.r']), vi.fn())

    expect(limitRadio('Specific patients').checked).toBe(true)
    expect(patientTick('Jordan Lee').checked).toBe(false)
    expect(allowButton().disabled).toBe(true)
    expect(screen.getByRole('note').textContent).toBe(
      'Tick at least one patient, or choose Anyone.'
    )

    expect(screen.queryByText(/^This sign-in is for/)).toBeNull()
    await user.click(patientTick('Jordan Lee'))
    expect(screen.queryByRole('note')).toBeNull()
    expect(screen.getByText('This sign-in is for Jordan Lee')).toBeDefined()
    expect(allowButton().disabled).toBe(false)
    await user.click(allowButton())

    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: 'pat-1', patientLimit: { kind: 'patients', ids: ['pat-1'] } },
    })
  })

  test('with several ticked, it asks which one this sign-in is for, and sends them all', async () => {
    patientOptions = [jordan, sam]
    const { user } = renderCard(unboundConsent(['patient/Observation.r']), vi.fn())

    // Ticked out of the list's order: the limit is sent in the list's.
    await user.click(patientTick('Sam Rivera'))
    expect(signInChoice()).toBeNull()
    await user.click(patientTick('Jordan Lee'))
    expect(allowButton().disabled).toBe(true)
    expect(signInChoice()).not.toBeNull()
    expect(screen.getByRole('note').textContent).toBe('Select the patient this sign-in is for.')

    await pickSignInPatient(user, 'Sam Rivera')
    expect(screen.queryByRole('note')).toBeNull()
    await user.click(allowButton())

    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: 'pat-2', patientLimit: { kind: 'patients', ids: ['pat-1', 'pat-2'] } },
    })
  })

  test('unticking the patient the sign-in is for leaves it for the one still ticked', async () => {
    patientOptions = [jordan, sam]
    const { user } = renderCard(unboundConsent(['patient/Observation.r']), vi.fn())
    await user.click(patientTick('Jordan Lee'))
    await user.click(patientTick('Sam Rivera'))
    await pickSignInPatient(user, 'Sam Rivera')

    await user.click(patientTick('Sam Rivera'))
    await user.click(allowButton())

    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: 'pat-1', patientLimit: { kind: 'patients', ids: ['pat-1'] } },
    })
  })

  test('Anyone asks which patient this sign-in is for, and sends a limit of anyone', async () => {
    patientOptions = [jordan, sam]
    const { user } = renderCard(unboundConsent(['patient/Observation.r']), vi.fn())

    await user.click(limitRadio('Anyone'))
    expect(screen.queryByRole('group', { name: 'Specific patients' })).toBeNull()
    expect(allowButton().disabled).toBe(true)
    await pickSignInPatient(user, 'Jordan Lee')
    await user.click(allowButton())

    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: 'pat-1', patientLimit: { kind: 'anyone' } },
    })
  })

  test('Anyone on a server with one patient is for that patient', async () => {
    patientOptions = [jordan]
    const { user } = renderCard(unboundConsent(['patient/Observation.r']), vi.fn())

    await user.click(limitRadio('Anyone'))
    expect(signInChoice()).toBeNull()
    await user.click(allowButton())

    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: 'pat-1', patientLimit: { kind: 'anyone' } },
    })
  })

  test('going back to Specific patients after Anyone drops the ticks and the pick', async () => {
    patientOptions = [jordan, sam]
    const { user } = renderCard(unboundConsent(['patient/Observation.r']), vi.fn())
    await user.click(patientTick('Jordan Lee'))
    await user.click(patientTick('Sam Rivera'))
    await pickSignInPatient(user, 'Sam Rivera')

    await user.click(limitRadio('Anyone'))
    await user.click(limitRadio('Specific patients'))

    expect(patientTick('Jordan Lee').checked).toBe(false)
    expect(patientTick('Sam Rivera').checked).toBe(false)
    expect(screen.getByRole('note').textContent).toBe(
      'Tick at least one patient, or choose Anyone.'
    )
    await user.click(patientTick('Jordan Lee'))
    await user.click(patientTick('Sam Rivera'))
    expect(
      within(signInChoice() ?? document.body)
        .getAllByRole<HTMLInputElement>('radio')
        .map((radio) => radio.checked)
    ).toEqual([false, false])
    expect(allowButton().disabled).toBe(true)
  })

  test('a pick goes with its tick, and does not come back as the optional patient', async () => {
    patientOptions = [jordan, sam]
    const { user } = renderCard(
      unboundConsent(['patient/Observation.r', 'launch/patient']),
      vi.fn()
    )
    await user.click(patientTick('Jordan Lee'))
    await user.click(patientTick('Sam Rivera'))
    await pickSignInPatient(user, 'Sam Rivera')

    await user.click(patientTick('Sam Rivera'))
    await turnOffPatientAccess(user)

    expect(screen.getByRole('button', { name: /No patient/ })).toBeDefined()
    await user.click(allowButton())
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: null, patientLimit: { kind: 'patients', ids: [] } },
    })
  })

  test('while the patients are loading, it says so and waits', () => {
    patientsLoading = true
    renderCard(unboundConsent(['patient/Observation.r']), vi.fn())

    expect(screen.getByText('Loading patients…')).toBeDefined()
    expect(screen.queryByText(/no patients to choose from/)).toBeNull()
    expect(allowButton().disabled).toBe(true)
  })

  test.each([
    ['with launch/patient, the pick stays', ['patient/Observation.r', 'launch/patient'], 'pat-2'],
    ['with nothing that takes a patient, it is dropped', ['patient/Observation.r', 'openid'], null],
  ])(
    'pruning the patient/ scope after picking whom the sign-in is for: %s',
    async (_case, scopes, patient) => {
      patientOptions = [jordan, sam]
      const { user } = renderCard(unboundConsent(scopes), vi.fn())
      await user.click(patientTick('Jordan Lee'))
      await user.click(patientTick('Sam Rivera'))
      await pickSignInPatient(user, 'Sam Rivera')

      await turnOffPatientAccess(user)
      await user.click(allowButton())

      expect(screen.queryByRole('radio')).toBeNull()
      expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: 'approve',
        payload: {
          patient,
          patientLimit: { kind: 'patients', ids: patient === null ? [] : [patient] },
        },
      })
    }
  )

  test('pruning every patient scope hides the picker and drops the patient', async () => {
    // `launch/patient` plus a non-patient flag, with a patient picked.
    patientOptions = [jordan]
    const { user } = renderCard(unboundConsent(['launch/patient', 'openid']), vi.fn())
    await user.click(screen.getByRole('button', { name: /No patient/ }))
    await user.click(screen.getByRole('option', { name: /Jordan Lee/ }))

    // Prune `launch/patient`; `openid` remains.
    await user.click(screen.getByRole('switch', { name: /Open a specific patient/ }))

    // The picker is gone and approving sends no patient.
    expect(screen.queryByRole('button', { name: /Jordan Lee/ })).toBeNull()
    await user.click(allowButton())

    const lastCall = mutate.mock.calls.at(-1)?.[0]
    expect(lastCall).toMatchObject({ kind: 'approve', payload: { patient: null } })
    expect(lastApprovedScopes()).toEqual(['openid'])
  })

  test('a server with no patients says so, and a patient-context grant cannot be approved', () => {
    renderCard(unboundConsent(['patient/Observation.r']), vi.fn())

    // The empty list is explained rather than the choice vanishing.
    expect(
      screen.getByText(
        'This server has no patients to choose from. Turn off patient access below to allow the rest.'
      )
    ).toBeDefined()
    expect(allowButton().disabled).toBe(true)
  })

  test('a patient list that could not be read shows why, and blocks a patient-context grant', async () => {
    // The Patient search failed (a mis-addressed request, a 403, …).
    patientsError = new Error('Patient search returned 404')
    const { user } = renderCard(unboundConsent(['patient/Observation.r']), vi.fn())

    expect(screen.getAllByText(/Patient search returned 404/)).not.toHaveLength(0)
    expect(screen.getByText('Turn off patient access below to allow the rest.')).toBeDefined()
    // Anyone names nobody the sign-in could be for either.
    await user.click(limitRadio('Anyone'))
    expect(allowButton().disabled).toBe(true)
  })

  test('a patient-context scope an all-patients wildcard covers asks for no limit and no patient', async () => {
    patientOptions = [jordan]
    const { user } = renderCard(unboundConsent(['patient/Observation.r', 'system/*.r']), vi.fn())

    expect(screen.queryByRole('radio')).toBeNull()
    await user.click(allowButton())

    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { approvedScopes: ['system/*.r'], patient: null },
    })
  })

  test('launch/patient beside a covered patient-context scope offers an optional patient', () => {
    patientOptions = [jordan]
    renderCard(unboundConsent(['patient/Observation.r', 'system/*.r', 'launch/patient']), vi.fn())

    expect(screen.getByRole('button', { name: /No patient/ })).toBeDefined()
    expect(screen.queryByRole('radio')).toBeNull()
  })

  test('a patient-context scope alongside launch/patient asks for the limit, with no "No patient"', () => {
    patientOptions = [jordan]
    renderCard(unboundConsent(['patient/Observation.r', 'launch/patient']), vi.fn())

    expect(limitRadio('Specific patients').checked).toBe(true)
    expect(screen.queryByRole('button', { name: /No patient/ })).toBeNull()
    expect(allowButton().disabled).toBe(true)
  })

  test('pruning the patient-context scope leaves launch/patient with an optional patient', async () => {
    patientOptions = [jordan]
    const { user } = renderCard(
      unboundConsent(['patient/Observation.r', 'launch/patient']),
      vi.fn()
    )
    expect(allowButton().disabled).toBe(true)

    await turnOffPatientAccess(user)

    // The limit is no longer asked for, the picker offers "No patient", and
    // the approval goes out without one.
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.getByRole('button', { name: /No patient/ })).toBeDefined()
    await user.click(allowButton())
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: null, patientLimit: { kind: 'patients', ids: [] } },
    })
    expect(lastApprovedScopes()).toEqual(['launch/patient'])
  })
})

describe('OAuthConsentCard — access beyond what the approval names', () => {
  /** A standalone request from an app already allowed `patient/*.cruds` for Ada. */
  const consentWithAccessForAda = (): OAuthConsentResource =>
    makeConsent({
      scopes: ['patient/Observation.r'],
      launchBoundPatient: null,
      standingPatientAccess: {
        patientLimit: { kind: 'patients', ids: ['ada'] },
        scopes: ['patient/*.cruds'],
      },
    })

  beforeEach(() => {
    patientOptions = [
      { id: 'ada', displayName: 'Ada Lovelace' },
      { id: 'grace', displayName: 'Grace Hopper' },
    ]
  })

  test('the patient it already reaches is ticked, fixed and said to be allowed, with no callout', async () => {
    const { user } = renderCard(consentWithAccessForAda(), vi.fn())

    expect(patientTick('Ada Lovelace').checked).toBe(true)
    expect(patientTick('Ada Lovelace').disabled).toBe(true)
    expect(patientTick('Grace Hopper').checked).toBe(false)
    // Ada is the only one the sign-in can be for, and the card names her.
    expect(screen.getByText('This sign-in is for Ada Lovelace')).toBeDefined()
    expect(
      screen.getByText(
        "Fitbit Sync is already allowed for some patients, whose ticks can't be taken off. Allowing this only adds patients."
      )
    ).toBeDefined()
    expect(screen.queryByRole('note')).toBeNull()
    expect(screen.getByText('Read or write records for other patients')).toBeDefined()
    await user.click(allowButton())
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: {
        patient: 'ada',
        patientLimit: { kind: 'patients', ids: ['ada'] },
        acknowledgedPatientAccessWidening: false,
      },
    })
  })

  test('ticking another patient lists what the app already holds and blocks Allow until acknowledged', async () => {
    const { user } = renderCard(consentWithAccessForAda(), vi.fn())

    await user.click(patientTick('Grace Hopper'))
    await pickSignInPatient(user, 'Grace Hopper')

    const callout = within(wideningCallout())
    expect(
      callout.getByText('Fitbit Sync has the same access for everyone it is allowed for')
    ).toBeDefined()
    expect(callout.getByText('patient/*.cruds')).toBeDefined()
    expect(
      callout.getByText(
        /Allowing it for Grace Hopper gives\s+it all of this access to their records/
      )
    ).toBeDefined()

    expect(allowButton().disabled).toBe(true)

    await user.click(screen.getByRole('checkbox', { name: 'Give Fitbit Sync all of this access' }))
    expect(allowButton().disabled).toBe(false)

    await user.click(allowButton())
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: {
        patient: 'grace',
        patientLimit: { kind: 'patients', ids: ['grace'] },
        acknowledgedPatientAccessWidening: true,
      },
    })
  })

  test('the callout names only the patients the approval adds, and Anyone as anyone', async () => {
    const { user } = renderCard(consentWithAccessForAda(), vi.fn())

    await user.click(patientTick('Grace Hopper'))
    expect(screen.getByText(/Allowing it for Grace Hopper gives/)).toBeDefined()

    await user.click(limitRadio('Anyone'))
    expect(screen.getByText(/Allowing it for anyone gives/)).toBeDefined()
    expect(screen.queryByText('Read or write records for other patients')).toBeNull()
  })

  test('changing the limit clears the acknowledgment given for the last one', async () => {
    patientOptions = [...patientOptions, { id: 'jordan', displayName: 'Jordan Lee' }]
    const { user } = renderCard(consentWithAccessForAda(), vi.fn())
    await user.click(patientTick('Grace Hopper'))
    await user.click(screen.getByRole('checkbox', { name: /all of this access/ }))

    await user.click(patientTick('Jordan Lee'))

    const acknowledgment = screen.getByRole<HTMLInputElement>('checkbox', {
      name: /all of this access/,
    })
    expect(acknowledgment.checked).toBe(false)
    expect(allowButton().disabled).toBe(true)
  })

  test('unticking a patient and ticking them again brings the acknowledgment back', async () => {
    patientOptions = [...patientOptions, { id: 'jordan', displayName: 'Jordan Lee' }]
    const { user } = renderCard(consentWithAccessForAda(), vi.fn())
    await user.click(patientTick('Jordan Lee'))
    await user.click(patientTick('Grace Hopper'))
    await user.click(screen.getByRole('checkbox', { name: /all of this access/ }))

    await user.click(patientTick('Grace Hopper'))
    expect(
      screen.getByRole<HTMLInputElement>('checkbox', { name: /all of this access/ }).checked
    ).toBe(false)
    await user.click(patientTick('Grace Hopper'))

    expect(screen.getByText(/Allowing it for Grace Hopper and Jordan Lee gives/)).toBeDefined()
    expect(
      screen.getByRole<HTMLInputElement>('checkbox', { name: /all of this access/ }).checked
    ).toBe(true)
  })

  test('the callout tells two patients of one name apart by birth date', async () => {
    patientOptions = [
      { id: 'ada', displayName: 'Ada Lovelace' },
      { id: 'ada-1815', displayName: 'Ada King', birthDate: '1815-12-10' },
      { id: 'ada-1980', displayName: 'Ada King', birthDate: '1980-01-05' },
    ]
    const { user } = renderCard(consentWithAccessForAda(), vi.fn())

    await user.click(patientTick('Ada King · born 1815-12-10'))
    await user.click(patientTick('Ada King · born 1980-01-05'))

    expect(
      screen.getByText(
        /Allowing it for Ada King · born 1815-12-10 and Ada King · born 1980-01-05 gives/
      )
    ).toBeDefined()
  })

  test('adding a patient beside those already allowed names the added one alone', async () => {
    patientOptions = [...patientOptions, { id: 'alan', displayName: 'Alan Turing' }]
    const { user } = renderCard(
      makeConsent({
        scopes: ['patient/Observation.r'],
        launchBoundPatient: null,
        standingPatientAccess: {
          patientLimit: { kind: 'patients', ids: ['ada', 'grace'] },
          scopes: ['patient/Observation.rs'],
        },
      }),
      vi.fn()
    )

    expect(patientTick('Grace Hopper').disabled).toBe(true)
    expect(patientTick('Ada Lovelace').disabled).toBe(true)
    await user.click(patientTick('Alan Turing'))

    expect(screen.getByText(/Allowing it for Alan Turing gives/)).toBeDefined()
    expect(screen.queryByText(/already allowed for other patients/)).toBeNull()
  })

  test('adding a scope to an app allowed for somebody else says they receive it too', async () => {
    const { user } = renderCard(
      makeConsent({
        scopes: ['patient/Observation.r', 'patient/Condition.r'],
        launchBoundPatient: null,
        standingPatientAccess: {
          patientLimit: { kind: 'patients', ids: ['ada', 'grace'] },
          scopes: ['patient/Observation.rs'],
        },
      }),
      vi.fn()
    )

    // Both are already allowed, so the sign-in is for one of them.
    expect(patientTick('Ada Lovelace').disabled).toBe(true)
    expect(patientTick('Grace Hopper').disabled).toBe(true)
    await pickSignInPatient(user, 'Ada Lovelace')

    const callout = within(wideningCallout())
    expect(callout.getByText(/already allowed for other patients/)).toBeDefined()
    expect(screen.queryByText('Read or write records for other patients')).toBeNull()
    expect(callout.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'patient/Condition.r',
    ])
    expect(allowButton().disabled).toBe(true)
    await user.click(screen.getByRole('checkbox', { name: /all of this access/ }))
    await user.click(allowButton())
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: {
        patient: 'ada',
        patientLimit: { kind: 'patients', ids: ['ada'] },
        acknowledgedPatientAccessWidening: true,
      },
    })
  })

  test('while Allow waits for the acknowledgment, a note above the buttons says so', async () => {
    const { user } = renderCard(consentWithAccessForAda(), vi.fn())
    await user.click(patientTick('Grace Hopper'))
    await pickSignInPatient(user, 'Grace Hopper')

    expect(allowButton().disabled).toBe(true)
    expect(footerNote()).toBe('Tick “Give Fitbit Sync all of this access” above to allow it.')

    await user.click(screen.getByRole('checkbox', { name: /all of this access/ }))
    expect(footerNote()).toBeNull()
    expect(allowButton().disabled).toBe(false)
  })

  test("an already allowed patient the server's list doesn't reach has a row under their id while they are read", () => {
    alreadyAllowedPatientsLoading = true
    renderCard(
      makeConsent({
        scopes: ['patient/Observation.r'],
        launchBoundPatient: null,
        standingPatientAccess: {
          patientLimit: { kind: 'patients', ids: ['ada', 'pat-unlisted'] },
          scopes: ['patient/Observation.rs'],
        },
      }),
      vi.fn()
    )

    expect(patientTick('pat-unlisted').checked).toBe(true)
    expect(patientTick('pat-unlisted').disabled).toBe(true)
    // Until the read says whether the server has them, the sign-in is offered
    // for nobody: it isn't Ada's for want of the other.
    expect(screen.queryByText(/^This sign-in is for/)).toBeNull()
    expect(signInChoice()).toBeNull()
    expect(allowButton().disabled).toBe(true)
    expect(screen.getByText('Loading patients…')).toBeDefined()
    expect(footerNote()).toBeNull()
    expect(screen.queryByText(/Couldn't read the names/)).toBeNull()
  })

  test('while the read by id is out the sign-in is offered for nobody, and a pick made before it comes back once the patient is read', async () => {
    alreadyAllowedPatientsError = new Error('Forbidden')
    const allowedForBoth = makeConsent({
      scopes: ['patient/Observation.r'],
      launchBoundPatient: null,
      standingPatientAccess: {
        patientLimit: { kind: 'patients', ids: ['ada', 'pat-unlisted'] },
        scopes: ['patient/Observation.rs'],
      },
    })
    const { user, showReread } = renderCard(allowedForBoth, vi.fn())
    await pickSignInPatient(user, 'pat-unlisted')

    alreadyAllowedPatientsError = null
    alreadyAllowedPatientsLoading = true
    showReread(allowedForBoth)
    expect(screen.queryByText(/^This sign-in is for/)).toBeNull()
    expect(allowButton().disabled).toBe(true)

    alreadyAllowedPatientsLoading = false
    alreadyAllowedPatients = [{ id: 'pat-unlisted', displayName: 'Rosalind Franklin' }]
    showReread(allowedForBoth)
    await user.click(allowButton())

    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: 'pat-unlisted' },
    })
  })

  test("while the only patient already allowed is still being read, Allow waits: the sign-in isn't theirs by default", () => {
    alreadyAllowedPatientsLoading = true
    renderCard(
      makeConsent({
        scopes: ['patient/Observation.r'],
        launchBoundPatient: null,
        standingPatientAccess: {
          patientLimit: { kind: 'patients', ids: ['pat-unlisted'] },
          scopes: ['patient/Observation.rs'],
        },
      }),
      vi.fn()
    )

    expect(patientTick('pat-unlisted').checked).toBe(true)
    expect(screen.queryByText(/^This sign-in is for/)).toBeNull()
    expect(allowButton().disabled).toBe(true)
    expect(footerNote()).toBeNull()
  })

  test("when nobody but patients the server didn't find could be chosen, the card says to turn off patient access", () => {
    patientOptions = []
    renderCard(
      makeConsent({
        scopes: ['patient/Observation.r', 'openid'],
        launchBoundPatient: null,
        standingPatientAccess: {
          patientLimit: { kind: 'patients', ids: ['pat-gone'] },
          scopes: ['patient/Observation.rs'],
        },
      }),
      vi.fn()
    )

    expect(patientTick("pat-gone (couldn't be found or read)").checked).toBe(true)
    expect(
      screen.getByText(
        'This server has no patients to choose from. Turn off patient access below to allow the rest.'
      )
    ).toBeDefined()
    expect(footerNote()).toBeNull()
    expect(allowButton().disabled).toBe(true)
  })

  test("a sign-in pick of a patient beyond the server's list stays named on the patient bar when the patient/ scope is turned off", async () => {
    alreadyAllowedPatients = [{ id: 'pat-unlisted', displayName: 'Rosalind Franklin' }]
    const { user } = renderCard(
      makeConsent({
        scopes: ['patient/Observation.r', 'launch/patient'],
        launchBoundPatient: null,
        standingPatientAccess: {
          patientLimit: { kind: 'patients', ids: ['ada', 'pat-unlisted'] },
          scopes: ['patient/Observation.rs'],
        },
      }),
      vi.fn()
    )
    await pickSignInPatient(user, 'Rosalind Franklin')

    await turnOffPatientAccess(user)

    // The bar lists the server's patients, led by the pick they don't hold.
    expect(screen.getByRole('button', { name: /Rosalind Franklin/ })).toBeDefined()
    await user.click(allowButton())
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: {
        patient: 'pat-unlisted',
        patientLimit: { kind: 'patients', ids: ['pat-unlisted'] },
      },
    })
  })

  test("when their names couldn't be read, the card says so and can still be allowed", async () => {
    alreadyAllowedPatientsError = new Error('Forbidden')
    const { user } = renderCard(
      makeConsent({
        scopes: ['patient/Observation.r'],
        launchBoundPatient: null,
        standingPatientAccess: {
          patientLimit: { kind: 'patients', ids: ['pat-unlisted'] },
          scopes: ['patient/Observation.rs'],
        },
      }),
      vi.fn()
    )

    expect(
      screen.getByText("Couldn't read the names of the patients already allowed.")
    ).toBeDefined()
    expect(patientTick('pat-unlisted').checked).toBe(true)
    await user.click(allowButton())
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: 'pat-unlisted' },
    })
  })

  test("names that couldn't be read go unsaid when every allowed patient is named by the server's list", () => {
    alreadyAllowedPatientsError = new Error('Forbidden')
    renderCard(consentWithAccessForAda(), vi.fn())

    expect(patientTick('Ada Lovelace').disabled).toBe(true)
    expect(screen.queryByText(/Couldn't read the names/)).toBeNull()
  })

  test("one the server didn't find is marked so, and no sign-in is for them", async () => {
    const { user } = renderCard(
      makeConsent({
        scopes: ['patient/Observation.r'],
        launchBoundPatient: null,
        standingPatientAccess: {
          patientLimit: { kind: 'patients', ids: ['pat-gone'] },
          scopes: ['patient/Observation.rs'],
        },
      }),
      vi.fn()
    )

    const goneRow = "pat-gone (couldn't be found or read)"
    expect(patientTick(goneRow).checked).toBe(true)
    expect(patientTick(goneRow).disabled).toBe(true)
    expect(fixedReasonOn(goneRow)).toBe(
      "Fitbit Sync is already allowed for them. They couldn't be found or read on this server."
    )
    expect(screen.queryByText(/Couldn't read the names/)).toBeNull()
    // Nobody the sign-in could be for is ticked yet.
    expect(screen.queryByText(/^This sign-in is for/)).toBeNull()
    expect(signInChoice()).toBeNull()
    expect(allowButton().disabled).toBe(true)
    expect(footerNote()).toBe('Tick at least one patient, or choose Anyone.')

    await user.click(patientTick('Grace Hopper'))
    expect(screen.getByText('This sign-in is for Grace Hopper')).toBeDefined()
    expect(signInChoice()).toBeNull()
    await user.click(screen.getByRole('checkbox', { name: /all of this access/ }))
    await user.click(allowButton())

    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: 'grace', patientLimit: { kind: 'patients', ids: ['grace'] } },
    })
  })

  test('that row carries their name and birth date once the composer has read them by id', () => {
    alreadyAllowedPatients = [
      { id: 'pat-unlisted', displayName: 'Rosalind Franklin', birthDate: '1920-07-25' },
    ]
    renderCard(
      makeConsent({
        scopes: ['patient/Observation.r'],
        launchBoundPatient: null,
        standingPatientAccess: {
          patientLimit: { kind: 'patients', ids: ['pat-unlisted'] },
          scopes: ['patient/Observation.rs'],
        },
      }),
      vi.fn()
    )

    expect(patientTick('Rosalind Franklin · born 1920-07-25').disabled).toBe(true)
    // Nobody else is ticked, so the sign-in is theirs, and the card says so.
    expect(
      screen.getByText('This sign-in is for Rosalind Franklin · born 1920-07-25')
    ).toBeDefined()
    expect(signInChoice()).toBeNull()
    expect(allowButton().disabled).toBe(false)
  })

  test('an app already allowed for anyone opens on Anyone, with nothing else to choose', async () => {
    const { user } = renderCard(
      makeConsent({
        scopes: ['patient/Observation.r', 'patient/Condition.r'],
        launchBoundPatient: null,
        standingPatientAccess: {
          patientLimit: { kind: 'anyone' },
          scopes: ['patient/Observation.rs'],
        },
      }),
      vi.fn()
    )

    expect(limitRadio('Anyone').checked).toBe(true)
    expect(limitRadio('Specific patients').disabled).toBe(true)
    expect(
      screen.getByText(
        'Fitbit Sync is already allowed for anyone. Allowing this leaves that as it is.'
      )
    ).toBeDefined()
    expect(footerNote()).toBe('Select the patient this sign-in is for.')

    // The new scope reaches everyone else too, and the approval names Grace alone.
    await pickSignInPatient(user, 'Grace Hopper')
    expect(within(wideningCallout()).getByText(/already allowed for other patients/)).toBeDefined()
    await user.click(screen.getByRole('checkbox', { name: /all of this access/ }))
    await user.click(allowButton())

    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: {
        patient: 'grace',
        patientLimit: { kind: 'patients', ids: ['grace'] },
        acknowledgedPatientAccessWidening: true,
      },
    })
  })

  test('an app with no standing patient access shows no callout for any limit', async () => {
    const { user } = renderCard(unboundConsent(['patient/Observation.r']), vi.fn())

    await user.click(patientTick('Grace Hopper'))
    expect(screen.queryByRole('note')).toBeNull()
    expect(allowButton().disabled).toBe(false)

    await user.click(limitRadio('Anyone'))
    expect(screen.queryByText(/has the same access for everyone/)).toBeNull()
  })
})

describe('OAuthConsentCard — optional launch patient', () => {
  test('launch/patient alone defaults to "No patient" and approves without one', async () => {
    // Arrange — `launch/patient` with no patient-context scope, a patient available.
    patientOptions = [{ id: 'pat-1', displayName: 'Jordan Lee' }]
    const { user } = renderCard(unboundConsent(['launch/patient', 'openid']), vi.fn())

    // Act
    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    // Assert — no validation error, and the approval carries no patient.
    expect(screen.queryByRole('alert')).toBeNull()
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: null },
    })
    expect(lastApprovedScopes()).toEqual(['launch/patient', 'openid'])
  })

  test('launch/patient alone sends the patient the owner picks', async () => {
    // Arrange
    patientOptions = [{ id: 'pat-1', displayName: 'Jordan Lee' }]
    const { user } = renderCard(unboundConsent(['launch/patient', 'openid']), vi.fn())

    // Act
    await user.click(screen.getByRole('button', { name: /No patient/ }))
    await user.click(screen.getByRole('option', { name: /Jordan Lee/ }))
    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    // Assert
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: 'pat-1' },
    })
  })

  test('choosing "No patient" after a patient drops them from the approval', async () => {
    // Arrange
    patientOptions = [{ id: 'pat-1', displayName: 'Jordan Lee' }]
    const { user } = renderCard(unboundConsent(['launch/patient', 'openid']), vi.fn())

    // Act — pick Jordan Lee, then go back to "No patient".
    await user.click(screen.getByRole('button', { name: /No patient/ }))
    await user.click(screen.getByRole('option', { name: /Jordan Lee/ }))
    await user.click(screen.getByRole('button', { name: /Jordan Lee/ }))
    await user.click(screen.getByRole('option', { name: /No patient/ }))
    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    // Assert — nobody is named, and nobody is in the limit.
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: null, patientLimit: { kind: 'patients', ids: [] } },
    })
  })

  test('with no patients to pick, launch/patient alone still approves', async () => {
    // Arrange — nothing to pick from.
    const { user } = renderCard(unboundConsent(['launch/patient', 'openid']), vi.fn())

    // Act
    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    // Assert — no "turn off patient access" note, and the approval goes out.
    expect(screen.queryByText(/no patients to choose from/)).toBeNull()
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: null },
    })
  })

  test('with an unreadable patient list, launch/patient alone still approves', async () => {
    // Arrange
    patientsError = new Error('Patient search returned 404')
    const { user } = renderCard(unboundConsent(['launch/patient', 'openid']), vi.fn())

    // Act
    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    // Assert
    expect(screen.getAllByText(/Patient search returned 404/)).not.toHaveLength(0)
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: null },
    })
  })
})

describe('OAuthConsentCard — a launch that names its patient', () => {
  const sam = { id: 'pat-2', displayName: 'Sam Rivera' }

  /** The text of the line naming the launch's patient. */
  const launchPatientLine = (): string | null =>
    within(screen.getByRole('group', { name: 'Patient' })).getByText(/^Opened for/).textContent

  /** A request for `scopes`, launched for Grace, from an app already allowed `patient/*.cruds` for Ada. */
  const launchedForGraceBesideAda = (scopes: readonly string[]): OAuthConsentResource =>
    makeConsent({
      scopes,
      launchBoundPatient: 'grace',
      standingPatientAccess: {
        patientLimit: { kind: 'patients', ids: ['ada'] },
        scopes: ['patient/*.cruds'],
      },
    })

  test('names the patient, and opens on Specific patients with their tick fixed', async () => {
    patientOptions = [sam]
    const { user } = renderCard(makeConsent({ scopes: ['patient/Observation.r'] }), vi.fn())

    expect(launchPatientLine()).toBe('Opened for Jordan Lee')
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.queryByRole('button', { name: /Select a Patient|No patient/ })).toBeNull()
    expect(limitRadio('Specific patients').checked).toBe(true)
    expect(patientTick('Jordan Lee').checked).toBe(true)
    expect(patientTick('Jordan Lee').disabled).toBe(true)
    expect(patientTick('Sam Rivera').checked).toBe(false)
    await user.click(allowButton())
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: 'pat-launch', patientLimit: { kind: 'patients', ids: ['pat-launch'] } },
    })
  })

  test("several ticked sends them all, and the token stays the launch patient's", async () => {
    patientOptions = [sam, { id: 'pat-launch', displayName: 'Jordan Lee' }]
    const { user } = renderCard(makeConsent({ scopes: ['patient/Observation.r'] }), vi.fn())

    await user.click(patientTick('Sam Rivera'))
    expect(signInChoice()).toBeNull()
    expect(screen.queryByText('Read or write records for other patients')).toBeNull()
    await user.click(allowButton())

    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: {
        patient: 'pat-launch',
        patientLimit: { kind: 'patients', ids: ['pat-launch', 'pat-2'] },
      },
    })
  })

  test("Anyone sends a limit of anyone, for the launch patient's token", async () => {
    patientOptions = [sam]
    const { user } = renderCard(makeConsent({ scopes: ['patient/Observation.r'] }), vi.fn())

    await user.click(limitRadio('Anyone'))
    expect(screen.queryByRole('group', { name: 'Specific patients' })).toBeNull()
    await user.click(allowButton())

    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: 'pat-launch', patientLimit: { kind: 'anyone' } },
    })
  })

  test("Specific patients comes back from Anyone with the launch's patient alone, and sends them", async () => {
    patientOptions = [sam]
    const { user } = renderCard(makeConsent({ scopes: ['patient/Observation.r'] }), vi.fn())
    await user.click(patientTick('Sam Rivera'))

    await user.click(limitRadio('Anyone'))
    await user.click(limitRadio('Specific patients'))

    expect(patientTick('Jordan Lee').checked).toBe(true)
    expect(patientTick('Sam Rivera').checked).toBe(false)
    await user.click(allowButton())
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: 'pat-launch', patientLimit: { kind: 'patients', ids: ['pat-launch'] } },
    })
  })

  test.each([
    [
      'Anyone',
      async (user: ReturnType<typeof userEvent.setup>) => user.click(limitRadio('Anyone')),
    ],
    [
      'several patients',
      async (user: ReturnType<typeof userEvent.setup>) => user.click(patientTick('Sam Rivera')),
    ],
  ])(
    "pruning the patient/ scope after choosing %s sends a limit of the launch's patient alone",
    async (_choice, choose) => {
      patientOptions = [sam]
      const { user } = renderCard(
        makeConsent({ scopes: ['patient/Observation.r', 'openid'] }),
        vi.fn()
      )
      await choose(user)

      await turnOffPatientAccess(user)
      await user.click(allowButton())

      expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: 'approve',
        payload: {
          approvedScopes: ['openid'],
          patient: 'pat-launch',
          patientLimit: { kind: 'patients', ids: ['pat-launch'] },
        },
      })
    }
  )

  test('an app already allowed for anyone is not said to be kept from other patients', () => {
    launchPatientName = LaunchPatientNameRead.Read({
      patient: { id: 'grace', displayName: 'Grace Hopper' },
    })
    renderCard(
      makeConsent({
        scopes: ['patient/Observation.r'],
        launchBoundPatient: 'grace',
        standingPatientAccess: {
          patientLimit: { kind: 'anyone' },
          scopes: ['patient/Observation.rs'],
        },
      }),
      vi.fn()
    )

    expect(limitRadio('Anyone').checked).toBe(true)
    expect(limitRadio('Specific patients').disabled).toBe(true)
    expect(screen.queryByRole('note')).toBeNull()
    // Anchored to a line the list does show.
    expect(screen.getByText('Access your data after 15 minutes')).toBeDefined()
    expect(screen.queryByText('Read or write records for other patients')).toBeNull()
  })

  test("patients read apart by birth date, and the launch's tick says why it is fixed", async () => {
    patientOptions = [
      { id: 'pat-launch', displayName: 'Jordan Lee', birthDate: '1990-04-02' },
      { id: 'pat-2', displayName: 'Jordan Lee', birthDate: '1961-11-30' },
    ]
    const { user } = renderCard(makeConsent({ scopes: ['patient/Observation.r'] }), vi.fn())

    expect(patientTick('Jordan Lee · born 1990-04-02').disabled).toBe(true)
    expect(screen.getByTitle('Fitbit Sync is being opened for them')).toBeDefined()
    await user.click(patientTick('Jordan Lee · born 1961-11-30'))
    await user.click(allowButton())

    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: {
        patient: 'pat-launch',
        patientLimit: { kind: 'patients', ids: ['pat-launch', 'pat-2'] },
      },
    })
  })

  test("a launch patient the server's list doesn't reach keeps their birth date, as their own read has it", () => {
    patientOptions = [sam]
    launchPatientName = LaunchPatientNameRead.Read({
      patient: { id: 'pat-launch', displayName: 'Jordan Lee', birthDate: '1990-04-02' },
    })
    renderCard(makeConsent({ scopes: ['patient/Observation.r'] }), vi.fn())

    expect(launchPatientLine()).toBe('Opened for Jordan Lee · born 1990-04-02')
    expect(patientTick('Jordan Lee · born 1990-04-02').checked).toBe(true)
  })

  test('a launch for somebody new shows who is already allowed, and sends the new patient alone', async () => {
    patientOptions = [
      { id: 'ada', displayName: 'Ada Lovelace' },
      { id: 'grace', displayName: 'Grace Hopper' },
      sam,
    ]
    launchPatientName = LaunchPatientNameRead.Read({
      patient: { id: 'grace', displayName: 'Grace Hopper' },
    })
    const { user } = renderCard(launchedForGraceBesideAda(['patient/Observation.r']), vi.fn())

    for (const fixedName of ['Grace Hopper', 'Ada Lovelace']) {
      expect(patientTick(fixedName).checked).toBe(true)
      expect(patientTick(fixedName).disabled).toBe(true)
    }
    expect(patientTick('Sam Rivera').checked).toBe(false)
    expect(screen.getByText(/already allowed for some patients, whose ticks/)).toBeDefined()
    // Grace is the one being added, and her row doesn't say she is allowed.
    expect(fixedReasonOn('Grace Hopper')).toBe('Fitbit Sync is being opened for them')
    expect(fixedReasonOn('Ada Lovelace')).toBe('Fitbit Sync is already allowed for them')
    expect(fixedReasonOn('Sam Rivera')).toBeNull()
    expect(within(wideningCallout()).getByText(/Allowing it for Grace Hopper gives/)).toBeDefined()
    expect(screen.queryByText('Read or write records for other patients')).toBeNull()

    await user.click(screen.getByRole('checkbox', { name: /all of this access/ }))
    await user.click(allowButton())

    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: { patient: 'grace', patientLimit: { kind: 'patients', ids: ['grace'] } },
    })
  })

  describe('when the grant is revoked while the card is open', () => {
    beforeEach(() => {
      patientOptions = [{ id: 'grace', displayName: 'Grace Hopper' }, sam]
      launchPatientName = LaunchPatientNameRead.Read({
        patient: { id: 'grace', displayName: 'Grace Hopper' },
      })
    })

    /** The request as it is read once the app's grant is gone. */
    const withoutGrant = (consent: OAuthConsentResource): OAuthConsentResource => ({
      ...consent,
      standingPatientAccess: null,
    })

    test('a grant that was for anyone leaves the card on Specific patients, and Allow gives the launch patient alone', async () => {
      const allowedForAnyone = makeConsent({
        scopes: ['patient/Observation.r'],
        launchBoundPatient: 'grace',
        standingPatientAccess: {
          patientLimit: { kind: 'anyone' },
          scopes: ['patient/Observation.rs'],
        },
      })
      const { user, showReread } = renderCard(allowedForAnyone, vi.fn())
      expect(limitRadio('Anyone').checked).toBe(true)

      showReread(withoutGrant(allowedForAnyone))

      expect(limitRadio('Specific patients').checked).toBe(true)
      expect(limitRadio('Specific patients').disabled).toBe(false)
      expect(screen.queryByText(/already allowed for anyone/)).toBeNull()
      expect(patientTick('Grace Hopper').checked).toBe(true)
      expect(patientTick('Sam Rivera').checked).toBe(false)
      await user.click(allowButton())

      expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: 'approve',
        payload: { patient: 'grace', patientLimit: { kind: 'patients', ids: ['grace'] } },
      })
    })

    test("a patient it allowed whom the server's list doesn't reach loses their row, and Allow doesn't give them", async () => {
      const allowedForUnlisted = makeConsent({
        scopes: ['patient/Observation.r'],
        launchBoundPatient: 'grace',
        standingPatientAccess: {
          patientLimit: { kind: 'patients', ids: ['pat-unlisted'] },
          scopes: ['patient/Observation.rs'],
        },
      })
      alreadyAllowedPatients = [{ id: 'pat-unlisted', displayName: 'Rosalind Franklin' }]
      const { user, showReread } = renderCard(allowedForUnlisted, vi.fn())
      expect(patientTick('Rosalind Franklin').checked).toBe(true)
      // What the Owner ticks on the card is theirs, and outlasts the grant.
      await user.click(patientTick('Sam Rivera'))

      showReread(withoutGrant(allowedForUnlisted))

      const ticks = within(screen.getByRole('group', { name: 'Specific patients' }))
      expect(ticks.queryByRole('checkbox', { name: 'Rosalind Franklin' })).toBeNull()
      expect(patientTick('Sam Rivera').checked).toBe(true)
      await user.click(allowButton())

      expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: 'approve',
        payload: { patient: 'grace', patientLimit: { kind: 'patients', ids: ['grace', 'pat-2'] } },
      })
    })

    test('with no launch, a grant that was for anyone leaves nobody ticked, and Allow waits for a tick', () => {
      const allowedForAnyone = makeConsent({
        scopes: ['patient/Observation.r'],
        launchBoundPatient: null,
        standingPatientAccess: {
          patientLimit: { kind: 'anyone' },
          scopes: ['patient/Observation.rs'],
        },
      })
      const { showReread } = renderCard(allowedForAnyone, vi.fn())

      showReread(withoutGrant(allowedForAnyone))

      expect(limitRadio('Specific patients').checked).toBe(true)
      expect(patientTick('Grace Hopper').checked).toBe(false)
      expect(allowButton().disabled).toBe(true)
      expect(footerNote()).toBe('Tick at least one patient, or choose Anyone.')
    })
  })

  test("a patient list that could not be read still offers the launch's patient and Anyone", () => {
    patientsError = new Error('Patient search returned 404')
    renderCard(makeConsent({ scopes: ['patient/Observation.r'] }), vi.fn())

    expect(screen.getAllByText(/Patient search returned 404/)).not.toHaveLength(0)
    expect(patientTick('Jordan Lee').checked).toBe(true)
    expect(screen.queryByText(/Turn off patient access/)).toBeNull()
    expect(allowButton().disabled).toBe(false)
  })

  test.each([[['system/Observation.r', 'openid']], [['launch/patient']]])(
    'says who the launch is for and asks for no limit, approving for them, asking for %j',
    async (scopes) => {
      patientOptions = [sam]
      const { user } = renderCard(makeConsent({ scopes }), vi.fn())

      expect(launchPatientLine()).toBe('Opened for Jordan Lee')
      expect(screen.queryByRole('button', { name: /No patient/ })).toBeNull()
      expect(screen.queryByRole('radio')).toBeNull()
      expect(screen.queryByRole('checkbox', { name: 'Sam Rivera' })).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Allow access' }))
      expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: 'approve',
        payload: { patient: 'pat-launch', patientLimit: { kind: 'patients', ids: ['pat-launch'] } },
      })
    }
  )

  test.each([
    [
      'reading',
      LaunchPatientNameRead.Reading(),
      'Opened for the patient pat-launch. Reading their name…',
    ],
    [
      'unreadable',
      LaunchPatientNameRead.Unreadable(),
      "Opened for the patient pat-launch. Couldn't read their name.",
    ],
  ])('while their name is %s, says so', (_state, nameRead, line) => {
    launchPatientName = nameRead
    renderCard(makeConsent({ scopes: ['patient/Observation.r'] }), vi.fn())

    expect(launchPatientLine()).toBe(line)
  })

  test('a reader who cannot allow is shown no patient line', () => {
    renderCard(
      makeConsent({
        scopes: ['patient/Observation.r'],
        missingApprovalScopes: ['wildflower/Grant.c'],
      }),
      vi.fn()
    )

    expect(screen.queryByRole('group', { name: 'Patient' })).toBeNull()
  })

  test.each([
    ['is being read', LaunchPatientNameRead.Reading()],
    ["couldn't be read", LaunchPatientNameRead.Unreadable()],
  ])("the callout names the launch's patient by id while their name %s", (_, nameRead) => {
    launchPatientName = nameRead
    renderCard(launchedForGraceBesideAda(['patient/Observation.r']), vi.fn())

    expect(within(wideningCallout()).getByText(/Allowing it for grace gives/)).toBeDefined()
  })

  test('with no patient/ scope, adding them to the limit still takes the acknowledgment', async () => {
    launchPatientName = LaunchPatientNameRead.Read({
      patient: { id: 'grace', displayName: 'Grace Hopper' },
    })
    const { user } = renderCard(launchedForGraceBesideAda(['system/Observation.r']), vi.fn())

    expect(within(wideningCallout()).getByText(/Allowing it for Grace Hopper gives/)).toBeDefined()
    expect(screen.queryByRole('radio')).toBeNull()
    const allow = screen.getByRole<HTMLButtonElement>('button', { name: 'Allow access' })
    expect(allow.disabled).toBe(true)
    await user.click(screen.getByRole('checkbox', { name: /all of this access/ }))
    await user.click(allow)
    expect(mutate.mock.calls.at(-1)?.[0]).toMatchObject({
      kind: 'approve',
      payload: {
        approvedScopes: ['system/Observation.r'],
        patient: 'grace',
        patientLimit: { kind: 'patients', ids: ['grace'] },
        acknowledgedPatientAccessWidening: true,
      },
    })
  })
})

// A requested v2 scope set over the real catalog × contexts × cruds letters.
const contextArb = fc.constantFrom('patient', 'user', 'system')
const resourceNameArb = fc.constantFrom('Observation', 'Condition', 'Encounter', 'Patient')
const lettersArb = fc.uniqueArray(fc.constantFrom('c', 'r', 'u', 'd', 's'), { minLength: 1 })
const scopeStringArb = fc
  .record({ context: contextArb, name: resourceNameArb, letters: lettersArb })
  .map(({ context, name, letters }) => `${context}/${name}.${letters.join('')}`)
const requestedArb = fc.uniqueArray(scopeStringArb, { minLength: 1, maxLength: 5 })

describe('OAuthConsentCard — property (end-to-end seeding)', () => {
  test('the seeded approve payload always stays within the requested envelope', async () => {
    await fc.assert(
      fc.asyncProperty(requestedArb, async (scopes) => {
        const { user } = renderCard(makeConsent({ scopes }), vi.fn())
        await user.click(screen.getByRole('button', { name: 'Allow access' }))

        const approved = lastApprovedScopes() ?? []
        const request = ScopeRequest.fromRequestedScopes({ optional: scopes })
        expect(ScopeRequest.isWithin({ patient: null, ...Grant.parse(approved) }, request)).toBe(
          true
        )

        cleanup()
        mutate.mockClear()
      }),
      { numRuns: numRunsFor({ base: 8 }) }
    )
  })
})

// Helpers

const makeConsent = (
  overrides: Partial<OAuthConsentResource> & Pick<OAuthConsentResource, 'scopes'>
): OAuthConsentResource => ({
  id: 'consent-1',
  clientId: 'app.example',
  clientName: 'Fitbit Sync',
  redirectUri: 'https://app.example/cb',
  preApprovedScopes: [],
  launchBoundPatient: 'pat-launch',
  registration: { status: 'registered' },
  missingApprovalScopes: [],
  standingPatientAccess: null,
  ...overrides,
})

const allowButton = (): HTMLButtonElement => screen.getByRole('button', { name: 'Allow access' })

/** The patient limit's **Anyone** or **Specific patients** radio. */
const limitRadio = (name: 'Anyone' | 'Specific patients'): HTMLInputElement =>
  within(screen.getByRole('radiogroup', { name: /may be opened for/ })).getByRole('radio', { name })

/** The tick of the patient called `name` on the Specific patients checklist. */
const patientTick = (name: string): HTMLInputElement =>
  within(screen.getByRole('group', { name: 'Specific patients' })).getByRole('checkbox', { name })

/** The callout for access beyond what the approval names. */
const wideningCallout = (): HTMLElement => {
  const callout = screen.getByText(/has the same access for everyone/).closest('[role="note"]')
  if (!(callout instanceof HTMLElement)) throw new Error('the heading is not in a callout')
  return callout
}

/** Why the tick of the patient shown as `name` can't be taken off, or `null` when it can. */
const fixedReasonOn = (name: string): string | null =>
  patientTick(name).closest('[title]')?.getAttribute('title') ?? null

/** What the note above the buttons says, or `null` when there is none. */
const footerNote = (): string | null =>
  allowButton().closest('div')?.parentElement?.querySelector('[role="note"]')?.textContent ?? null

/** The radios asking whom the sign-in is for, or `null` when the card doesn't ask. */
const signInChoice = (): HTMLElement | null =>
  screen.queryByRole('radiogroup', { name: 'This sign-in is for' })

/** Pick the patient called `name` as the one this sign-in is for. */
const pickSignInPatient = async (
  user: ReturnType<typeof userEvent.setup>,
  name: string
): Promise<void> => {
  await user.click(
    within(screen.getByRole('radiogroup', { name: 'This sign-in is for' })).getByRole('radio', {
      name,
    })
  )
}

/** Untick the only interaction of the `patient/Observation.r` statement. */
const turnOffPatientAccess = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await user.click(screen.getByRole('button', { name: /^Read$/ }))
  await user.click(screen.getByRole('checkbox', { name: /Read/ }))
}

/** A consent for `scopes` whose launch names no patient, or that no launch started. */
const unboundConsent = (scopes: readonly string[]): OAuthConsentResource =>
  makeConsent({ scopes, launchBoundPatient: null })

const renderCard = (
  consent: OAuthConsentResource,
  onDone: (result: OAuthConsentResult) => void,
  errorBodyRenderer: ErrorBodyRenderer | null = null,
  onAskOwner: () => void = vi.fn()
): {
  readonly user: ReturnType<typeof userEvent.setup>
  /** Show the same card for the consent as a later read has it. */
  readonly showReread: (rereadConsent: OAuthConsentResource) => void
} => {
  // No timer between pointer actions: the property renders and clicks once per run.
  const user = userEvent.setup({ delay: null })
  const wrapper = ({ children }: { readonly children: ReactNode }): JSX.Element => (
    <ErrorBodyRendererContext.Provider value={errorBodyRenderer}>
      {children}
    </ErrorBodyRendererContext.Provider>
  )
  const cardFor = (shownConsent: OAuthConsentResource): JSX.Element => (
    <OAuthConsentCard
      consent={shownConsent}
      consentMutation={stubConsentMutation(mutationError)}
      patients={{ options: patientOptions, loading: patientsLoading, error: patientsError }}
      launchPatientName={launchPatientName}
      alreadyAllowedPatients={{
        options: alreadyAllowedPatients,
        loading: alreadyAllowedPatientsLoading,
        error: alreadyAllowedPatientsError,
      }}
      onDone={onDone}
      onAskOwner={onAskOwner}
    />
  )
  const { rerender } = render(cardFor(consent), { wrapper })
  return {
    user,
    showReread: (rereadConsent) => {
      rerender(cardFor(rereadConsent))
    },
  }
}
