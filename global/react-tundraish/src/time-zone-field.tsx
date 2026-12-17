import { useDebouncedCallback } from '@wildflowerhealthio/react-kitchen-sink'
import { DateTime, Option } from 'effect'
import { useId, useState, type ComponentProps, type JSX, type ReactNode } from 'react'

import { Field, FieldDescription } from './field.tsx'
import { Notice } from './notice.tsx'

/** What the field says under a name the runtime cannot resolve as a zone. */
const UNKNOWN_TIME_ZONE_MESSAGE =
  'Not an IANA time zone name (for example America/Toronto). The last recognized zone stays in use.'

/**
 * How long the field waits after the last keystroke before reporting a zone.
 *
 * @remarks
 * A reported zone usually sets off expensive work downstream (re-reading
 * files under it, say), so reporting each keystroke would run it a dozen
 * times for one typed zone name. Long enough to cover normal typing, short
 * enough that a reviewer who pauses sees the result follow.
 */
const TIME_ZONE_COMMIT_DELAY_MS = 400

/**
 * Props for {@link TimeZoneField}: its label, committed zone, suggestions and
 * `onChange`, and any other `<div>` prop (`id`, `aria-*`, `data-*`, `ref`, a
 * `className` added to its own), which go to the root {@link Field}.
 * `onChange` is the committed zone's, so a caller cannot set the `<div>`'s.
 */
interface TimeZoneFieldProps extends Omit<ComponentProps<'div'>, 'children' | 'onChange'> {
  /** Label rendered above the input as the Field eyebrow. */
  readonly label: ReactNode
  /** The caller's zone: its id is what the field shows until the reviewer types, and whenever it changes. */
  readonly value: DateTime.TimeZone.Named
  /** Called with the zone the typed name makes, once typing pauses or the field is left. */
  readonly onChange: (timeZone: DateTime.TimeZone.Named) => void
  /** Zone names offered through a `datalist`, most likely first. */
  readonly suggestions: readonly string[]
  /** Secondary helper rendered beneath the input via `<FieldDescription>`. */
  readonly description?: ReactNode
}

/**
 * A free-text IANA time zone field with suggested zones offered through a
 * `datalist`, so the common ones need no typing and any other zone can still
 * be typed.
 *
 * @remarks
 * What is typed is the field's own draft, and the field reports a zone up
 * only when the runtime makes one of the name (`DateTime.zoneMakeNamed`), on a
 * {@link TIME_ZONE_COMMIT_DELAY_MS} wait after the last keystroke, flushed on
 * blur or Enter. Every half-typed prefix of `America/Toronto` is itself a
 * name the runtime rejects, so reporting them would hand the caller a run of
 * unusable zones on the way to a good one. An unrecognized name is flagged
 * inline instead (`aria-invalid` and a danger {@link Notice} saying
 * {@link UNKNOWN_TIME_ZONE_MESSAGE}), and the caller keeps the last zone that
 * was recognized.
 *
 * A zone with `value`'s id is not reported: deleting a letter and typing it
 * back changes nothing the caller holds. A `value` changed from outside while
 * the field is mounted (the same setting edited in another place) replaces
 * the draft and drops any pending report; a report echoing back as `value`
 * is the zone the field already holds, so what has been typed since is kept,
 * however many renders after the report it lands.
 */
const TimeZoneField = ({
  label,
  value,
  onChange,
  suggestions,
  description,
  ...rest
}: TimeZoneFieldProps): JSX.Element => {
  const inputId = useId()
  const listId = useId()
  const messageId = useId()

  const [draft, setDraft] = useState(value.id)
  // The zone id the field and its caller last agreed on: the one it last
  // reported, or the `value` it last took in. A new `value` that equals it is
  // a report echoing back; one that differs was set from outside. Only a
  // `value` that changed is either: the caller may take a report in renders
  // after the field made it, and until then still passes the old zone.
  const [agreed, setAgreed] = useState(value.id)
  const [previousValueId, setPreviousValueId] = useState(value.id)
  if (value.id !== previousValueId) {
    setPreviousValueId(value.id)
    if (value.id !== agreed) {
      setAgreed(value.id)
      setDraft(value.id)
    }
  }

  // A report pending when the draft was replaced from outside no longer
  // matches the draft, so it is dropped when it fires or is flushed. The
  // name typed is what is compared, not the zone's id, which the runtime may
  // spell differently (`america/toronto` makes `America/Toronto`).
  const commit = useDebouncedCallback((name: string, timeZone: DateTime.TimeZone.Named) => {
    if (name !== draft || timeZone.id === value.id) return
    setAgreed(timeZone.id)
    onChange(timeZone)
  }, TIME_ZONE_COMMIT_DELAY_MS)

  const edit = (name: string): void => {
    setDraft(name)
    // Cancel rather than leave an earlier recognized prefix scheduled: typing
    // on past `UTC` into `UTC-nonsense` must not report `UTC` a beat later.
    const zone = DateTime.zoneMakeNamed(name)
    if (Option.isSome(zone) && zone.value.id !== value.id) commit.call(name, zone.value)
    else commit.cancel()
  }

  const known = Option.isSome(DateTime.zoneMakeNamed(draft))
  return (
    <Field {...rest} label={label} htmlFor={inputId}>
      <input
        id={inputId}
        type="text"
        className="input-3"
        autoComplete="off"
        autoCapitalize="none"
        list={listId}
        value={draft}
        aria-invalid={!known}
        aria-describedby={known ? undefined : messageId}
        onChange={(event) => edit(event.target.value)}
        onBlur={commit.flush}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            commit.flush()
          }
        }}
      />
      <datalist id={listId}>
        {suggestions.map((zone) => (
          <option key={zone} value={zone} />
        ))}
      </datalist>
      {description === undefined ? null : <FieldDescription>{description}</FieldDescription>}
      {known ? null : (
        <Notice id={messageId} tone="danger">
          {UNKNOWN_TIME_ZONE_MESSAGE}
        </Notice>
      )}
    </Field>
  )
}

export { TIME_ZONE_COMMIT_DELAY_MS, TimeZoneField, UNKNOWN_TIME_ZONE_MESSAGE }
export type { TimeZoneFieldProps }
