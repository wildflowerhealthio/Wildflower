import { ErrorBanner, TextField } from '@wildflowerhealthio/react-tundraish'
import { Effect, Either } from 'effect'
import { useState, type JSX, type SubmitEvent } from 'react'

import {
  decodeFhirBaseUrl,
  redirectToSignIn,
  smartSignInLayer,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  MENU_COPY,
  RELAY_GROUP_NAME,
  RELAY_NAME_DESCRIPTION,
  RELAY_NAME_LABEL,
  RELAY_NAME_PLACEHOLDER,
  serverPresetGroupsFor,
  serverUrlForFreeEntry,
  serverUrlForRelayEntry,
  type ServerPresetGroup,
} from '@wildflowerhealthio/smart-app-core'

import { type ConnectOrigin, useConnectFlow } from './connect-context.ts'
import { ConnectProvider } from './connect-provider.tsx'
import { signInProblem } from './sign-in-problem.ts'
import styles from './connect-menu.module.css'

/**
 * Props for a {@link ConnectMenu} that launches a SMART app: it connects by
 * Standalone SMART App Launch against a FHIR R4 base.
 */
interface FhirR4ConnectMenuProps {
  readonly target: 'fhir-r4'
  /** The app's registered OAuth client id, passed through to the SMART launch. */
  readonly clientId: string
  /** The scopes the app requests on the SMART path. */
  readonly scope: string
  /**
   * The OAuth redirect target — the app root that serves `index.html` and
   * completes the sign-in (`appRootRedirectUri`). Shared with the EHR
   * launch's callback.
   */
  readonly redirectUri: string
  /** The one-click choices, grouped by server; defaults to the target's {@link serverPresetGroupsFor}. */
  readonly presetGroups?: readonly ServerPresetGroup[]
  /**
   * Why the last launch failed, when the page was reached by failing one —
   * the failure the app root's `RootArrival` carries. Shown at the top of the
   * menu until the reader starts another connect.
   */
  readonly arrivalProblem?: string | Error
}

/**
 * Props for a {@link ConnectMenu} that signs the Wildflower launcher in to a
 * server. The menu picks the server, from its preset groups and its entries;
 * the caller runs the sign-in.
 */
interface WildflowerConnectMenuProps {
  readonly target: 'wildflower'
  /** The one-click choices, grouped by server; defaults to the target's {@link serverPresetGroupsFor}. */
  readonly presetGroups?: readonly ServerPresetGroup[]
  /**
   * Sign in to the server at `url`, a FHIR base in `normalizeServerUrl`'s
   * canonical form: the server's origin for the relay pick (a Wildflower
   * server serves FHIR at its root), whatever the reader typed for
   * the free entry, and the preset's URL for a preset. The sign-in's
   * discovery reads which kind of server it is.
   * Resolves to a problem to show in the menu's error banner, or `undefined`
   * once the page is leaving for the authorization server; a rejection is
   * shown as its message.
   */
  readonly connect: (url: string) => Promise<string | undefined>
  /**
   * Why a sign-in failed before the page loaded (the redemption the page ran
   * at boot). Shown at the top of the menu until the reader starts another
   * connect.
   */
  readonly arrivalProblem?: string
  /**
   * The server the page is already pointed at, if any: the menu offers a
   * "Sign in to …" row for it at the top, through the same sign-in as a
   * pick. `blockedReason` is why this page cannot reach it (a plain-http server
   * from an https page), shown in the row with the button disabled.
   */
  readonly chosenServer?: { readonly url: string; readonly blockedReason?: string }
  /** The one-click choices, grouped by server; defaults to `serverPresetGroupsFor('wildflower')`. */
  readonly presetGroups?: readonly ServerPresetGroup[]
}

/**
 * Props for {@link ConnectMenu}, discriminated by what it connects: see
 * `smart-app-core`'s `ConnectTarget`.
 */
type ConnectMenuProps = FhirR4ConnectMenuProps | WildflowerConnectMenuProps

/**
 * The standalone connect menu: first a relay name entry for a server reached
 * through the official Wildflower relay, then buttons grouped under each known
 * server's name and address, then, last, a free-entry URL for any other
 * server. What picking one does is the `target`'s: a Standalone SMART
 * App Launch against a FHIR base for `fhir-r4`, the caller's sign-in to the
 * picked URL for `wildflower` (a server's API base, or a preset's URL).
 *
 * @remarks
 * The free-entry input is a plain `type="text"` with its own validation via
 * `normalizeServerUrl`: a browser/jsdom `type="url"` runs HTML5 constraint
 * validation that blocks the submit handler before it runs, which would mask our
 * own message. An `unreachable` probe (CORS/network) surfaces as an error with
 * the menu still available to retry — never a silent open-access connection.
 * An `unusable` probe (a SMART configuration whose endpoints this page will not
 * use) surfaces the same way, with its reason.
 *
 * Every sign-in the menu starts runs in the `ConnectProvider` above it, which
 * holds the one connect state: the `wildflower` target's page renders its own,
 * and the `fhir-r4` menu brings one along. The `arrivalProblem` shows at the top
 * until the reader starts a connect; a connect's own problem shows beside where
 * it started, at the top for the chosen server and at the bottom for a pick.
 *
 * Each entry's validation message sits in its own form, beside the field it
 * is about; what happens once a connect starts shows in a banner beside
 * where it started, as above.
 *
 * The heading is an `h2`: the menu sits inside an app's landing page, whose
 * `h1` is the app's name.
 */
const ConnectMenu = (props: ConnectMenuProps): JSX.Element =>
  props.target === 'fhir-r4' ? (
    <ConnectProvider connect={(serverUrl) => launchAgainst(serverUrl, props)}>
      <Menu {...props} />
    </ConnectProvider>
  ) : (
    <Menu {...props} />
  )

/**
 * Leave for a standalone SMART launch against the FHIR base at `serverUrl`,
 * resolving to a problem to show or `undefined` once the page is leaving.
 */
const launchAgainst = (
  serverUrl: string,
  { clientId, scope, redirectUri }: FhirR4ConnectMenuProps
): Promise<string | undefined> =>
  redirectToSignIn(
    { fhirBaseUrl: decodeFhirBaseUrl(serverUrl), clientId, scope, redirectUri },
    undefined
  ).pipe(
    Effect.provide(smartSignInLayer(window)),
    Effect.match({
      onFailure: (failure) => failure.reason,
      onSuccess: (support) => signInProblem(serverUrl, support),
    }),
    Effect.runPromise
  )

/** The menu itself, starting its sign-ins in the {@link ConnectProvider} above. */
const Menu = (props: ConnectMenuProps): JSX.Element => {
  const connectFlow = useConnectFlow()
  const { state } = connectFlow
  const [relayName, setRelayName] = useState('')
  const [freeEntryUrl, setFreeEntryUrl] = useState('')
  const [relayProblem, setRelayProblem] = useState<string | undefined>(undefined)
  const [freeEntryProblem, setFreeEntryProblem] = useState<string | undefined>(undefined)
  const [arrivalProblemShown, setArrivalProblemShown] = useState(true)

  const launching = state.kind === 'launching'
  const chosenServer = props.target === 'wildflower' ? props.chosenServer : undefined
  const copy = MENU_COPY[props.target]
  const presetGroups = props.presetGroups ?? serverPresetGroupsFor(props.target)

  /**
   * Connect to `serverUrl` the target's way, resolving to a problem to show or
   * `undefined` once the page is leaving.
   */
  const startConnecting = (serverUrl: string): Promise<string | undefined> =>
    props.target === 'fhir-r4'
      ? redirectToSignIn(
          {
            fhirBaseUrl: decodeFhirBaseUrl(serverUrl),
            clientId: props.clientId,
            scope: props.scope,
            redirectUri: props.redirectUri,
          },
          undefined
        ).pipe(
          Effect.provide(smartSignInLayer(window)),
          Effect.match({
            onFailure: (failure) => failure.reason,
            onSuccess: (support) => signInProblem(serverUrl, support),
          }),
          Effect.runPromise
        )
      : props.connect(serverUrl)

  const connectTo = (serverUrl: string, from: ConnectOrigin = 'pick'): void => {
    setArrivalProblemShown(false)
    setRelayProblem(undefined)
    setFreeEntryProblem(undefined)
    connectFlow.connectTo(serverUrl, from)
  }

  const arrivalProblem = arrivalProblemShown ? props.arrivalProblem : undefined
  const problemFrom = (from: ConnectOrigin): string | undefined =>
    state.kind === 'error' && state.from === from ? state.message : undefined

  const onRelaySubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault()
    Either.match(serverUrlForRelayEntry(relayName), {
      onLeft: setRelayProblem,
      onRight: (relayUrl) => {
        connectTo(relayUrl)
      },
    })
  }

  const onFreeEntrySubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault()
    Either.match(serverUrlForFreeEntry(freeEntryUrl, props.target), {
      onLeft: setFreeEntryProblem,
      onRight: (serverUrl) => {
        connectTo(serverUrl)
      },
    })
  }

  const presetGroup = (group: ServerPresetGroup): JSX.Element => (
    <section key={group.name} className={styles['group']} aria-label={group.name}>
      <h3 className={styles['group__name']}>{group.name}</h3>
      <span className={styles['group__address']}>{group.address}</span>
      {group.notice === undefined ? null : (
        <p className={styles['group__notice']}>{group.notice}</p>
      )}
      <div className={styles['group__presets']}>
        {group.presets.map((preset) => (
          <button
            key={preset.url}
            type="button"
            className="button-2"
            disabled={launching}
            onClick={(): void => {
              connectTo(preset.url)
            }}
          >
            {preset.label}
          </button>
        ))}
      </div>
    </section>
  )

  return (
    <section className={styles['connect']}>
      <h2 className={styles['connect__heading']}>{copy.heading}</h2>

      {arrivalProblem === undefined && chosenServer === undefined ? null : (
        <div className={styles['arrival']}>
          <ErrorBanner
            error={problemFrom('chosen-server') ?? arrivalProblem ?? chosenServer?.blockedReason}
          />
          {chosenServer === undefined ? null : (
            <button
              type="button"
              className={`button-2 filled ${styles['arrival__button']}`}
              disabled={launching || chosenServer.blockedReason !== undefined}
              onClick={(): void => {
                connectTo(chosenServer.url, 'chosen-server')
              }}
            >
              {state.kind === 'launching' && state.from === 'chosen-server'
                ? 'Taking you to sign in…'
                : `Sign in to ${chosenServer.url}`}
            </button>
          )}
        </div>
      )}

      <form className={styles['group']} onSubmit={onRelaySubmit} aria-label={RELAY_GROUP_NAME}>
        <h3 className={styles['group__name']}>{RELAY_GROUP_NAME}</h3>
        <TextField
          label={RELAY_NAME_LABEL}
          type="text"
          inputMode="url"
          value={relayName}
          onChange={setRelayName}
          placeholder={RELAY_NAME_PLACEHOLDER}
          disabled={launching}
          description={RELAY_NAME_DESCRIPTION}
        />
        <ErrorBanner error={relayProblem} />
        <div className={styles['actions']}>
          <button type="submit" className="button-2" disabled={launching}>
            Connect
          </button>
        </div>
      </form>

      {presetGroups.map(presetGroup)}

      <form
        className={styles['group']}
        onSubmit={onFreeEntrySubmit}
        aria-label={copy.freeEntryName}
      >
        <h3 className={styles['group__name']}>{copy.freeEntryName}</h3>
        <TextField
          label={copy.freeEntryLabel}
          type="text"
          value={freeEntryUrl}
          onChange={setFreeEntryUrl}
          placeholder={copy.freeEntryPlaceholder}
          disabled={launching}
        />
        <ErrorBanner error={freeEntryProblem} />
        <div className={styles['actions']}>
          <button type="submit" className="button-2" disabled={launching}>
            Connect
          </button>
        </div>
      </form>

      {problemFrom('pick') === undefined ? null : (
        <div className={styles['error']}>
          <ErrorBanner error={problemFrom('pick')} />
        </div>
      )}
    </section>
  )
}

export {
  ConnectMenu,
  type ConnectMenuProps,
  type FhirR4ConnectMenuProps,
  type WildflowerConnectMenuProps,
}
