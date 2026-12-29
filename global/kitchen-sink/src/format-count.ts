/**
 * `count` with the noun agreeing with it: `1 record`, `3 records`. The plural
 * adds `s` unless `pluralNoun` is given: `2 people`.
 */
const formatCount = (count: number, noun: string, pluralNoun = `${noun}s`): string =>
  `${count} ${count === 1 ? noun : pluralNoun}`

export { formatCount }
