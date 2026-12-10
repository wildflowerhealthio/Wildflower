import { useEffect, useEffectEvent, useRef } from 'react'

/**
 * Call `onChange` after each commit in which `value` differs (`Object.is`)
 * from the value of the commit before; never after the first, so mounting
 * calls nothing. It runs after the DOM of the change is in place, so it can
 * move focus to an element the change rendered.
 *
 * @remarks
 * `onChange` is read as of the commit that calls it, so a caller passes an
 * inline function and the effect runs again only when `value` changes.
 * StrictMode's extra mount calls nothing either: the value is the same.
 *
 * @example
 * ```tsx
 * useValueChangeEffect(step, () => {
 *   currentStepRef.current?.focus()
 * })
 * ```
 *
 * @param value - The value whose changes to act on.
 * @param onChange - What to run after a commit in which `value` changed.
 */
const useValueChangeEffect = (value: unknown, onChange: () => void): void => {
  const handleChange = useEffectEvent(onChange)
  const committedValue = useRef(value)
  useEffect(() => {
    if (Object.is(committedValue.current, value)) return
    committedValue.current = value
    handleChange()
  }, [value])
}

export { useValueChangeEffect }
