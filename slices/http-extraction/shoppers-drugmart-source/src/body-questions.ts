/**
 * The decode diagnostic questions more than one Shoppers response kind asks of its
 * bodies, stated once: how dates are written, whether each fill entry
 * decodes, and which fields no schema reads.
 *
 * @remarks
 * Each kind answers them in its own file, from its own payload schema, as
 * part of its `bodyQuestions`; an archive sums one question's answers from
 * every kind's bodies by `id`. A body is read through the kind's schema,
 * so a question counts what the kind reads, and a body the kind cannot
 * read counts nothing, but for the fields not read ({@link fieldsNotReadIn}).
 *
 * @packageDocumentation
 */
import {
  CopiedName,
  DecodeDiagnosticQuestion,
  unreadFieldsOf,
} from '@wildflowerhealthio/decode-diagnostics'
import { identity, Option, pipe, Predicate, Schema } from 'effect'

import { DateSpelling } from './dates.ts'
import type { DecodedEntries } from './lenient-schemas.ts'

/** A question answered from one response's body, as parsed JSON. */
type BodyQuestion = DecodeDiagnosticQuestion.Answerable<unknown>

/**
 * `question`, answered by `answerOf` from a body that decodes through
 * `payloadSchema`; a body that does not decode counts nothing.
 */
const answerableFromPayload = <A, I>(
  question: DecodeDiagnosticQuestion.Type,
  payloadSchema: Schema.Schema<A, I>,
  answerOf: (payload: A) => DecodeDiagnosticQuestion.Answer
): BodyQuestion => {
  const decodePayload = Schema.decodeUnknownOption(payloadSchema)
  return DecodeDiagnosticQuestion.answerable(question, (json) =>
    pipe(
      decodePayload(json),
      Option.map(answerOf),
      Option.getOrElse((): DecodeDiagnosticQuestion.Answer => new Map())
    )
  )
}

// `dates.ts` reads a date alone as midnight UTC and leaves out what it cannot read.
const howDatesAreWritten = DecodeDiagnosticQuestion.make({
  id: 'shoppers/how-dates-are-written',
  asks: 'How are dates written?',
  tells:
    'A date and time with no zone is read as if in UTC, so a time near midnight can land on another day; one that does not parse is left out with no count.',
  expecting: {
    only: [DateSpelling.DateAlone, DateSpelling.InstantInUtc],
    reviewerNote:
      'Some dates in these files are written in a way the importer has not seen, so a fill or prescription may show the wrong day or none.',
  },
})

// `lenient-schemas.ts` drops an entry that does not decode, and the kinds one with no
// `dispenseId`, counting both in a log line.
const fillEntriesDecode = DecodeDiagnosticQuestion.make({
  id: 'shoppers/fill-entries-decode',
  asks: 'Does each fill entry in either feed decode and have an id?',
  tells: 'The rest are dropped; only a log line counts them.',
  expecting: {
    only: [DecodeDiagnosticQuestion.YES],
    reviewerNote: 'Some fills in these files could not be read and may not be in the plan.',
  },
})

/** A fill entry of either feed, as far as becoming a fill goes: the id it is keyed by, if any. */
interface FillEntry {
  readonly dispenseId?: string | undefined
}

/**
 * The fill-entries answer for one feed's entries: each that decoded with a
 * `dispenseId`, the only entries that become fills, under `yes`; each that
 * decoded without one, and each that did not decode, under `no`.
 */
const fillEntriesAnswerOf = ({
  decoded,
  undecodable,
}: DecodedEntries<FillEntry>): DecodeDiagnosticQuestion.Answer =>
  DecodeDiagnosticQuestion.countYesOrNo(
    [
      ...decoded.map(({ dispenseId }) => dispenseId !== undefined),
      ...Array.from({ length: undecodable }, () => false),
    ],
    (becameFill) => becameFill
  )

// Every payload schema is a struct of what its kind reads, so a field it does not name is
// dropped on decode, and nothing says so.
const fieldsNotRead = DecodeDiagnosticQuestion.make({
  id: 'shoppers/fields-not-read',
  asks: 'Which fields of a prescription, a fill, a history entry and a customer does no schema read?',
  tells:
    'A path under `unreadable-` is a field at the top of a body its kind could not read, named when it starts in lower case: how to learn a shape the portal has changed to. The others say whether the portal states a written date, days of supply, a fill’s own DIN or store, a history entry’s status or person, or a birth date, all of which the source works out some other way or leaves out.',
})

/** The body of one feed, whose unread fields are asked about. */
interface FeedBody<A, I> {
  /** What each path starts with: `customers`. */
  readonly feed: string
  readonly payloadSchema: Schema.Schema<A, I>
  /** The body as the fields are looked for in it; as it is by default. */
  readonly asRead?: (json: unknown) => unknown
}

/** A key as a portal writes a field's name, and not as a person's: starting in lower case. */
const FIELD_NAME_START = /^[a-z]/

/**
 * Every field at the top of `json`, as the paths of a body of `feed` its
 * kind could not read. No schema says the body is a struct and not a map, so
 * a key that starts like a person's name counts as `other`; a one-word name
 * in lower case would be shown.
 */
const fieldsOfUnreadable = (feed: string, json: unknown): DecodeDiagnosticQuestion.Answer =>
  DecodeDiagnosticQuestion.countByWord(Predicate.isRecord(json) ? Object.keys(json) : [], (key) =>
    FIELD_NAME_START.test(key)
      ? CopiedName.fieldPathWordOf([`unreadable-${feed}`, key])
      : CopiedName.OTHER
  )

/**
 * {@link fieldsNotRead}, answered from a body of `feed`: the fields
 * `payloadSchema` does not read, or, of a body it does not decode, every
 * field at the top.
 */
const fieldsNotReadIn = <A, I>({
  feed,
  payloadSchema,
  asRead = identity,
}: FeedBody<A, I>): BodyQuestion => {
  const decodePayload = Schema.decodeUnknownOption(payloadSchema)
  return DecodeDiagnosticQuestion.answerable(fieldsNotRead, (json) =>
    Option.isSome(decodePayload(json))
      ? unreadFieldsOf(payloadSchema, asRead(json), [feed])
      : fieldsOfUnreadable(feed, json)
  )
}

export {
  answerableFromPayload,
  fieldsNotReadIn,
  fillEntriesAnswerOf,
  fillEntriesDecode,
  howDatesAreWritten,
}
export type { BodyQuestion }
