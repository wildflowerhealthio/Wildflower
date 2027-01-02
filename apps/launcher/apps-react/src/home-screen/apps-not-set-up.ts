import { useQueryClient } from '@tanstack/react-query'
import {
  HomeScreen,
  readSetUpApps,
  type SetUpApp,
  withoutAppsNotSetUp,
} from '@wildflowerhealthio/apps-core-js'
import { Array, Effect, Option, Order } from 'effect'
import { useEffect, useRef } from 'react'

import { SET_UP_APPS_QUERY_KEY } from '../set-up-apps/set-up-apps-query.ts'
import { useHomeScreenChanges } from './home-screen-changes.ts'

/**
 * What a try at taking apps off answers to, by content alone: the apps the
 * list names, in any order, and the apps the home screen holds and keeps off.
 */
const tryKeyOf = (homeScreen: HomeScreen.Type, setUpApps: readonly SetUpApp[]): string =>
  JSON.stringify([
    Array.sort(
      Array.map(setUpApps, ({ softwareId }) => softwareId),
      Order.string
    ),
    Array.map(HomeScreen.appsOf(homeScreen), ({ softwareId }) => softwareId),
    homeScreen.keptOff,
  ])

/**
 * Takes the apps that aren't set up on the server off the home screen
 * (`withoutAppsNotSetUp`). `setUpApps`, the list the page shows, once read
 * (none while it is unread, when nothing is taken off), only says
 * when to look: it may be older than the home screen, which another tab may
 * have changed since. So the change, queued behind every other, reads the
 * server's list of clients afresh once the home screen it changes is read,
 * keeps what it read for the page, and takes off only what that read lacks,
 * over the version read. A read that fails takes nothing off. It is the
 * launcher's own tidying, so no page says when it isn't saved. It is tried
 * once for each answer the server gives, by content: again only once the
 * list names other apps, or the home screen holds or keeps off other apps, never because
 * a failed save read the same ones back.
 */
const useAppsNotSetUpTakenOff = (
  homeScreen: HomeScreen.Type,
  setUpApps: Option.Option<readonly SetUpApp[]>
): void => {
  const queryClient = useQueryClient()
  const { changeHomeScreenReading } = useHomeScreenChanges()
  const shownSetUpApps = Option.getOrNull(setUpApps)
  const holdsAppsNotSetUp =
    shownSetUpApps !== null && withoutAppsNotSetUp(homeScreen, shownSetUpApps) !== homeScreen
  const triedFor = useRef<string | null>(null)
  const tryKey = tryKeyOf(homeScreen, shownSetUpApps ?? [])
  useEffect(() => {
    if (!holdsAppsNotSetUp || triedFor.current === tryKey) return
    triedFor.current = tryKey
    changeHomeScreenReading((current) =>
      readSetUpApps.pipe(
        Effect.tap((freshSetUpApps) =>
          Effect.sync(() => queryClient.setQueryData(SET_UP_APPS_QUERY_KEY, freshSetUpApps))
        ),
        Effect.map((freshSetUpApps) => withoutAppsNotSetUp(current, freshSetUpApps)),
        Effect.orElseSucceed(() => current)
      )
    )
  }, [holdsAppsNotSetUp, tryKey, changeHomeScreenReading, queryClient])
}

export { useAppsNotSetUpTakenOff }
