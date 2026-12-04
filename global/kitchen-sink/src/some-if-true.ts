import { Function, Option } from 'effect'

/**
 * `Some` of what `make` gives when `condition` is true; `None` when it is
 * false, and `make` is not called.
 *
 * @remarks
 * For the end of a pipe that has come to a boolean:
 * `pipe(choice, isSaveAsNew, someIfTrue(() => write))`. Where the value is
 * already in hand and the condition is a predicate on it,
 * `Option.liftPredicate` does it.
 */
const someIfTrue: {
  <A>(make: Function.LazyArg<A>): (condition: boolean) => Option.Option<A>
  <A>(condition: boolean, make: Function.LazyArg<A>): Option.Option<A>
} = Function.dual(2, <A>(condition: boolean, make: Function.LazyArg<A>): Option.Option<A> =>
  condition ? Option.some(make()) : Option.none()
)

export { someIfTrue }
