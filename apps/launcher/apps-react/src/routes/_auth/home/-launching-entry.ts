import { Option } from 'effect'
import { useEffect, useState } from 'react'

/** What {@link useLaunchingEntry} gives Home's tiles. */
interface LaunchingEntry {
  /** The key of the entry whose app this tab is opening, if it is opening one. */
  readonly launchingEntryKey: Option.Option<string>
  /** Called with the key of an entry as its app starts opening in this tab. */
  readonly onLaunchStarted: (entryKey: string) => void
  /** Called with the key of an entry whose app didn't open, so Home stays. */
  readonly onLaunchFailed: (entryKey: string) => void
}

/**
 * The home-screen entry whose app this tab is opening, kept from the tap
 * until the page leaves, so its tile stays pressed while the server mints the
 * launch and the app's page loads. A launch that fails clears it, unless
 * another tile was tapped since. So does a return to Home from the
 * back-forward cache, which brings the page back as it left.
 *
 * @remarks
 * Once the launch has answered, nothing tells the page that it isn't leaving
 * after all: the reader pressed Stop, or a phone opened the app's launch page
 * in an app of its own. The tile then stays pressed over a Home still on
 * screen, until another is tapped, or Home is left or loaded again. It is only
 * drawn so: a tap launches the app again.
 */
const useLaunchingEntry = (): LaunchingEntry => {
  const [launchingEntryKey, setLaunchingEntryKey] = useState(Option.none<string>())
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) setLaunchingEntryKey(Option.none())
    }
    window.addEventListener('pageshow', onPageShow)
    return (): void => {
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [])
  return {
    launchingEntryKey,
    onLaunchStarted: (entryKey) => {
      setLaunchingEntryKey(Option.some(entryKey))
    },
    onLaunchFailed: (failedEntryKey) => {
      setLaunchingEntryKey(Option.filter((entryKey) => entryKey !== failedEntryKey))
    },
  }
}

export { useLaunchingEntry }
