/**
 * Logical reference of: the logical reference a held reference is, the same
 * value for the same reference.
 *
 * @packageDocumentation
 */
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Memo } from '@wildflowerhealthio/kitchen-sink'
import type { Option } from 'effect'

/**
 * Each reference's logical reference, by the reference.
 *
 * @remarks
 * The one mutable value of the module, private to it and written only by
 * {@link logicalReferenceOf}.
 */
const read = Memo.make<Option.Option<LogicalReference.Type>>()

/**
 * The logical reference `heldReference` is (`LogicalReference.tryFromReference`:
 * no literal, an R4 resource type and a qualified identifier); `None` for any
 * other. The same value each time for the same reference.
 */
const logicalReferenceOf = (heldReference: ReferenceType): Option.Option<LogicalReference.Type> =>
  Memo.getOrWorkOut(read, [heldReference], () => LogicalReference.tryFromReference(heldReference))

export { logicalReferenceOf }
