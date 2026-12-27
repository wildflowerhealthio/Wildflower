import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { localResourceId } from '@wildflowerhealthio/fhir-r4/identity'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Schema } from 'effect'

import type * as Derivation from '../derivation/derivation.ts'

/** The identifier system whose value is a URI: here, the rule's canonical URL. */
const URI_SYSTEM = 'urn:ietf:rfc:3986'

/**
 * One rule at one version, as the FHIR `Device` that made what it wrote:
 * every derived Observation's `device` and its Provenance's `assembler`.
 *
 * @remarks
 * `fhir-r4` has no `Device` resource, so this is the narrowest one that says
 * which rule and which version: the canonical URL as an identifier, the title
 * as its name for a person, and the version. Its wire form and its decoded
 * form are the same.
 */
const RuleDeviceSchema = Schema.Struct({
  resourceType: Schema.Literal('Device'),
  id: Schema.String,
  identifier: Schema.Tuple(
    Schema.Struct({ system: Schema.Literal(URI_SYSTEM), value: Schema.String })
  ),
  deviceName: Schema.Tuple(
    Schema.Struct({ name: Schema.String, type: Schema.Literal('user-friendly-name') })
  ),
  version: Schema.Tuple(Schema.Struct({ value: Schema.String })),
})

type Type = typeof RuleDeviceSchema.Type

/** What a device says of its rule: which rule, at which version, by its title. */
type RuleAtVersion = Pick<Derivation.Type<FhirResourceWithId>, 'canonical' | 'version' | 'title'>

/** The id the device of `rule` is stored under: `localResourceId` over its canonical URL and version. */
const idOf = (rule: Pick<RuleAtVersion, 'canonical' | 'version'>): string =>
  localResourceId(rule.canonical.href, 'Device', rule.version)

/** The device of `rule` at its version. */
const make = (rule: RuleAtVersion): Type => ({
  resourceType: 'Device',
  id: idOf(rule),
  identifier: [{ system: URI_SYSTEM, value: rule.canonical.href }],
  deviceName: [{ name: rule.title, type: 'user-friendly-name' }],
  version: [{ value: rule.version }],
})

/** A reference to the device of `rule`, its title and version as the display. */
const referenceOf = (rule: RuleAtVersion): IdentifierAndReference.ReferenceType => ({
  ...IdentifierAndReference.referenceTo({ resourceType: 'Device', id: idOf(rule) }),
  display: `${rule.title} ${rule.version}`,
})

export { idOf, make, referenceOf, RuleDeviceSchema as Schema }
export type { RuleAtVersion, Type }
