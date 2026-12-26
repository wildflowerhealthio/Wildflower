import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { pageLayoutStyles, TextField } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import type { AppBody } from '../../../queries.ts'

/**
 * Shared form pieces for the apps settings pages. The `-` prefix keeps this
 * module out of the route tree the TanStack plugin generates from this
 * directory (the `index.tsx` / `new.tsx` / `$id.tsx` files are the real routes).
 */

/** Controlled state for an app's editable fields, shared by create + edit. */
interface AppFields {
  readonly name: string
  readonly subtitle: string
  readonly url: string
}

interface AppFieldInputsProps {
  readonly fields: AppFields
  readonly onChange: (fields: AppFields) => void
  /** Whether each field shows its own error, such as a required one left blank. */
  readonly showsFieldErrors: boolean
  readonly disabled?: boolean
}

/** Whether a required field holds nothing the server would keep. */
const isBlank = (value: string): boolean => value.trim() === ''

/** Why the form wasn't sent, under the field that is blank. */
const FieldErrorLine = ({ children }: { readonly children: string }): JSX.Element => (
  <p className={cn(pageLayoutStyles['error'], 'text-body-3')} role="alert">
    {children}
  </p>
)

/**
 * The three controlled inputs an app carries (name / subtitle / launch URL),
 * used by both the create page and the per-app edit page. With
 * `showsFieldErrors`, a blank name or URL says under its field that it is
 * needed. The URL description spells out the `{origin}` / `{launch}` tokens the server
 * substitutes at launch (matching `apps-core-js/http-api-definition`'s
 * `Schemas.AppUrlSchema`).
 */
const AppFieldInputs = ({
  fields,
  onChange,
  showsFieldErrors,
  disabled,
}: AppFieldInputsProps): JSX.Element => (
  <>
    <TextField
      label="Name"
      value={fields.name}
      disabled={disabled}
      onChange={(name) => {
        onChange({ ...fields, name })
      }}
    />
    {showsFieldErrors && isBlank(fields.name) ? (
      <FieldErrorLine>Enter a name.</FieldErrorLine>
    ) : null}
    <TextField
      label="Subtitle"
      value={fields.subtitle}
      description="Optional — shown under the app name. Leave empty to clear it."
      disabled={disabled}
      onChange={(subtitle) => {
        onChange({ ...fields, subtitle })
      }}
    />
    <TextField
      label="URL"
      inputMode="url"
      value={fields.url}
      placeholder="https://example.com/launch"
      description="Supports the {origin} and {launch} tokens, resolved at launch."
      disabled={disabled}
      onChange={(url) => {
        onChange({ ...fields, url })
      }}
    />
    {showsFieldErrors && isBlank(fields.url) ? <FieldErrorLine>Enter a URL.</FieldErrorLine> : null}
  </>
)

/**
 * The JSON body the fields submit to `POST /apps` / `PUT /apps/:id`, or
 * `undefined` while a required field (name, URL) is blank. Every field is
 * trimmed, and an empty subtitle is omitted so the server stores "no subtitle".
 */
const appBodyFrom = (fields: AppFields): AppBody | undefined => {
  if (isBlank(fields.name) || isBlank(fields.url)) return undefined
  const subtitle = fields.subtitle.trim()
  return {
    name: fields.name.trim(),
    url: fields.url.trim(),
    ...(subtitle === '' ? {} : { subtitle }),
  }
}

export { AppFieldInputs, appBodyFrom }
export type { AppFields }
