import { buildDomainResourceHttpApiGroup } from '../internal/domain-resource-http-api-definition.ts'
import { Condition } from '../resources/condition/index.ts'
import { SearchParams as ConditionSearchParams } from '../resources/condition/search-params.ts'

const httpApiGroup = buildDomainResourceHttpApiGroup(
  'Condition',
  Condition.Schema,
  ConditionSearchParams
)

export { httpApiGroup }
