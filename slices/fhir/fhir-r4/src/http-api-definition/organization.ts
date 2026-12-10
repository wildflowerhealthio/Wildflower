import { buildDomainResourceHttpApiGroup } from '../internal/domain-resource-http-api-definition.ts'
import { Organization } from '../resources/organization/index.ts'
import { SearchParams as OrganizationSearchParams } from '../resources/organization/search-params.ts'

const httpApiGroup = buildDomainResourceHttpApiGroup(
  'Organization',
  Organization.Schema,
  OrganizationSearchParams
)

export { httpApiGroup }
