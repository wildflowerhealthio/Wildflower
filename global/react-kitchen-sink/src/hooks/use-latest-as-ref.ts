import { type RefObject, useLayoutEffect, useRef } from 'react'

/**
 * A ref that holds `value` as of the latest commit, for a callback that is
 * made once and must read the value as it is when called. Read it in a
 * handler or an effect, never while rendering.
 */
const useLatestAsRef = <Value>(value: Value): RefObject<Value> => {
  const latest = useRef(value)
  useLayoutEffect(() => {
    latest.current = value
  }, [value])
  return latest
}

export { useLatestAsRef }
