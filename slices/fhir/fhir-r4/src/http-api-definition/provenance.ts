import { buildDomainResourceHttpApiGroup } from '../internal/domain-resource-http-api-definition.ts'
import { Provenance } from '../resources/provenance/index.ts'
import { SearchParams as ProvenanceSearchParams } from '../resources/provenance/search-params.ts'

const httpApiGroup = buildDomainResourceHttpApiGroup(
  'Provenance',
  Provenance.Schema,
  ProvenanceSearchParams
)

export { httpApiGroup }
