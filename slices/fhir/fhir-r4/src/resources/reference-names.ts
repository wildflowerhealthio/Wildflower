/**
 * Whether a reference names a resource a store holds.
 *
 * @packageDocumentation
 */
import { Option } from 'effect'

import type { ReferenceType } from '../data-types/complex/identifier-and-reference.ts'
import type { FhirResourceWithId } from './fhir-resource-with-id.ts'
import { identifiersOf } from './fhir-resource.ts'
import * as LiteralReference from './literal-reference.ts'
import * as LogicalReference from './logical-reference.ts'

/**
 * Whether `literal` is the relative literal `resource` sits under, whatever
 * version it pins (`LiteralReference.parse`). `false` for an absolute one,
 * whose server is not known to be the one that holds `resource`, and for one
 * R4's grammar does not read.
 */
const isRelativeLiteralOf = (literal: string, resource: FhirResourceWithId): boolean =>
  Option.exists(
    LiteralReference.parse(literal),
    ({ base, resourceType, id }) =>
      Option.isNone(base) && resourceType === resource.resourceType && id === resource.id
  )

/** Whether `resource` carries the identifier `logicalReference` names a record of its type by. */
const carriesIdentifierOf = (
  logicalReference: LogicalReference.Type,
  resource: FhirResourceWithId
): boolean =>
  identifiersOf(resource).some((identifier) =>
    Option.exists(
      LogicalReference.tryFromIdentifier(resource.resourceType, identifier),
      (ofResource) => LogicalReference.equivalence(logicalReference, ofResource)
    )
  )

/**
 * Whether `reference` names `resource`, a resource a store holds:
 *
 * - with a literal: by the relative literal `resource` sits under
 *   ({@link isRelativeLiteralOf}), whatever identifier it also carries;
 * - with no literal: by a type and a qualified identifier `resource`
 *   carries (`LogicalReference.tryFromReference`). A number says who it
 *   identifies and not where they are stored, and sources reuse numbers, so
 *   a reference by identifier can name several resources.
 */
const referenceNames = (reference: ReferenceType, resource: FhirResourceWithId): boolean =>
  reference.reference === null
    ? Option.exists(LogicalReference.tryFromReference(reference), (logicalReference) =>
        carriesIdentifierOf(logicalReference, resource)
      )
    : isRelativeLiteralOf(reference.reference, resource)

export { referenceNames }
