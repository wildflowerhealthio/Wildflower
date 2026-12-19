import { useContextOrThrow } from '@wildflowerhealthio/react-kitchen-sink'
import { createContext } from 'react'

/**
 * Holds whether the review's write is in flight, for the review on screen,
 * which `ReviewedPlan` provides it to: `true` at Writing, `false` at
 * Reviewing. It changes only with the phase, so a memoised row or card that
 * reads it is not rendered again by a choice. `null` outside the screen's
 * review.
 */
const WriteInFlightContext = createContext<boolean | null>(null)
WriteInFlightContext.displayName = 'WriteInFlightContext'

/**
 * Whether the review's write is in flight, for a component of the review on
 * screen that is disabled, busy or gone until it settles. Throws outside
 * the screen's review, where no one provides it.
 */
const useWriteInFlight = (): boolean => useContextOrThrow(WriteInFlightContext)

export { useWriteInFlight, WriteInFlightContext }
