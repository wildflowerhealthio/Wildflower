import { createFileRoute, useRouter } from '@tanstack/react-router'
import { appTileStyles } from '@wildflowerhealthio/apps-react'
import { APP_DESCRIPTIONS, SMART_APP_LAUNCH_PAGES } from '@wildflowerhealthio/branding-core'
import { appLaunchUrl, type AppLaunchServer } from '@wildflowerhealthio/fhir-r4-react/smart'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton, PageHeader, pageLayoutStyles } from '@wildflowerhealthio/react-tundraish'
import type { InProcessServer } from '@wildflowerhealthio/smart-app-react'
import type { JSX } from 'react'

import type { RouterContext } from '../router-context.ts'
import { fhirHomeRouteOptions } from '../session/auth-gated-route-options.ts'
import { ServerKind } from '../session/server-kind.ts'
import { leaveServer } from '../web-entry.ts'
import styles from './fhir-home.module.css'

/** Props for {@link FhirServerHome}. */
interface FhirServerHomeProps {
  /** The server the session is for, and the patient its token put in context. */
  readonly server: AppLaunchServer
}

/**
 * Home on a plain SMART server: what the launcher shows once `main-web` has
 * signed in to a SMART on FHIR server that is not a Wildflower server. It names
 * the FHIR base the session is for and lists every first-party SMART app the
 * site hosts (`branding-core`'s `SMART_APP_LAUNCH_PAGES`, each at its published origin), each a tile linking to
 * the app launched against that server (`fhir-r4-react`'s `appLaunchUrl`): an
 * EHR launch through SMART Health IT's launcher, with the session's patient,
 * for one of its servers, and a standalone launch for any other.
 *
 * @remarks
 * The list is static, so nothing here calls the server. The tiles are rows of
 * `apps-react`'s `appTileStyles`, each an app's name over a line about it,
 * as plain links: a click opens the
 * app in this tab, and a modified click or the context menu opens a new one.
 *
 * Presentational and prop-driven, like `settings/index.tsx`'s `SettingsIndex`,
 * so it mounts in a test without the app's router context.
 */
function FhirServerHome({ server }: FhirServerHomeProps): JSX.Element {
  return (
    <div className={pageLayoutStyles['page']}>
      <PageHeader title="Home" />
      <p>
        You are signed in to{' '}
        <code className={styles['fhir-home__server']}>{server.fhirBaseUrl}</code>, a SMART on FHIR
        server rather than a Wildflower server, so Wildflower specific features aren’t available
        here. You can launch any of Wildflower’s apps against it.
      </p>
      <AppTiles server={server} />
    </div>
  )
}

/** Props for {@link InProcessServerHome}. */
interface InProcessServerHomeProps {
  readonly server: InProcessServer
  /** Leave the server for the landing's menu. */
  readonly onLeaveServer: () => void
}

/**
 * Home on a server inside the page, the demo or the empty one: which it is, the
 * way out, and the apps. The launcher runs no such server itself. Each tile
 * opens the app on one of the app's own, of the same kind, for as long as the
 * app's page is open.
 */
function InProcessServerHome({ server, onLeaveServer }: InProcessServerHomeProps): JSX.Element {
  return (
    <div className={pageLayoutStyles['page']}>
      <PageHeader title="Home" />
      <p>
        {server.copy.description} Each app you open from here starts its own copy of this server.
        Changes made in one app don’t show in another, and last until you leave the app.
      </p>
      <p>
        <LinkButton onClick={onLeaveServer}>{server.copy.leaveLabel}</LinkButton>
      </p>
      <AppTiles server={{ fhirBaseUrl: server.fhirBaseUrl, patient: undefined }} />
    </div>
  )
}

/** Every app the site hosts, each a tile linking to the app launched against `server`. */
function AppTiles({ server }: Pick<FhirServerHomeProps, 'server'>): JSX.Element {
  return (
    <ul className={appTileStyles['app-tiles']} aria-label="Apps">
      {SMART_APP_LAUNCH_PAGES.map(({ app, launchPageUrl }) => (
        <li key={app} className={appTileStyles['app-tile']}>
          <a
            href={appLaunchUrl(launchPageUrl, server)}
            className={cn(appTileStyles['app-tile__body'], appTileStyles['app-tile__launch'])}
            rel="nofollow noreferrer"
          >
            <span className={appTileStyles['app-tile__head']}>
              <span className={cn(appTileStyles['app-tile__name'], 'text-body-2')}>
                {APP_DESCRIPTIONS[app].name}
              </span>
              <span className={cn(appTileStyles['app-tile__subtitle'], 'text-body-3')}>
                {APP_DESCRIPTIONS[app].tagline}
              </span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}

/**
 * Route binding: reads the server the tree was built for and hands it to
 * its Home. `fhirHomeRouteOptions` has
 * already redirected a Wildflower server's session to `/home`, so the
 * `Wildflower` arm is never rendered.
 */
function FhirServerHomeRoute(): JSX.Element {
  const serverKind = Route.useRouteContext({
    select: (context: RouterContext) => context.serverKind,
  })
  const router = useRouter()
  return ServerKind.$match(serverKind, {
    PlainSmart: (server) => <FhirServerHome server={server} />,
    InProcess: (server) => (
      <InProcessServerHome
        server={server}
        onLeaveServer={() => {
          leaveServer(window, router.basepath)
        }}
      />
    ),
    Wildflower: () => <></>,
  })
}

/**
 * `/fhir-home` — a root-level sibling of `_auth`, like `/settings`, because
 * every route under `_auth` is a Wildflower server's. It gates itself with
 * `fhirHomeRouteOptions`: the same bearer-token gate, then a redirect to
 * `/home` for a Wildflower server's session.
 */
const Route = createFileRoute('/fhir-home')({
  ...fhirHomeRouteOptions,
  component: FhirServerHomeRoute,
})

export { FhirServerHome, FhirServerHomeRoute, InProcessServerHome, Route }
