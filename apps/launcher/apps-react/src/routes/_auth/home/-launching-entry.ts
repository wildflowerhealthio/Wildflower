import { HomeScreen, type SetUpApp } from '@wildflowerhealthio/apps-core-js'
import { Either, Option } from 'effect'
import { useCallback, useEffect, useRef, useState } from 'react'

import type { LaunchProblem } from './-launch-error.ts'
import { launchApp, type LaunchContext } from './-launch.ts'

/** What {@link useLaunchingEntry} gives Home's tiles. */
interface LaunchingEntry {
  /** The key of the entry whose app this tab is opening, if it is opening one. */
  readonly launchingEntryKey: Option.Option<string>
  /**
   * Opens an app in this tab, dropping the launch before it. Answers as
   * `launchApp` does, or with none when this launch was dropped.
   */
  readonly launchHere: (
    setUpApp: SetUpApp
  ) => Promise<Option.Option<Either.Either<void, LaunchProblem>>>
}

/** Ends the loading of the page this tab is moving to, and this page's other requests. */
const stopLoading = (): void => {
  window.stop()
}

/**
 * The home-screen entry whose app this tab is opening, and the way to open
 * one. This tab opens one app at a time, for the patient Home shows as
 * picked: another launch here, another pick, leaving Home, or a return to it
 * from the back-forward cache drops the launch on its way. A dropped launch
 * moves the tab nowhere and says nothing, whatever the server answers it.
 *
 * The entry is kept from the tap until the page leaves, so its tile stays
 * pressed while the server mints the launch and the app's page loads. A
 * launch that fails or is dropped clears it.
 *
 * @remarks
 * Once the launch has answered, its app's page is loading, and would replace
 * Home even while a later launch waits on the server; only `window.stop()`
 * ends that, and in WebKit (Safari) only for a page on the launcher's own
 * site, so there an app on another site can still open after its launch is
 * dropped. The stop also ends every other request of this page, a launch
 * into a new tab still waiting on the server included, as the page's leaving
 * would have.
 *
 * Nothing tells the page that it isn't leaving after all: the reader pressed
 * Stop, or a phone opened the app's launch page in an app of its own. The
 * tile then stays pressed over a Home still on screen, until the launch is
 * dropped or Home is loaded again. It is only drawn so: a tap launches the
 * app again.
 */
const useLaunchingEntry = ({
  runAuthed,
  launchPatient,
}: Omit<LaunchContext, 'navigate'>): LaunchingEntry => {
  const [launchingEntryKey, setLaunchingEntryKey] = useState(Option.none<string>())
  /** Aborting it drops the last launch here. */
  const lastLaunch = useRef<AbortController>(undefined)
  const dropLaunch = useCallback((): void => {
    lastLaunch.current?.abort()
    setLaunchingEntryKey(Option.none())
  }, [])

  const launchPatientId = Option.getOrNull(Option.map(launchPatient, ({ id }) => id))
  // The cleanup runs as the pick changes, and as Home is left.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a launch is for one pick, so a change of pick alone must drop it
  useEffect(() => dropLaunch, [dropLaunch, launchPatientId])

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) dropLaunch()
    }
    window.addEventListener('pageshow', onPageShow)
    return (): void => {
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [dropLaunch])

  return {
    launchingEntryKey,
    launchHere: async (setUpApp) => {
      // Before the launch is sent, or the stop would end its request too.
      dropLaunch()
      const launch = new AbortController()
      lastLaunch.current = launch
      setLaunchingEntryKey(Option.some(HomeScreen.appKeyOf(setUpApp.softwareId)))
      const result = await launchApp(
        {
          runAuthed,
          launchPatient,
          navigate: (url) => {
            if (launch.signal.aborted) return
            window.location.assign(url)
            launch.signal.addEventListener('abort', stopLoading)
            // Once the page has left, a return to it has only its own requests to stop.
            window.addEventListener(
              'pagehide',
              () => {
                launch.signal.removeEventListener('abort', stopLoading)
              },
              { once: true, signal: launch.signal }
            )
          },
        },
        setUpApp
      )
      if (launch.signal.aborted) return Option.none()
      if (Either.isLeft(result)) setLaunchingEntryKey(Option.none())
      return Option.some(result)
    },
  }
}

export { useLaunchingEntry }
