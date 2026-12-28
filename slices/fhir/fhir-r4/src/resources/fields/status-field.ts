/**
 * The `status` field, which most resource types have.
 *
 * @packageDocumentation
 */
import { Option } from 'effect'

import type { FhirResource } from '../fhir-resource.ts'

/** The code `resource` states its status by; `None` for a type with no `status`, or one left out. */
const codeOf = (resource: FhirResource): Option.Option<string> =>
  'status' in resource ? Option.fromNullable(resource.status) : Option.none()

export { codeOf }
