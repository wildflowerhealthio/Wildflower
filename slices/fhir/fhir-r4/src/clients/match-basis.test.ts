import { describe, expect, it } from 'vite-plus/test'

import { MatchBasis } from './index.ts'

describe('MatchBasis.gradeOf', () => {
  it.each([
    { basis: MatchBasis.IdentifierCarriedByOneRecord(), grade: 'certain' },
    { basis: MatchBasis.IdentifierCarriedBySeveralRecords(), grade: 'probable' },
    { basis: MatchBasis.StoredUnderIdDerivedFromIdentifier(), grade: 'certain' },
    {
      basis: MatchBasis.StoredUnderIdDerivedFromIdentifierAmongSeveralRecords(),
      grade: 'probable',
    },
    { basis: MatchBasis.IdentifierSharedByPatientsBornOnDifferentDays(), grade: 'possible' },
    { basis: MatchBasis.IdentifierSharedByRecordsOfDifferentPatients(), grade: 'possible' },
    { basis: MatchBasis.FamilyAndGivenNamesAgree(), grade: 'probable' },
    { basis: MatchBasis.OnlyFamilyNameAgrees(), grade: 'possible' },
    { basis: MatchBasis.OnlyGivenNameAgrees(), grade: 'possible' },
  ])('should grade $basis._tag $grade', ({ basis, grade }) => {
    expect(MatchBasis.gradeOf(basis)).toBe(grade)
  })
})
