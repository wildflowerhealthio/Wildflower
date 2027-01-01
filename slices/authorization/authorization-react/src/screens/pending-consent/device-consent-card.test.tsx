import { QueryClient, QueryClientProvider, useMutation } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { AuthorizationServerHttpApiClient } from '@wildflowerhealthio/authorization-core/clients'
import { Effect, Layer } from 'effect'
import { type ComponentProps, type JSX, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

import {
  deviceConsentMutationOptions,
  useRunAuthed,
  type DeviceConsent,
} from '../../queries/index.ts'
import type { PatientOptionsState } from '../patient-bar/index.ts'
import { deviceConsentAsksForPatient } from './device-consent-asks-for-patient.ts'
import { DeviceConsentCard } from './device-consent-card.tsx'

/**
 * `DeviceConsentCard`'s logic: the expandable {@link ScopePicker} wiring, the
 * device-name field, approve vs deny, result handling. The scope-editing
 * mechanics themselves are covered by `scopes-react`'s `ScopePicker` tests, so
 * this unit focuses on the card's chrome and decision wiring.
 *
 * The card sends its decision through a real `useMutation` over
 * `deviceConsentMutationOptions`, on the runner `useRunAuthed` reads from
 * router context (`useRouteContext`). Following the package's mutation tests,
 * we stub only the transport: mock `useRouteContext` to feed a
 * `runAuthedStub`, wrap in a real `QueryClientProvider`, and let
 * `runAuthedStub` resolve/reject to drive the server's decision
 * deterministically.
 */

const runAuthedStub = vi.fn((_effect: unknown): Promise<unknown> => Promise.resolve(undefined))

vi.mock('@tanstack/react-router', () => ({
  // Mirrors `useRouteContext({ from, select })`: `useRunAuthed` passes a
  // `select` that pulls `context.runAuthed`.
  useRouteContext: ({
    select,
  }: {
    select: (context: { runAuthed: unknown }) => unknown
  }): unknown => select({ runAuthed: runAuthedStub }),
}))

beforeEach(() => {
  runAuthedStub.mockReset()
  // Sensible default decision; each test overrides the first call.
  runAuthedStub.mockResolvedValue({ status: 'approved' })
  // jsdom has no scrollIntoView; the card scrolls its patient bar into view.
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
})

describe('deviceConsentAsksForPatient', () => {
  test.each([
    ['device', ['patient/Observation.rs', 'openid'], true],
    ['device', ['patient/Observation.read'], true],
    ['device', ['system/Observation.rs', 'launch/patient'], false],
    ['browser', ['patient/Observation.rs'], false],
  ] as const)('a %s asking for %j → %s', (kind, startingScopes, expected) => {
    expect(deviceConsentAsksForPatient(makeConsent({ kind, startingScopes }))).toBe(expected)
  })
})

describe('DeviceConsentCard', () => {
  test('renders the device-authorization chrome: intro, pairing code, app, footnote', () => {
    // Arrange / Act
    renderCard(makeConsent(), vi.fn())

    // Assert
    expect(screen.getByText('A new device is requesting access to your account.')).toBeDefined()
    expect(screen.getByText('BCDF-GHJK')).toBeDefined()
    expect(screen.getByText('Acme CLI')).toBeDefined()
    expect(screen.getByText('Only approve devices you recognize.')).toBeDefined()
    // The scope picker mounted on its summary view, framing the ask in the
    // asking voice (the client name is the subject when no device name is set).
    expect(screen.getByText('Acme CLI is asking to')).toBeDefined()
    expect(screen.queryByText('system/Observation.rs')).toBeNull()
  })

  test('withholds the whose-records selector and which-patient pill', () => {
    // Device-auth is pinned to all-patients, so neither the selector nor the pill appears —
    // even though the allowed set covers system/.
    renderCard(makeConsent({ allowedScopes: ['system/*.cruds'] }), vi.fn())

    expect(screen.queryByRole('radio', { name: /Just one patient/ })).toBeNull()
    expect(screen.queryByRole('radio', { name: /All patients/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Select a Patient/ })).toBeNull()
  })

  test.each(['patient/Observation.r', 'patient/Observation.read', 'patient/*.r', 'patient/*.read'])(
    'a requested %s can be turned off, whatever spelling the allowed scopes have',
    async (patientScope) => {
      const { user } = renderCard(
        makeConsent({ startingScopes: [patientScope], allowedScopes: ['system/*.cruds'] }),
        vi.fn()
      )

      await user.click(screen.getByRole('button', { name: /^Read$/ }))
      await user.click(screen.getByRole('checkbox', { name: /Read/ }))

      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Approve' }).disabled).toBe(true)
    }
  )

  test('approves and finishes when the server records the grant', async () => {
    // Arrange
    runAuthedStub.mockResolvedValueOnce({ status: 'approved' })
    const onDone = vi.fn()
    const { user } = renderCard(makeConsent(), onDone)

    // Act
    await user.click(screen.getByRole('button', { name: 'Approve' }))

    // Assert
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1)
    })
  })

  test('disables Approve when nothing is granted (empty request, nothing to add)', () => {
    // A request with no scopes and an empty expansion envelope has an empty draft,
    // which the backend treats as a deny — so Approve is blocked.
    renderCard(makeConsent({ startingScopes: [], allowedScopes: [] }), vi.fn())
    expect(screen.getByRole('button', { name: 'Approve' }).hasAttribute('disabled')).toBe(true)
  })

  test('shows a denial notice and stays on the form when an approval is denied', async () => {
    // Arrange — the server rejects the approval (status 'denied').
    runAuthedStub.mockResolvedValueOnce({ status: 'denied' })
    const onDone = vi.fn()
    const { user } = renderCard(makeConsent(), onDone)

    // Act
    await user.click(screen.getByRole('button', { name: 'Approve' }))

    // Assert — message shown, flow not completed.
    // `ErrorBanner` prefixes an aria-hidden glyph + sr-only "Error:", so assert
    // the message is present rather than the exact textContent.
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Authorization request was denied.'
    )
    expect(onDone).not.toHaveBeenCalled()
  })

  test('surfaces the underlying error and stays on the form when the request fails', async () => {
    // Arrange — the transport throws (e.g. a network failure).
    runAuthedStub.mockRejectedValueOnce(new Error('Network unreachable'))
    const onDone = vi.fn()
    const { user } = renderCard(makeConsent(), onDone)

    // Act
    await user.click(screen.getByRole('button', { name: 'Approve' }))

    // Assert — the real error is shown (not the denial copy), flow not done.
    expect((await screen.findByRole('alert')).textContent).toContain('Network unreachable')
    expect(onDone).not.toHaveBeenCalled()
  })

  test('says to approve only recognized devices above the decision', () => {
    renderCard(makeConsent(), vi.fn())

    const footnote = screen.getByText('Only approve devices you recognize.')
    expect(
      footnote.compareDocumentPosition(screen.getByRole('button', { name: 'Decline' })) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  test('declines and finishes when the server records the denial', async () => {
    // Arrange
    runAuthedStub.mockResolvedValueOnce({ status: 'denied' })
    const onDone = vi.fn()
    const { user } = renderCard(makeConsent(), onDone)

    // Act
    await user.click(screen.getByRole('button', { name: 'Decline' }))

    // Assert — declining is a completed decision (onDone), not an error.
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1)
    })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('disables both actions while a decision is in flight', async () => {
    // Arrange — hold the transport pending so we can observe the in-flight UI.
    let resolveDecision!: (result: unknown) => void
    runAuthedStub.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveDecision = resolve
      })
    )
    const onDone = vi.fn()
    const { user } = renderCard(makeConsent(), onDone)

    // Act
    await user.click(screen.getByRole('button', { name: 'Approve' }))

    // Assert — both buttons disabled so a second click can't double-submit.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Approve' }).hasAttribute('disabled')).toBe(true)
    })
    expect(screen.getByRole('button', { name: 'Decline' }).hasAttribute('disabled')).toBe(true)
    expect(onDone).not.toHaveBeenCalled()

    // Settle so the component isn't left mid-flight.
    resolveDecision({ status: 'approved' })
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1)
    })
  })

  describe('device name', () => {
    test('shows the supplied name, read only', () => {
      renderCard(makeConsent({ deviceName: "Ada's laptop" }), vi.fn())
      expect(screen.getByText("Ada's laptop")).toBeDefined()
      expect(screen.queryByRole('textbox', { name: /Device name/ })).toBeNull()
    })
  })

  describe("a device that asks for one patient's records", () => {
    const patientConsent = makeConsent({
      startingScopes: ['patient/Observation.r', 'system/Condition.r'],
    })

    test('a device that asks for none gets no patient bar, and sends no patient', async () => {
      const approvalPayloads = recordApprovals()
      const { user } = renderCard(makeConsent(), vi.fn(), { options: [jordan] })

      expect(screen.queryByRole('button', { name: 'Select a Patient' })).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Approve' }))

      await waitFor(() => {
        expect(approvalPayloads).toEqual([{ approvedScopes: ['system/Observation.rs'] }])
      })
    })

    test('approving asks for the patient first, then sends them and a limit of them alone', async () => {
      const approvalPayloads = recordApprovals()
      const onDone = vi.fn()
      const { user } = renderCard(patientConsent, onDone, { options: [jordan] })

      await user.click(screen.getByRole('button', { name: 'Approve' }))
      expect(screen.getByRole('alert').textContent).toBe('Select a patient to continue.')
      expect(approvalPayloads).toEqual([])

      await user.click(screen.getByRole('button', { name: 'Select a Patient' }))
      expect(screen.queryByRole('option', { name: 'No patient' })).toBeNull()
      await user.click(screen.getByRole('option', { name: /Jordan Lee/ }))
      expect(screen.queryByRole('alert')).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Approve' }))

      await waitFor(() => {
        expect(onDone).toHaveBeenCalledTimes(1)
      })
      expect(approvalPayloads).toEqual([
        {
          approvedScopes: ['patient/Observation.r', 'system/Condition.r'],
          patient: 'pat-1',
          patientLimit: { kind: 'patients', ids: ['pat-1'] },
        },
      ])
    })

    test('a patient/ scope an all-patients wildcard covers is not sent, so asks for no patient', async () => {
      const approvalPayloads = recordApprovals()
      const { user } = renderCard(
        makeConsent({ startingScopes: ['patient/Observation.r', 'system/*.r'] }),
        vi.fn(),
        { options: [jordan] }
      )

      expect(screen.queryByRole('button', { name: 'Select a Patient' })).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Approve' }))

      await waitFor(() => {
        expect(approvalPayloads).toEqual([{ approvedScopes: ['system/*.r'] }])
      })
    })

    test.each([
      'patient/Observation.r',
      'patient/Observation.read',
      'patient/*.r',
      'patient/*.read',
    ])(
      '%s turned off and on again brings back the bar and the earlier pick',
      async (patientScope) => {
        const approvalPayloads = recordApprovals()
        const { user } = renderCard(makeConsent({ startingScopes: [patientScope] }), vi.fn(), {
          options: [jordan],
        })
        await pickJordan(user)

        await turnOffPatientAccess(user)
        expect(screen.queryByRole('button', { name: 'Jordan Lee' })).toBeNull()
        await user.click(screen.getByRole('checkbox', { name: /Read/ }))

        expect(screen.getByRole('button', { name: 'Jordan Lee' })).toBeDefined()
        await user.click(screen.getByRole('button', { name: 'Approve' }))
        await waitFor(() => {
          expect(approvalPayloads).toEqual([
            {
              approvedScopes: [patientScope],
              patient: 'pat-1',
              patientLimit: { kind: 'patients', ids: ['pat-1'] },
            },
          ])
        })
      }
    )

    test('turning off one of two patient/ scopes keeps the bar and the pick', async () => {
      const approvalPayloads = recordApprovals()
      const { user } = renderCard(
        makeConsent({ startingScopes: ['patient/Observation.r', 'patient/Condition.r'] }),
        vi.fn(),
        { options: [jordan] }
      )
      await pickJordan(user)

      await turnOffPatientAccess(user)

      expect(screen.getByRole('button', { name: 'Jordan Lee' })).toBeDefined()
      await user.click(screen.getByRole('button', { name: 'Approve' }))
      await waitFor(() => {
        expect(approvalPayloads).toEqual([
          {
            approvedScopes: [expect.stringMatching(/^patient\/(Observation|Condition)\.r$/)],
            patient: 'pat-1',
            patientLimit: { kind: 'patients', ids: ['pat-1'] },
          },
        ])
      })
    })

    test.each([
      ['no longer lists them', { options: [{ id: 'pat-2', displayName: 'Sam Rivera' }] }, null],
      ['fails', { error: new Error('Server unreachable') }, /Server unreachable/],
    ])(
      'the picked patient stays named, and is sent, when a later search %s',
      async (_case, laterRead, failure) => {
        const approvalPayloads = recordApprovals()
        const { user, readPatients } = renderCard(patientConsent, vi.fn(), { options: [jordan] })
        await pickJordan(user)

        readPatients(laterRead)

        expect(screen.getByRole('button', { name: 'Jordan Lee' })).toBeDefined()
        expect(screen.queryByText(/Turn off patient access/)).toBeNull()
        expect(failure === null || screen.getAllByText(failure).length > 0).toBe(true)
        await user.click(screen.getByRole('button', { name: 'Approve' }))
        await waitFor(() => {
          expect(approvalPayloads).toEqual([
            {
              approvedScopes: ['patient/Observation.r', 'system/Condition.r'],
              patient: 'pat-1',
              patientLimit: { kind: 'patients', ids: ['pat-1'] },
            },
          ])
        })
      }
    )

    test('turning the patient/ access off takes the bar away and sends no patient', async () => {
      const approvalPayloads = recordApprovals()
      const { user } = renderCard(patientConsent, vi.fn(), { options: [jordan] })
      await pickJordan(user)

      await turnOffPatientAccess(user)

      expect(screen.queryByRole('button', { name: 'Jordan Lee' })).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Approve' }))
      await waitFor(() => {
        expect(approvalPayloads).toEqual([{ approvedScopes: ['system/Condition.r'] }])
      })
    })

    test.each([
      ['a server with no patients', {}, /This server has no patients to choose from/],
      ['patients that could not be read', { error: new Error('Forbidden') }, /Forbidden/],
    ])(
      '%s says so and what to turn off, and the rest can be approved',
      async (_case, read, why) => {
        const approvalPayloads = recordApprovals()
        const { user } = renderCard(patientConsent, vi.fn(), read)

        expect(screen.getAllByText(why)).not.toHaveLength(0)
        expect(screen.getByText(/Turn off patient access below to allow the rest\./)).toBeDefined()

        await user.click(screen.getByRole('button', { name: 'Approve' }))
        expect(screen.queryByText('Select a patient to continue.')).toBeNull()
        expect(approvalPayloads).toEqual([])

        await turnOffPatientAccess(user)
        await user.click(screen.getByRole('button', { name: 'Approve' }))
        await waitFor(() => {
          expect(approvalPayloads).toEqual([{ approvedScopes: ['system/Condition.r'] }])
        })
      }
    )
  })

  describe('a browser pairing', () => {
    /** The Owner's scopes, which a pairing requests and may be granted up to. */
    const ownerScopes = ['system/*.cruds', 'wildflower/*.cruds', 'wildflower/launch']

    /** A remote browser's pairing, as the Owner opens it: everything ticked. */
    const browserConsent = makeConsent({
      kind: 'browser',
      clientId: 'cb9bbe139845cae9654b7909d60d274f',
      clientName: 'Wildflower Browsers',
      deviceName: 'Firefox on Linux',
      startingScopes: ownerScopes,
      allowedScopes: ownerScopes,
    })

    test('says a browser wants to sign in, by its name, marked remote, with no application', () => {
      renderCard(browserConsent, vi.fn())

      expect(screen.getByText('A browser wants to sign in to your server.')).toBeDefined()
      expect(screen.getByText('Firefox on Linux')).toBeDefined()
      expect(screen.getByText('Remote')).toBeDefined()
      expect(
        screen.getByText('Only approve a browser you recognize. It signs in for 24 hours.')
      ).toBeDefined()
      expect(screen.queryByText('Wildflower Browsers')).toBeNull()
      expect(screen.queryByText('A new device is requesting access to your account.')).toBeNull()
    })

    test('approves everything it opens with ticked', async () => {
      const approvalPayloads = recordApprovals()
      const onDone = vi.fn()
      const { user } = renderCard(browserConsent, onDone)

      await user.click(screen.getByRole('button', { name: 'Approve' }))

      await waitFor(() => {
        expect(onDone).toHaveBeenCalledTimes(1)
      })
      expect(approvalPayloads).toEqual([{ approvedScopes: ownerScopes }])
    })

    test('never asks for a patient, even holding a patient/ scope', async () => {
      const approvalPayloads = recordApprovals()
      const { user } = renderCard(
        { ...browserConsent, startingScopes: ['patient/Observation.rs'] },
        vi.fn(),
        { options: [jordan] }
      )

      expect(screen.queryByRole('button', { name: 'Select a Patient' })).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Approve' }))

      await waitFor(() => {
        expect(approvalPayloads).toEqual([{ approvedScopes: ['patient/Observation.rs'] }])
      })
    })
  })
})

// Helpers

/** The patient the patient tests pick. */
const jordan = { id: 'pat-1', displayName: 'Jordan Lee' }

const pickJordan = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await user.click(screen.getByRole('button', { name: 'Select a Patient' }))
  await user.click(screen.getByRole('option', { name: /Jordan Lee/ }))
}

/** Turn off the card's first `patient/` interaction: the first statement's Read. */
const turnOffPatientAccess = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  const [patientRead] = screen.getAllByRole('button', { name: /^Read$/ })
  if (patientRead === undefined) throw new Error('the card shows no Read statement')
  await user.click(patientRead)
  await user.click(screen.getByRole('checkbox', { name: /Read/ }))
}

/** Let the next approval reach a server that records it; returns the bodies it received. */
const recordApprovals = (): readonly unknown[] => {
  const approvalPayloads: unknown[] = []
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test stub: only `devices.ApproveDeviceConsent` is touched on this path
  const clientLayer = Layer.succeed(AuthorizationServerHttpApiClient, {
    devices: {
      ApproveDeviceConsent: (input: { readonly payload: unknown }) => {
        approvalPayloads.push(input.payload)
        return Effect.succeed({ status: 'approved' })
      },
    },
  } as unknown as AuthorizationServerHttpApiClient['Type'])
  runAuthedStub.mockImplementationOnce((effect) =>
    Effect.runPromise(
      Effect.provide(
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test runner: the mutation's Effect needs only the stubbed client
        effect as Effect.Effect<unknown, never, AuthorizationServerHttpApiClient>,
        clientLayer
      )
    )
  )
  return approvalPayloads
}

const makeConsent = (overrides?: Partial<DeviceConsent>): DeviceConsent => ({
  kind: 'device',
  userCode: 'BCDF-GHJK',
  clientId: 'cli.acme.example',
  clientName: 'Acme CLI',
  deviceName: null,
  startingScopes: ['system/Observation.rs'],
  // The client is allowed a wider set — device consent is expandable.
  allowedScopes: ['system/*.cruds'],
  missingApprovalScopes: [],
  ...overrides,
})

/** The card on a real decision mutation over the stubbed runner. */
const CardOnStubbedRunner = ({
  consent,
  patients,
  onDone,
}: Pick<
  ComponentProps<typeof DeviceConsentCard>,
  'consent' | 'patients' | 'onDone'
>): JSX.Element => {
  const consentMutation = useMutation(deviceConsentMutationOptions(useRunAuthed()))
  return (
    <DeviceConsentCard
      consent={consent}
      consentMutation={consentMutation}
      patients={patients}
      onDone={onDone}
    />
  )
}

const renderCard = (
  consent: DeviceConsent,
  onDone: () => void,
  patients: Partial<PatientOptionsState> = {}
): {
  readonly user: ReturnType<typeof userEvent.setup>
  /** Re-render the card as its composer does once another patient search lands. */
  readonly readPatients: (read: Partial<PatientOptionsState>) => void
} => {
  const queryClient = new QueryClient()
  const user = userEvent.setup()
  const wrapper = ({ children }: { readonly children: ReactNode }): JSX.Element => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const cardWith = (read: Partial<PatientOptionsState>): JSX.Element => (
    <CardOnStubbedRunner
      consent={consent}
      patients={{ options: [], loading: false, error: null, ...read }}
      onDone={onDone}
    />
  )
  const { rerender } = render(cardWith(patients), { wrapper })
  return {
    user,
    readPatients: (read) => {
      rerender(cardWith(read))
    },
  }
}
