/**
 * A name copied from a file into an answer: a status or flag word the
 * portal or lab writes (`Filled`, `H`), or the key of a field (`daysSupply`),
 * and the bound on what an answer shows of it.
 *
 * @remarks
 * An answer may be seen by anyone, so it holds no value from a file. The
 * bound stops a date, an id, a number, a URL, an address, a sentence, a
 * full name of two or more words, and anything not written in ASCII
 * letters: such a name is counted under {@link OTHER}.
 *
 * It cannot tell a one-word personal name (`Smith`) from a status word
 * (`Filled`). So a question copies a word only from a field whose values
 * are the portal's or lab's own vocabulary, and a key only from an object a
 * schema reads as a struct, never from one it reads as a map. (AGENTS.md
 * names the one exception.)
 *
 * @packageDocumentation
 */
/** The word a name outside the bound is counted under. */
const OTHER = 'other'

/** The longest status or flag word an answer shows. */
const MAXIMUM_STATUS_WORD_LENGTH = 24

/** The longest field key an answer shows. */
const MAXIMUM_KEY_LENGTH = 40

/** The longest field path an answer shows: nested paths of short keys are long. */
const MAXIMUM_PATH_LENGTH = 80

/** The step of a path into an array's elements, its position left out. */
const ARRAY_STEP = '[]'

/** The step of a path into a map's values, its key left out. */
const MAP_STEP = '{}'

/** One token of ASCII letters, its parts joined by `_` or `-`: `Filled`, `on-hold`, `NOT_DISPENSED`. */
const STATUS_WORD_SHAPE = /^[A-Za-z]+(?:[_-][A-Za-z]+)*$/

/** An identifier of ASCII letters, `_` and `-`, holding a letter: `daysSupply`, `_links`, `dispense-date`. */
const KEY_SHAPE = /^[A-Za-z_-]*[A-Za-z][A-Za-z_-]*$/

/** Whether an answer may show `word` as a status or flag word. */
const isShowableStatusWord = (word: string): boolean =>
  word.length <= MAXIMUM_STATUS_WORD_LENGTH && STATUS_WORD_SHAPE.test(word)

/** Whether an answer may show `key` as one key of a field path. */
const isShowableKey = (key: string): boolean =>
  key.length <= MAXIMUM_KEY_LENGTH && KEY_SHAPE.test(key)

/** Whether `step` passes into an array's elements or a map's values rather than naming a key. */
const isIntoContainer = (step: string): boolean => step === ARRAY_STEP || step === MAP_STEP

/** Whether an answer may show `step` in a field path. */
const isShowableStep = (step: string): boolean => isIntoContainer(step) || isShowableKey(step)

/** `steps` as one path, a dot before each key but the first: `['dispenses', '[]', 'din']` is `dispenses[].din`. */
const pathOf = (steps: readonly string[]): string =>
  steps.map((step, index) => (index === 0 || isIntoContainer(step) ? step : `.${step}`)).join('')

/** The word a status or flag word copied from a file is counted under: itself when an answer may show it, else {@link OTHER}. */
const statusWordOf = (word: string): string => (isShowableStatusWord(word) ? word : OTHER)

/**
 * The word a field path is counted under: its keys joined, each array
 * marked `[]` and each map `{}`, when an answer may show every key and the
 * path fits {@link MAXIMUM_PATH_LENGTH}; else {@link OTHER}.
 *
 * @param steps - The path from the outermost object, one step per key
 *   (`'dispenses'`), array (`'[]'`) or map (`'{}'`) passed through
 */
const fieldPathWordOf = (steps: readonly string[]): string => {
  const path = pathOf(steps)
  return steps.every(isShowableStep) && path.length <= MAXIMUM_PATH_LENGTH ? path : OTHER
}

export { ARRAY_STEP, fieldPathWordOf, MAP_STEP, OTHER, statusWordOf }
