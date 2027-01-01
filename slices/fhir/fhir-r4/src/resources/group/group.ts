// SKETCH, not compiled code: the model to agree before the real schema is written.

/**
 * FHIR R4 `Group`, narrowed to what this repo writes: a list of people a
 * record is about.
 *
 * @remarks
 * Only an enumerated group of people: `type` is `person`, `actual` is `true`,
 * and each member is a `Patient` or a `Practitioner`. FHIR's `Group.member`
 * cannot hold an `Organization`, so an organization is never a member.
 * `characteristic`, `quantity`, `managingEntity` and a member's `period` and
 * `inactive` are not modelled.
 */
const Schema: Schema.Schema<Type, FhirR4.Group>

interface Type {
  readonly resourceType: 'Group'
  readonly id: string | null
  readonly identifier: readonly IdentifierType[]
  readonly type: 'person'
  readonly actual: true
  readonly name: string | null
  readonly member: readonly GroupMember.Type[]
}

// group-member.ts
interface GroupMemberType {
  /** A `Patient` or a `Practitioner`. */
  readonly entity: ReferenceType
}

// search-params.ts: `_count`, `_cursor`, `_id`, `identifier`, `member`.
