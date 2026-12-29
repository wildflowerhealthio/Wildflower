import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Effect } from 'effect'

import { chromeFhirCapturePick, fhirDocumentPick, rexallFixturePick } from './fixture-picks.ts'
import {
  AS_OF,
  dicomPick,
  LATER_AS_OF,
  lifeLabsPick,
  rexallPick,
  shoppersPick,
} from './generated-picks.ts'

/** One golden: its file's name, and the batch it picks. */
interface GoldenCase {
  readonly name: string
  readonly picks: Effect.Effect<readonly PickedFile.NamedBytes[], unknown>
}

/** The goldens: each source kind alone, then one batch of several. */
const GOLDEN_CASES: readonly GoldenCase[] = [
  { name: 'fhir-har', picks: Effect.succeed([chromeFhirCapturePick()]) },
  // A DocumentReference and the Binary its attachments name: the one case
  // holding a keyless record, whose id is minted.
  { name: 'fhir-document-har', picks: Effect.all([fhirDocumentPick()]) },
  { name: 'rexall-fixtures-har', picks: Effect.all([rexallFixturePick()]) },
  { name: 'rexall-har', picks: Effect.all([rexallPick('rexall.har', AS_OF)]) },
  { name: 'shoppers-har', picks: Effect.all([shoppersPick()]) },
  { name: 'lifelabs-pdf', picks: Effect.all([lifeLabsPick()]) },
  { name: 'dicom', picks: Effect.all([dicomPick()]) },
  {
    // Two exports of one Rexall account carry the same Patient, beside a file
    // of every other format.
    name: 'multi-file',
    picks: Effect.all([
      rexallPick('rexall.har', AS_OF),
      rexallPick('rexall-later.har', LATER_AS_OF),
      Effect.succeed(chromeFhirCapturePick()),
      lifeLabsPick(),
      dicomPick(),
    ]),
  },
]

export { GOLDEN_CASES }
export type { GoldenCase }
