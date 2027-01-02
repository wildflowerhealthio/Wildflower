/**
 * What the signed-in server says it serves, as the launcher reads it to
 * know whether the server has what it needs: its SMART configuration
 * (`/.well-known/smart-configuration`) and its CapabilityStatement
 * (`/metadata`), each at the FHIR base, the origin's root.
 *
 * Namespace module (`import { ServerSupport } from '@wildflowerhealthio/apps-core-js/http-api-definition'`).
 * Each is read only for the field the launcher looks at.
 */

import { HttpApiEndpoint, HttpApiGroup } from '@effect/platform'
import { Schema } from 'effect'

/** The SMART configuration, read for the client registration endpoint it advertises. */
const SmartConfigurationSchema = Schema.Struct({
  registration_endpoint: Schema.optionalWith(Schema.String, { as: 'Option' }),
})

/** The CapabilityStatement, read for the operations each of its `rest` entries lists. */
const CapabilityStatementSchema = Schema.Struct({
  resourceType: Schema.Literal('CapabilityStatement'),
  rest: Schema.optionalWith(
    Schema.Array(
      Schema.Struct({
        operation: Schema.optionalWith(
          Schema.Array(
            Schema.Struct({ name: Schema.String, definition: Schema.optional(Schema.String) })
          ),
          { default: () => [] }
        ),
      })
    ),
    { default: () => [] }
  ),
})
type CapabilityStatement = typeof CapabilityStatementSchema.Type

const httpApiGroup = HttpApiGroup.make('server-support', { topLevel: false })
  .add(
    HttpApiEndpoint.get('GetSmartConfiguration', '/.well-known/smart-configuration').addSuccess(
      SmartConfigurationSchema
    )
  )
  .add(
    HttpApiEndpoint.get('GetCapabilityStatement', '/metadata').addSuccess(CapabilityStatementSchema)
  )

export { CapabilityStatementSchema, httpApiGroup, SmartConfigurationSchema }
export type { CapabilityStatement }
