/**
 * The status a resource states, for every type that has one.
 *
 * @packageDocumentation
 */
import { Option } from 'effect'

import type { FhirResource } from './fhir-resource.ts'

/** The code `resource` states its status by (`status`); `None` for a type with none, or a status left out. */
const statusOf = (resource: FhirResource): Option.Option<string> =>
  'status' in resource ? Option.fromNullable(resource.status) : Option.none()

export { statusOf }
