/**
 * A decode diagnostic question: one thing asked about the files a decode was
 * given, answered with counts.
 *
 * @remarks
 * The decodes were written against anonymized and synthetic samples, so
 * each depends on things no file format promises: two feeds agree about a
 * fill, a date is written one of two ways. A decode diagnostic question asks one
 * such thing of the files a person picks, and its answer is counts, so the
 * files' owner can share the answers without sharing the files.
 *
 * A question may state an **expectation**: the only words the decode is
 * built for the answer to count under. "How are dates written?" expects
 * only `date alone` and `instant in UTC`; "does each fill agree across the
 * two feeds?" expects only `yes`. Where the answer counts anything under
 * another word, the reviewer may be told. A question with no expectation
 * counts something worth knowing, such as how often a shortcut the decode
 * is known to take applies, and only a developer reads its answer.
 *
 * @packageDocumentation
 */
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Option } from 'effect'

/**
 * A question's answer: how many of the things looked at fall under each
 * word. Nothing in it is a value from a file.
 *
 * @remarks
 * The words are written in code: the question's own (`yes` and `no`,
 * `date alone`, `8 to 35 days`) or an element path a schema names. A word
 * copied from a file, a status or flag word or a field's key, goes through
 * `CopiedName`, which counts anything that could be a value under `other`.
 *
 * Every count is above zero: a word nothing fell under is not in it. So an
 * answer with no counts means the files held nothing to look at.
 */
type Answer = ReadonlyMap<string, number>

/** The only words a decode is built for an answer to count under, and what the reviewer reads otherwise. */
interface Expectation {
  readonly only: readonly string[]
  /** The whole sentence a reviewer reads where the answer is unexpected, if they are told. */
  readonly reviewerNote: Option.Option<string>
}

interface Type {
  /** Stable name for reports and tests: `shoppers/fills-agree-across-feeds`. */
  readonly id: string
  /** The question, about the files: "How are dates written?" */
  readonly asks: string
  /** What a developer learns from the answer, and what the import gets wrong where it is unexpected. */
  readonly tells: string
  readonly expectation: Option.Option<Expectation>
}

/**
 * A question with how to answer it from `Read`, whatever its format's
 * decode hands it.
 *
 * @remarks
 * The format chooses `Read`, because the value that still holds the facts
 * is seldom the finished FHIR: a response body before its schema drops
 * what it does not read, a source's resources before two feeds merge, a
 * lab report's printed text, or the file set's finished resources.
 */
interface Answerable<Read> extends Type {
  readonly answerOf: (read: Read) => Answer
}

/** A question with its answer from some files: what a decode gives back beside its records. */
interface Answered extends Type {
  readonly answer: Answer
}

/** A question, expecting only the words of `expecting.only` if it expects anything. */
const make = (question: {
  readonly id: string
  readonly asks: string
  readonly tells: string
  readonly expecting?: { readonly only: readonly string[]; readonly reviewerNote?: string }
}): Type => ({
  id: question.id,
  asks: question.asks,
  tells: question.tells,
  expectation: Option.map(Option.fromNullable(question.expecting), ({ only, reviewerNote }) => ({
    only,
    reviewerNote: Option.fromNullable(reviewerNote),
  })),
})

/** `question`, answered from `read` by `answerOf`. */
const answerable = <Read>(question: Type, answerOf: (read: Read) => Answer): Answerable<Read> => ({
  ...question,
  answerOf,
})

/** `question` asked of `read`: the question with its answer. */
const ask = <Read>({ answerOf, ...question }: Answerable<Read>, read: Read): Answered => ({
  ...question,
  answer: answerOf(read),
})

/** The word of a thing that passes a yes-or-no question. */
const YES = 'yes'

/** The word of a thing that fails a yes-or-no question. */
const NO = 'no'

/**
 * How many of `things` fall under each word `wordOf` gives, the words in
 * the order each first appears.
 *
 * @remarks
 * `wordOf` gives a word written in code, or a word copied from a file
 * through `CopiedName`, never a value.
 */
const countByWord = <Thing>(things: readonly Thing[], wordOf: (thing: Thing) => string): Answer =>
  new Map(groupInOrder(things, wordOf).map(({ key: word, items }) => [word, items.length]))

/** How many of `things` pass `isYes` (`yes`) and how many fail it (`no`), `yes` first. */
const countYesOrNo = <Thing>(
  things: readonly Thing[],
  isYes: (thing: Thing) => boolean
): Answer => {
  const [failing, passing] = Arr.partition(things, isYes)
  return new Map(
    Arr.filter(
      [
        [YES, passing.length],
        [NO, failing.length],
      ] as const,
      ([, count]) => count > 0
    )
  )
}

/** `left` and `right` together: each word's counts added, `left`'s words first. */
const sumOfAnswers = (left: Answer, right: Answer): Answer =>
  new Map([
    ...left,
    ...Arr.map([...right], ([word, count]): readonly [string, number] => [
      word,
      (left.get(word) ?? 0) + count,
    ]),
  ])

/**
 * Each question of `answered` once, with the answers given it summed: the
 * answers of one question, by `id`, from several file sets, as one.
 * Questions are in the order each first appears.
 */
const sumById = (answered: readonly Answered[]): readonly Answered[] =>
  groupInOrder(answered, ({ id }) => id).map(({ items: [first, ...rest] }): Answered => ({
    ...first,
    answer: Arr.reduce(
      rest.map(({ answer }) => answer),
      first.answer,
      sumOfAnswers
    ),
  }))

/** The counts of an answer whose words its question did not expect; none when it expects nothing. */
const unexpectedCountsOf = ({ expectation, answer }: Answered): Answer =>
  Option.match(expectation, {
    onNone: () => new Map(),
    onSome: ({ only }) => new Map([...answer].filter(([word]) => !only.includes(word))),
  })

/** Whether `answered` counts anything under a word its question did not expect. */
const hasUnexpectedAnswer = (answered: Answered): boolean => unexpectedCountsOf(answered).size > 0

export {
  answerable,
  ask,
  countByWord,
  countYesOrNo,
  hasUnexpectedAnswer,
  make,
  NO,
  sumById,
  sumOfAnswers,
  unexpectedCountsOf,
  YES,
}
export type { Answer, Answerable, Answered, Expectation, Type }
