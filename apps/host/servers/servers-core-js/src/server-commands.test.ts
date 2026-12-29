import { Cause, DateTime, Effect, Either, Exit, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import golden from '../../servers-wire-golden.json' with { type: 'json' }
import { enableBackgroundSessionRecovery } from './background-session-recovery.ts'
import * as CertificateState from './certificate-state.ts'
import * as EnteredCredentials from './entered-credentials.ts'
import * as EnteredRelay from './entered-relay.ts'
import { HostCommandFailed, TauriInvoke } from './host-commands.ts'
import * as ListedServer from './listed-server.ts'
import * as RunPolicyChoice from './run-policy-choice.ts'
import * as RunPolicy from './run-policy.ts'
import {
  addServer,
  asksForClaimCodeDetails,
  denyNotifiedConsent,
  listServers,
  openNotifiedConsent,
  removeServer,
  setServerCredentials,
  setServerRunPolicy,
  updateServer,
} from './server-commands.ts'
import * as ServerStatus from './server-status.ts'

/** One invoke the fake host saw. */
interface SeenInvoke {
  readonly command: string
  readonly args: Readonly<Record<string, unknown>> | undefined
}

/**
 * Run `effect` against a host that answers every command with `answer`, and
 * return its exit with the invokes the host saw.
 */
const runAgainstHostAnswering = async <A, E>(
  effect: Effect.Effect<A, E, TauriInvoke>,
  answer: () => Promise<unknown>
): Promise<{ readonly exit: Exit.Exit<A, E>; readonly seen: readonly SeenInvoke[] }> => {
  const seen: SeenInvoke[] = []
  const exit = await Effect.runPromiseExit(
    Effect.provideService(effect, TauriInvoke, (command, args) => {
      seen.push({ command, args })
      return answer()
    })
  )
  return { exit, seen }
}

/** The error `exit` failed with, or `undefined` when it succeeded. */
const failureOf = <A, E>(exit: Exit.Exit<A, E>): E | undefined =>
  Exit.isFailure(exit) ? Option.getOrUndefined(Cause.failureOption(exit.cause)) : undefined

const utc = (iso: string): DateTime.Utc => DateTime.unsafeMake(iso)

describe('ServerStatus', () => {
  const decode = (status: unknown): ServerStatus.Type =>
    Schema.decodeUnknownSync(ServerStatus.Schema)(status)

  it('should decode a running status with its start and health', () => {
    // Act
    const status = decode(golden.serverStatuses.runningAndReachable)

    // Assert
    expect(status).toMatchObject({
      runState: 'running',
      runningSince: utc('2026-10-06T17:00:00Z'),
    })
    expect(ServerStatus.healthOf(status)).toEqual(
      Option.some({ kind: 'reachable', status: 'pass' })
    )
    expect(ServerStatus.lastStopOf(status)).toEqual(Option.none())
  })

  it('should decode the newest consent waiting on a running server', () => {
    // Act
    const status = decode(golden.serverStatuses.runningWithAPendingConsent)

    // Assert
    expect(ServerStatus.pendingConsentOf(status)).toEqual(
      Option.some({ kind: 'oauth', id: 'req-1', requesterName: 'Lifting' })
    )
    expect(
      ServerStatus.pendingConsentOf(decode(golden.serverStatuses.runningAndReachable))
    ).toEqual(Option.none())
  })

  it('should decode a starting status with no health yet', () => {
    const status = decode(golden.serverStatuses.startingUnchecked)
    expect(status.runState).toBe('starting')
    expect(ServerStatus.healthOf(status)).toEqual(Option.none())
  })

  it("should decode a running server's unreachable health with its error", () => {
    const status = decode(golden.serverStatuses.runningUnreachable)
    expect(ServerStatus.healthOf(status)).toEqual(
      Option.some({ kind: 'unreachable', error: 'the relay answered 502' })
    )
  })

  it.each(Object.entries(golden.serverStatuses))(
    'should say whether %s is unreachable while it orders a certificate',
    (name, status) => {
      expect(ServerStatus.isUnreachableWhileOrdering(decode(status))).toBe(
        name === 'runningCacheFailed'
      )
    }
  )

  it('should decode a server that never ran as stopped with no last stop', () => {
    const status = decode(golden.serverStatuses.neverRun)
    expect(status.runState).toBe('stopped')
    expect(ServerStatus.lastStopOf(status)).toEqual(Option.none())
  })

  it('should decode a failed run with its error', () => {
    const status = decode(golden.serverStatuses.stoppedWithAnError)
    expect(ServerStatus.lastStopOf(status)).toEqual(
      Option.some({
        reason: 'endedOnItsOwn',
        platformReason: Option.none(),
        error: Option.some("the server's config couldn't be built"),
        stoppedAt: utc('2026-10-06T17:03:00Z'),
      })
    )
  })

  it("should decode the platform's reason for a stop the platform made", () => {
    const status = decode(golden.serverStatuses.stoppedByThePlatform)
    expect(
      ServerStatus.lastStopOf(status).pipe(Option.flatMap((stop) => stop.platformReason))
    ).toEqual(Option.some('platformTimeout'))
  })

  it('should decode a run stopped by its policy ending', () => {
    const status = decode(golden.serverStatuses.stoppedAsItsPolicyEnded)
    expect(ServerStatus.lastStopOf(status).pipe(Option.map((stop) => stop.reason))).toEqual(
      Option.some('policyInactive')
    )
  })

  it('should refuse a running status without its start, and an unknown run state', () => {
    // Arrange
    const { runningSince: _runningSince, ...withoutStart } =
      golden.serverStatuses.runningAndReachable

    // Act
    const decoded = [withoutStart, { domain: 'turing.relay.example.com', runState: 'paused' }].map(
      (payload) => ServerStatus.decodeEvent(payload)
    )

    // Assert
    for (const either of decoded) expect(Either.isLeft(either)).toBe(true)
  })
})

describe('RunPolicy', () => {
  it('should decode every policy the host stores', () => {
    // Act
    const policies = golden.runPolicies.map((policy) =>
      Schema.decodeUnknownSync(RunPolicy.Schema)(policy)
    )

    // Assert
    expect(policies.map((policy) => policy.kind)).toEqual(['off', 'whileOpen', 'until', 'always'])
    expect(RunPolicy.deadlineOf(policies[2])).toEqual(Option.some(utc('2026-10-06T17:42:00Z')))
  })

  it('should say an until has ended at and after its deadline only', () => {
    // Arrange
    const until = Schema.decodeUnknownSync(RunPolicy.Schema)(golden.runPolicies[2])

    // Act / Assert
    expect(RunPolicy.hasEndedAt(until, utc('2026-10-06T17:41:59Z'))).toBe(false)
    expect(RunPolicy.hasEndedAt(until, utc('2026-10-06T17:42:00Z'))).toBe(true)
    expect(RunPolicy.hasEndedAt({ kind: 'always' }, utc('2026-10-06T17:42:00Z'))).toBe(false)
  })

  it('should refuse the old whileInUse kind', () => {
    expect(Schema.decodeUnknownOption(RunPolicy.Schema)({ kind: 'whileInUse' })).toEqual(
      Option.none()
    )
  })
})

describe('RunPolicyChoice', () => {
  it('should decode every choice the host takes, and refuse a duration of zero', () => {
    // Act
    const choices = golden.runPolicyChoices.map((choice) =>
      Schema.decodeUnknownSync(RunPolicyChoice.Schema)(choice)
    )

    // Assert
    expect(choices).toEqual(golden.runPolicyChoices)
    expect(Schema.decodeUnknownOption(RunPolicyChoice.Schema)({ kind: 'for', seconds: 0 })).toEqual(
      Option.none()
    )
  })
})

describe('listServers', () => {
  it('should invoke servers_list and decode each listed server', async () => {
    // Act
    const { exit, seen } = await runAgainstHostAnswering(listServers, () =>
      Promise.resolve(golden.listedServers)
    )

    // Assert
    expect(seen).toEqual([{ command: 'servers_list', args: undefined }])
    expect(Exit.isSuccess(exit)).toBe(true)
    const servers = Exit.isSuccess(exit) ? exit.value : []
    expect(servers.map((server) => server.domain)).toEqual([
      'turing.relay.example.com',
      'lab.rathole.example.com',
    ])
    expect(servers[1]?.status.runState).toBe('stopped')
    expect(servers[0]?.relay).toEqual({
      kind: 'selfHostedWildflower',
      baseUrl: 'https://relay.example.com/',
    })
  })

  it("should fail with the host's refusal when servers.json can't be read", async () => {
    // Act
    const { exit } = await runAgainstHostAnswering(listServers, () =>
      Promise.reject(golden.commandErrors[1])
    )

    // Assert
    const error = failureOf(exit)
    expect(error).toBeInstanceOf(HostCommandFailed)
    const refusal = error instanceof HostCommandFailed ? error.refusal : Option.none()
    expect(refusal).toEqual(Option.some(golden.commandErrors[1]))
  })
})

describe('EnteredRelay', () => {
  it('should take each relay the host decodes, a pin included', () => {
    // Act
    const relays = Object.values(golden.enteredRelays).map((relay) =>
      Schema.decodeUnknownSync(EnteredRelay.Schema)(relay)
    )

    // Assert
    expect(relays).toEqual(Object.values(golden.enteredRelays))
  })

  it('should refuse a rathole relay without its domain, and a pin without its key', () => {
    // Arrange
    const { domain: _domain, ...ratholeWithoutDomain } = golden.enteredRelays.rathole
    const pinWithoutKey = {
      ...golden.enteredRelays.selfHostedWildflowerPinned,
      pin: { remoteAddr: 'relay.example.com:2333' },
    }

    // Act
    const decoded = [ratholeWithoutDomain, pinWithoutKey].map((relay) =>
      Schema.decodeUnknownEither(EnteredRelay.Schema)(relay)
    )

    // Assert
    for (const either of decoded) expect(Either.isLeft(either)).toBe(true)
  })
})

describe('EnteredCredentials', () => {
  it('should take each kind of credentials the host decodes', () => {
    // Act
    const credentials = Object.values(golden.enteredCredentials).map((entered) =>
      Schema.decodeUnknownSync(EnteredCredentials.Schema)(entered)
    )

    // Assert
    expect(credentials).toEqual(Object.values(golden.enteredCredentials))
  })

  it('should refuse a claim code without its code, details without their email, and a token without its tunnel name', () => {
    // Arrange
    const malformed = [
      { kind: 'claimCode' },
      { kind: 'claimCode', code: golden.enteredCredentials.claimCode.code, details: {} },
      { kind: 'token', token: golden.enteredCredentials.token.token },
      { kind: 'claim', code: golden.enteredCredentials.claimCode.code },
    ]

    // Act
    const decoded = malformed.map((entered) =>
      Schema.decodeUnknownEither(EnteredCredentials.Schema)(entered)
    )

    // Assert
    for (const either of decoded) expect(Either.isLeft(either)).toBe(true)
  })
})

describe('addServer', () => {
  it.each(Object.entries(golden.enteredRelays))(
    'should send server_add the %s relay as the host reads it, and answer the domain',
    async (_name, entered) => {
      // Arrange
      const relay = Schema.decodeUnknownSync(EnteredRelay.Schema)(entered)
      // A rathole relay offers no claim codes, so the page sends a token for it.
      const credentials = Schema.decodeUnknownSync(EnteredCredentials.Schema)(
        relay.kind === 'rathole'
          ? golden.enteredCredentials.token
          : golden.enteredCredentials.claimCode
      )

      // Act
      const { exit, seen } = await runAgainstHostAnswering(addServer({ relay, credentials }), () =>
        Promise.resolve('turing.relay.example.com')
      )

      // Assert
      expect(seen).toEqual([{ command: 'server_add', args: { relay: entered, credentials } }])
      expect(exit).toEqual(Exit.succeed('turing.relay.example.com'))
    }
  )

  it.each(Object.entries(golden.enteredCredentials))(
    'should send server_add %s credentials as the host reads them',
    async (_name, entered) => {
      // Arrange
      const credentials = Schema.decodeUnknownSync(EnteredCredentials.Schema)(entered)

      // Act
      const { seen } = await runAgainstHostAnswering(
        addServer({ relay: { kind: 'wildflowerOfficial' }, credentials }),
        () => Promise.resolve('turing.relay.example.com')
      )

      // Assert
      expect(seen).toEqual([
        {
          command: 'server_add',
          args: { relay: golden.enteredRelays.wildflowerOfficial, credentials: entered },
        },
      ])
    }
  )

  it.each(Object.values(golden.enrolmentErrors))(
    "should fail with the host's $kind refusal",
    async (error) => {
      // Act
      const { exit } = await runAgainstHostAnswering(
        addServer({
          relay: { kind: 'wildflowerOfficial' },
          credentials: { kind: 'token', tunnelName: 'turing', token: 'tunnel-token' },
        }),
        () => Promise.reject(error)
      )

      // Assert
      const failure = failureOf(exit)
      const refusal = failure instanceof HostCommandFailed ? failure.refusal : Option.none()
      expect(refusal).toEqual(Option.some(error))
    }
  )

  it.each(Object.values(golden.enrolmentErrors))(
    'should ask for claim code details only for the $kind refusal that says so',
    async (error) => {
      // Act
      const { exit } = await runAgainstHostAnswering(
        addServer({
          relay: { kind: 'wildflowerOfficial' },
          credentials: { kind: 'claimCode', code: 'ABCD-EFGH' },
        }),
        () => Promise.reject(error)
      )

      // Assert
      const failure = failureOf(exit)
      expect(failure !== undefined && asksForClaimCodeDetails(failure)).toBe(
        error.kind === 'claimCodeNeedsDetails'
      )
    }
  )
})

describe('the server commands', () => {
  it('should send each command its camelCase arguments', async () => {
    // Act
    const runs = await Promise.all([
      runAgainstHostAnswering(
        setServerRunPolicy({
          domain: 'turing.relay.example.com',
          choice: { kind: 'for', seconds: 1800 },
        }),
        () => Promise.resolve(golden.runPolicies[2])
      ),
      runAgainstHostAnswering(
        updateServer({
          domain: 'turing.relay.example.com',
          launcherUrl: 'http://localhost:5200/app',
          authorizationUrl: 'http://localhost:5300/authorization/',
          certificateAuthority: 'letsEncryptStaging',
        }),
        () => Promise.resolve(null)
      ),
      runAgainstHostAnswering(
        setServerCredentials({ domain: 'turing.relay.example.com', token: 'tunnel-token' }),
        () => Promise.resolve(null)
      ),
      runAgainstHostAnswering(removeServer({ domain: 'turing.relay.example.com' }), () =>
        Promise.resolve(null)
      ),
      runAgainstHostAnswering(
        enableBackgroundSessionRecovery({
          serviceLabel: 'Wildflower server is running',
          foregroundServiceType: 'shortService',
        }),
        () => Promise.resolve(null)
      ),
      runAgainstHostAnswering(openNotifiedConsent({ notificationId: 1_534_013_825 }), () =>
        Promise.resolve(null)
      ),
      runAgainstHostAnswering(denyNotifiedConsent({ notificationId: 1_534_013_825 }), () =>
        Promise.resolve(null)
      ),
    ])

    // Assert
    expect(runs.map((run) => run.seen)).toEqual([
      [
        {
          command: 'server_set_run_policy',
          args: { domain: 'turing.relay.example.com', choice: { kind: 'for', seconds: 1800 } },
        },
      ],
      [
        {
          command: 'server_update',
          args: {
            domain: 'turing.relay.example.com',
            launcherUrl: 'http://localhost:5200/app',
            authorizationUrl: 'http://localhost:5300/authorization/',
            certificateAuthority: 'letsEncryptStaging',
          },
        },
      ],
      [
        {
          command: 'server_set_credentials',
          args: { domain: 'turing.relay.example.com', token: 'tunnel-token' },
        },
      ],
      [{ command: 'server_remove', args: { domain: 'turing.relay.example.com' } }],
      [
        {
          command: 'plugin:background-service|configure_recovery',
          args: {
            enabled: true,
            config: {
              serviceLabel: 'Wildflower server is running',
              foregroundServiceType: 'shortService',
            },
          },
        },
      ],
      [{ command: 'server_open_notified_consent', args: { notificationId: 1_534_013_825 } }],
      [{ command: 'server_deny_notified_consent', args: { notificationId: 1_534_013_825 } }],
    ])
    expect(runs[0]?.exit).toEqual(Exit.succeed({ kind: 'until', at: utc('2026-10-06T17:42:00Z') }))
  })
})

describe('ListedServer', () => {
  it("should replace a listed server's status, and its certificate, with a newer one", () => {
    // Arrange
    const [turing] = Schema.decodeUnknownSync(Schema.Array(ListedServer.Schema))(
      golden.listedServers
    )
    const stopped = Schema.decodeUnknownSync(ServerStatus.Schema)(
      golden.serverStatuses.stoppedWithAnError
    )

    // Act
    const updated = ListedServer.withStatus(turing, stopped)

    // Assert
    expect(updated.status).toBe(stopped)
    expect(updated.runPolicy).toBe(turing.runPolicy)
    expect(updated.certificate).toBe(stopped.certificate)
    expect(updated.certificate.status).toBe('expired')
  })

  it("should take a run's certificate state from a newer status", () => {
    // Arrange
    const [turing] = Schema.decodeUnknownSync(Schema.Array(ListedServer.Schema))(
      golden.listedServers
    )
    const renewalFailed = Schema.decodeUnknownSync(ServerStatus.Schema)(
      golden.serverStatuses.runningRenewalFailed
    )

    // Act
    const updated = ListedServer.withStatus(turing, renewalFailed)

    // Assert
    expect(updated.certificate.status).toBe('renewalDue')
  })

  it("should decode a stopped server's lapsed certificate as expired, in its status too", () => {
    // Act
    const [, lab] = Schema.decodeUnknownSync(Schema.Array(ListedServer.Schema))(
      golden.listedServers
    )

    // Assert
    expect(lab.certificate.status).toBe('expired')
    expect(lab.certificate.issuer).toBe('letsEncryptStaging')
    expect(lab.certificate.lastError).toEqual(Option.none())
    expect(lab.status.certificate).toEqual(lab.certificate)
  })
})

describe('CertificateState', () => {
  const certificateOf = (status: unknown): CertificateState.Type =>
    Schema.decodeUnknownSync(ServerStatus.Schema)(status).certificate

  it("should decode a run's certificate that needs no renewal with its validity and fingerprint", () => {
    // Act
    const certificate = certificateOf(golden.serverStatuses.runningAndReachable)

    // Assert
    expect(certificate).toEqual({
      status: 'noRenewalNeeded',
      issuer: 'letsEncrypt',
      held: Option.some({
        notBefore: utc('2026-10-01T00:00:00Z'),
        notAfter: utc('2026-12-30T00:00:00Z'),
        fingerprint: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
      }),
      lastError: Option.none(),
    })
  })

  it('should decode a rate limit with when to retry, and a failed challenge with its detail', () => {
    // Act
    const rateLimited = certificateOf(golden.serverStatuses.runningUnreachable)
    const challengeFailed = certificateOf(golden.serverStatuses.runningRenewalFailed)

    // Assert
    expect(rateLimited.lastError).toEqual(
      Option.some({ kind: 'rateLimited', retryAfter: Option.some(utc('2026-10-06T17:59:00Z')) })
    )
    expect(rateLimited.status).toBe('orderFailing')
    expect(challengeFailed.lastError).toEqual(
      Option.some({ kind: 'challengeFailed', detail: Option.some('Connection refused') })
    )
  })

  it('should read when to retry only from a rate limit that said when', () => {
    // Arrange
    const rateLimited = certificateOf(golden.serverStatuses.runningUnreachable)
    const saidNotWhen: CertificateState.Type = {
      ...rateLimited,
      lastError: Option.some({ kind: 'rateLimited', retryAfter: Option.none() }),
    }
    const others = [
      saidNotWhen,
      certificateOf(golden.serverStatuses.runningRenewalFailed),
      certificateOf(golden.serverStatuses.runningAndReachable),
    ]

    // Act
    const retryAfter = CertificateState.retryAfterOf(rateLimited)

    // Assert
    expect(retryAfter).toEqual(Option.some(utc('2026-10-06T17:59:00Z')))
    for (const certificate of others) {
      expect(CertificateState.retryAfterOf(certificate)).toEqual(Option.none())
    }
  })

  it("should decode a starting run's unreachable CA with its message", () => {
    // Act
    const certificate = certificateOf(golden.serverStatuses.startingCaUnreachable)

    // Assert
    expect(certificate.lastError).toEqual(
      Option.some({
        kind: 'caUnreachable',
        message: 'http request error: io error: Connection refused',
      })
    )
    expect(certificate.held).toEqual(Option.none())
  })

  it("should decode a cache fault as the cache's, while the run is still ordering", () => {
    // Act
    const certificate = certificateOf(golden.serverStatuses.runningCacheFailed)

    // Assert
    expect(certificate.status).toBe('ordering')
    expect(certificate.lastError).toEqual(
      Option.some({ kind: 'cache', message: 'account cache store: disk full' })
    )
  })

  it("should decode what a stopped server's cache says, an unreadable cache included", () => {
    // Act
    const lapsed = certificateOf(golden.serverStatuses.stoppedWithAnError)
    const unreadable = certificateOf(golden.serverStatuses.stoppedByThePlatform)
    const notIssued = certificateOf(golden.serverStatuses.neverRun)

    // Assert
    expect(lapsed.status).toBe('expired')
    expect(unreadable.status).toBe('cacheUnreadable')
    expect(unreadable.lastError).toEqual(
      Option.some({
        kind: 'cache',
        message: 'reading the certificate cache failed: Permission denied (os error 13)',
      })
    )
    expect(notIssued.status).toBe('notIssued')
    expect(notIssued.held).toEqual(Option.none())
  })
})
