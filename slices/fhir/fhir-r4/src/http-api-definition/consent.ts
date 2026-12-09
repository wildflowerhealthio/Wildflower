import { buildDomainResourceHttpApiGroup } from '../internal/domain-resource-http-api-definition.ts'
import { Consent } from '../resources/consent/index.ts'
import { SearchParams as ConsentSearchParams } from '../resources/consent/search-params.ts'

const httpApiGroup = buildDomainResourceHttpApiGroup('Consent', Consent.Schema, ConsentSearchParams)

export { httpApiGroup }
