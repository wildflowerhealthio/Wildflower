import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import type { HomeScreen } from '@wildflowerhealthio/apps-core-js'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { pageLayoutStyles, TextField } from '@wildflowerhealthio/react-tundraish'
import { Option, Schema, String } from 'effect'
import type { JSX } from 'react'

/**
 * Shared form pieces for the bookmark pages. The `-` prefix keeps this
 * module out of the route tree the TanStack plugin generates from this
 * directory (the `index.tsx` / `new.tsx` / `$id.tsx` files are the real routes).
 */

/** What the Owner has typed into a bookmark's fields so far. */
interface BookmarkInput {
  readonly name: string
  readonly subtitle: string
  readonly url: string
}

/** A bookmark's fields as a form starts out: blank, or as `bookmark` holds them. */
const bookmarkInputOf = (bookmark: Option.Option<HomeScreen.Bookmark>): BookmarkInput =>
  bookmark.pipe(
    Option.map(({ name, subtitle, url }) => ({
      name,
      subtitle: Option.getOrElse(subtitle, () => ''),
      url,
    })),
    Option.getOrElse(() => ({ name: '', subtitle: '', url: '' }))
  )

const decodeHttpsUrl = Schema.decodeUnknownOption(AppCatalog.HttpsUrl)

/** The web address `text` is, written as the browser writes it, if it is an `https:` one. */
const httpsUrlOf = (text: string): Option.Option<string> =>
  Option.liftThrowable((written: string) => new URL(written).href)(String.trim(text)).pipe(
    Option.flatMap(decodeHttpsUrl)
  )

/** What is wrong with the name typed, if anything. */
const nameProblemOf = ({ name }: BookmarkInput): Option.Option<string> =>
  String.isEmpty(String.trim(name)) ? Option.some('Enter a name.') : Option.none()

/** What is wrong with the web address typed, if anything. */
const urlProblemOf = ({ url }: BookmarkInput): Option.Option<string> =>
  String.isEmpty(String.trim(url))
    ? Option.some('Enter a web address.')
    : Option.match(httpsUrlOf(url), {
        onNone: () => Option.some('Enter a web address that starts with https://.'),
        onSome: () => Option.none(),
      })

/**
 * The bookmark `input` describes, trimmed, the address as the browser writes
 * it, an empty subtitle as none; or `None` while a field has a problem.
 */
const bookmarkFieldsOf = (input: BookmarkInput): Option.Option<HomeScreen.BookmarkFields> =>
  Option.all({
    name: Option.liftPredicate(String.trim(input.name), String.isNonEmpty),
    url: httpsUrlOf(input.url),
  }).pipe(
    Option.map(({ name, url }) => ({
      name,
      subtitle: Option.liftPredicate(String.trim(input.subtitle), String.isNonEmpty),
      url,
    }))
  )

/** Why the form wasn't sent, under the field it is about. */
const FieldProblemLine = ({
  problem,
}: {
  readonly problem: Option.Option<string>
}): JSX.Element | null =>
  problem.pipe(
    Option.map((text) => (
      <p key="problem" className={cn(pageLayoutStyles['error'], 'text-body-3')} role="alert">
        {text}
      </p>
    )),
    Option.getOrNull
  )

interface BookmarkFieldInputsProps {
  readonly input: BookmarkInput
  readonly changeInput: (input: BookmarkInput) => void
  /** Whether each field shows its own problem: after a press the problems stopped. */
  readonly showsProblems: boolean
  readonly disabled?: boolean
}

/**
 * A bookmark's three fields — name, subtitle, web address — for adding one
 * and editing one. With `showsProblems`, a field with a problem says so
 * under it.
 */
const BookmarkFieldInputs = ({
  input,
  changeInput,
  showsProblems,
  disabled,
}: BookmarkFieldInputsProps): JSX.Element => (
  <>
    <TextField
      label="Name"
      value={input.name}
      disabled={disabled}
      onChange={(name) => {
        changeInput({ ...input, name })
      }}
    />
    <FieldProblemLine problem={showsProblems ? nameProblemOf(input) : Option.none()} />
    <TextField
      label="Subtitle"
      value={input.subtitle}
      description="Optional — shown under the name."
      disabled={disabled}
      onChange={(subtitle) => {
        changeInput({ ...input, subtitle })
      }}
    />
    <TextField
      label="Web address"
      inputMode="url"
      value={input.url}
      placeholder="https://example.com/"
      disabled={disabled}
      onChange={(url) => {
        changeInput({ ...input, url })
      }}
    />
    <FieldProblemLine problem={showsProblems ? urlProblemOf(input) : Option.none()} />
  </>
)

export { BookmarkFieldInputs, bookmarkFieldsOf, bookmarkInputOf }
export type { BookmarkInput }
