import { buildDomainResourceHttpApiGroup } from '../internal/domain-resource-http-api-definition.ts'
import { List } from '../resources/list/index.ts'
import { SearchParams as ListSearchParams } from '../resources/list/search-params.ts'

const httpApiGroup = buildDomainResourceHttpApiGroup('List', List.Schema, ListSearchParams)

export { httpApiGroup }
