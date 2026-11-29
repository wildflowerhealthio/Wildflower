/**
 * A memo: the results of a pure function, each kept under the values it was
 * worked out from, so the same values give back the same result object.
 *
 * @remarks
 * A memo is mutable: each memo, private to the module that holds it, is
 * among that module's only mutable values, written only through
 * {@link getOrWorkOut}. The values it is keyed by are never changed once
 * made, so the result held under them stays theirs. Every object of a key
 * is held weakly and only its strings strongly, so a result lives as long
 * as every object in its key does.
 *
 * @packageDocumentation
 */
import { Array as Arr, Option } from 'effect'

/** What one value of a key is: an object, compared by identity, or a string, compared by value. */
type KeyPart = object | string

/**
 * What a memo's results are kept under: an object first, then any objects
 * and strings, each compared as a {@link KeyPart} is.
 */
type Key = readonly [object, ...KeyPart[]]

/**
 * One step down a memo's keys: the result kept under the key that ends here,
 * and the steps under each next object and each next string, each map made
 * when the first step under it is.
 */
interface Node<TResult> {
  byObject: WeakMap<object, Node<TResult>> | null
  byString: Map<string, Node<TResult>> | null
  result: Option.Option<TResult>
}

/** A memo of results of one function, by the key each was worked out from. */
interface Type<TResult> {
  readonly byFirst: WeakMap<object, Node<TResult>>
}

const emptyNode = <TResult>(): Node<TResult> => ({
  byObject: null,
  byString: null,
  result: Option.none(),
})

/** A memo with no result kept yet. */
const make = <TResult>(): Type<TResult> => ({ byFirst: new WeakMap() })

/** The step under `part` from `node`, made empty there when there is none. */
const stepUnder = <TResult>(node: Node<TResult>, part: KeyPart): Node<TResult> => {
  if (typeof part === 'string') {
    const byString = node.byString ?? new Map<string, Node<TResult>>()
    node.byString = byString
    const held = byString.get(part)
    if (held !== undefined) return held
    const made = emptyNode<TResult>()
    byString.set(part, made)
    return made
  }
  const byObject = node.byObject ?? new WeakMap<object, Node<TResult>>()
  node.byObject = byObject
  const held = byObject.get(part)
  if (held !== undefined) return held
  const made = emptyNode<TResult>()
  byObject.set(part, made)
  return made
}

/**
 * The result `memo` keeps under `key`, first worked out by `workOut` and kept
 * there when it keeps none.
 *
 * @param memo - The memo, private to the module whose function it remembers
 * @param key - Every value the result is worked out from: objects by
 *   identity, strings by value
 * @param workOut - Works the result out from the values `key` names
 *
 * @remarks
 * Each object of `key` holds the steps after it weakly, so the result is
 * collected once any object of its key is.
 */
const getOrWorkOut = <TResult>(memo: Type<TResult>, key: Key, workOut: () => TResult): TResult => {
  const [first, ...rest] = key
  const firstNode = memo.byFirst.get(first) ?? emptyNode<TResult>()
  if (!memo.byFirst.has(first)) memo.byFirst.set(first, firstNode)
  const node = Arr.reduce(rest, firstNode, stepUnder)
  return Option.getOrElse(node.result, () => {
    const workedOut = workOut()
    node.result = Option.some(workedOut)
    return workedOut
  })
}

export { getOrWorkOut, make }
export type { Key }
