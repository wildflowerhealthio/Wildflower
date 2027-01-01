import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

/** What the Owner is told of a server without what the launcher needs. */
const SERVER_NEEDS_UPDATE_MESSAGE =
  'Your server needs an update before the launcher can show your apps. Update it, then reload this page.'

/**
 * The one state a page shows for a server that doesn't advertise what the
 * launcher needs, in place of anything that would read or change apps.
 * Reloading checks the server again, since a no is never remembered.
 */
function ServerNeedsUpdate(): JSX.Element {
  return (
    <>
      <ErrorBanner error={SERVER_NEEDS_UPDATE_MESSAGE} />
      <button
        type="button"
        className="button-2 outline"
        onClick={() => {
          window.location.reload()
        }}
      >
        Reload
      </button>
    </>
  )
}

export { SERVER_NEEDS_UPDATE_MESSAGE, ServerNeedsUpdate }
