/**
 * The entity tag a FHIR server names a resource's version by: the `ETag` it
 * answers a read and a write with, and the `If-Match` a version-checked
 * update sends back (FHIR R4 § 3.1.0.5, § 3.1.0.5.1).
 *
 * @packageDocumentation
 */
import { Option } from 'effect'

/** A weak entity tag, `W/"3"`, or the strong form `"3"` a client may also send. */
const ENTITY_TAG = /^(?:W\/)?"(?<versionId>[^"]+)"$/u

/** The entity tag that names `versionId`, in the weak form FHIR uses: `W/"<versionId>"`. */
const fromVersionId = (versionId: string): string => `W/"${versionId}"`

/** The version id `entityTag` names, `None` when it is not an entity tag. */
const intoVersionId = (entityTag: string): Option.Option<string> =>
  Option.fromNullable(ENTITY_TAG.exec(entityTag)?.groups?.['versionId'])

export { fromVersionId, intoVersionId }
