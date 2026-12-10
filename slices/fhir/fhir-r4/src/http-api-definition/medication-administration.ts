import { buildDomainResourceHttpApiGroup } from '../internal/domain-resource-http-api-definition.ts'
import { MedicationAdministration } from '../resources/medication-administration/index.ts'
import { SearchParams as MedicationAdministrationSearchParams } from '../resources/medication-administration/search-params.ts'

const httpApiGroup = buildDomainResourceHttpApiGroup(
  'MedicationAdministration',
  MedicationAdministration.Schema,
  MedicationAdministrationSearchParams
)

export { httpApiGroup }
