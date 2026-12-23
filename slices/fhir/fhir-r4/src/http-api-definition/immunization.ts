import { buildDomainResourceHttpApiGroup } from '../internal/domain-resource-http-api-definition.ts'
import { Immunization } from '../resources/immunization/index.ts'
import { SearchParams as ImmunizationSearchParams } from '../resources/immunization/search-params.ts'

const httpApiGroup = buildDomainResourceHttpApiGroup(
  'Immunization',
  Immunization.Schema,
  ImmunizationSearchParams
)

export { httpApiGroup }
