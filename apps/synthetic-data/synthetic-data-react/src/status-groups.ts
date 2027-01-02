import type { EntryOutcome } from '@wildflowerhealthio/fhir-r4/clients'
import { HttpStatus } from '@wildflowerhealthio/fhir-r4/http'
import { Array as Arr, Option, Order, pipe, Record } from 'effect'

/** A status line and the outcomes answered with it, in the order given. */
interface StatusGroup {
  readonly status: string
  readonly outcomes: Arr.NonEmptyReadonlyArray<EntryOutcome.Type>
}

/**
 * The order the status groups are shown in: failures first, then by
 * ascending HTTP code, a line with no code (`No response`, `Not sent`) last
 * among the failures.
 */
const statusGroupOrder: Order.Order<StatusGroup> = Order.mapInput(
  Order.tuple(Order.boolean, Order.boolean, Option.getOrder(Order.number)),
  ({ status }) => {
    const code = HttpStatus.codeOf(status)
    return [HttpStatus.lineIsSuccess(status), Option.isNone(code), code] as const
  }
)

/** `outcomes` grouped by the status line each was answered with, in {@link statusGroupOrder}. */
const statusGroupsOf = (outcomes: readonly EntryOutcome.Type[]): readonly StatusGroup[] =>
  pipe(
    outcomes,
    Arr.groupBy(({ status }) => status),
    Record.toEntries,
    Arr.map(([status, grouped]): StatusGroup => ({ status, outcomes: grouped })),
    Arr.sortBy(statusGroupOrder)
  )

export { type StatusGroup, statusGroupsOf }
