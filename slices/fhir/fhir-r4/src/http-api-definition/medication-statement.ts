import { buildDomainResourceHttpApiGroup } from '../internal/domain-resource-http-api-definition.ts'
import { MedicationStatement } from '../resources/medication-statement/index.ts'
import { SearchParams as MedicationStatementSearchParams } from '../resources/medication-statement/search-params.ts'

const httpApiGroup = buildDomainResourceHttpApiGroup(
  'MedicationStatement',
  MedicationStatement.Schema,
  MedicationStatementSearchParams
)

export { httpApiGroup }
