/**
 * Titled sections of rows: the container a binding's decode carries a file
 * set's records in, through the import stage's placing, linking and stamping.
 *
 * @remarks
 * Section order is meaning: a file set's records come in section order and
 * its implied records last, so every function here keeps the order of
 * sections and of the rows in each.
 *
 * @packageDocumentation
 */
import { Effect, type Types } from 'effect'

import * as Section from './section.ts'

/** Sections of rows, in review order. */
interface Type<E> {
  readonly sections: readonly Section.Type<E>[]
}

/** No sections. */
const empty = <E>(): Type<E> => ({ sections: [] })

/** `sections`, in the order given. */
const make = <E>(sections: readonly Section.Type<E>[]): Type<E> => ({ sections })

/** `list` with `f` applied to every row, sections and their titles kept. */
const map = <A, B>(list: Type<A>, f: (row: A) => B): Type<B> =>
  make(list.sections.map(({ title, rows }) => Section.make(title, rows.map(f))))

/** {@link map} with an effect: every row through `f`, in section and row order. */
const forEach = <A, B, E, R>(
  list: Type<A>,
  f: (row: A) => Effect.Effect<B, E, R>,
  options?: { readonly concurrency?: Types.Concurrency | undefined }
): Effect.Effect<Type<B>, E, R> =>
  Effect.map(
    Effect.forEach(
      list.sections,
      ({ title, rows }) =>
        Effect.map(Effect.forEach(rows, f, options), (mapped) => Section.make(title, mapped)),
      options
    ),
    make
  )

/** Every row of `list`, in section order. */
const rows = <E>(list: Type<E>): readonly E[] => list.sections.flatMap((section) => section.rows)

/**
 * `ungrouped` in one section per title `titleOf` gives, the sections in the
 * order each title first appears and each section's rows in theirs.
 *
 * @remarks
 * A `Map` rather than `Array.groupBy`'s record, which hoists integer-like keys
 * ahead of the rest in numeric order.
 */
const groupBy = <E>(ungrouped: Iterable<E>, titleOf: (row: E) => string): Type<E> => {
  const byTitle = new Map<string, E[]>()
  for (const row of ungrouped) {
    const title = titleOf(row)
    const section = byTitle.get(title)
    if (section === undefined) byTitle.set(title, [row])
    else section.push(row)
  }
  return make(Array.from(byTitle, ([title, grouped]) => Section.make(title, grouped)))
}

/** `section` after `list`'s sections. */
const append = <E>(list: Type<E>, section: Section.Type<E>): Type<E> =>
  make([...list.sections, section])

export { append, empty, forEach, groupBy, make, map, rows }
export type { Type }
