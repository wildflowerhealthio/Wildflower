import { Array as Arr, Order } from 'effect'

/**
 * Where one value stands against what is stored, in result words: `new`,
 * nothing stored under its id; `updated`, stored saying something else;
 * `withdrawn`, stored and nothing supports it any more; `current`, stored as
 * the rule would write it.
 */
type ValueState = 'new' | 'updated' | 'withdrawn' | 'current'

/**
 * Every state, worst first: the further what the server shows is from what
 * the rule makes now. A withdrawn value shows something nothing supports, an
 * updated one shows a wrong answer, a new one shows nothing where there is
 * an answer, and a current one is right.
 */
const STATES_WORST_FIRST: Arr.NonEmptyReadonlyArray<ValueState> = [
  'withdrawn',
  'updated',
  'new',
  'current',
]

const worstFirst: Order.Order<ValueState> = Order.mapInput(Order.number, (state: ValueState) =>
  STATES_WORST_FIRST.indexOf(state)
)

/** The state of a day, or of anything that holds several values: the worst of theirs. */
const worstStateOf = (states: Arr.NonEmptyReadonlyArray<ValueState>): ValueState =>
  Arr.min(states, worstFirst)

export { STATES_WORST_FIRST, worstStateOf }
export type { ValueState }
