import { buildDomainResourceHttpApiGroup } from '../internal/domain-resource-http-api-definition.ts'
import { Location } from '../resources/location/index.ts'
import { SearchParams as LocationSearchParams } from '../resources/location/search-params.ts'

const httpApiGroup = buildDomainResourceHttpApiGroup(
  'Location',
  Location.Schema,
  LocationSearchParams
)

export { httpApiGroup }
