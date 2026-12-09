import { buildDomainResourceHttpApiGroup } from '../internal/domain-resource-http-api-definition.ts'
import { Endpoint } from '../resources/endpoint/index.ts'
import { SearchParams as EndpointSearchParams } from '../resources/endpoint/search-params.ts'

const httpApiGroup = buildDomainResourceHttpApiGroup(
  'Endpoint',
  Endpoint.Schema,
  EndpointSearchParams
)

export { httpApiGroup }
