import { buildDomainResourceHttpApiGroup } from '../internal/domain-resource-http-api-definition.ts'
import { AllergyIntolerance } from '../resources/allergy-intolerance/index.ts'
import { SearchParams as AllergyIntoleranceSearchParams } from '../resources/allergy-intolerance/search-params.ts'

const httpApiGroup = buildDomainResourceHttpApiGroup(
  'AllergyIntolerance',
  AllergyIntolerance.Schema,
  AllergyIntoleranceSearchParams
)

export { httpApiGroup }
