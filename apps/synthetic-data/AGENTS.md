# AGENTS.md — apps/synthetic-data

The **Synthetic Data Loader**: a SMART app that loads a published synthetic
data snapshot into the FHIR server it is connected to, published at
<https://synthetic-data.wildflowerhealth.io/> (tile `synthetic-data`).

- **[`synthetic-data-web`](./synthetic-data-web/AGENTS.md)** — the app: its
  SMART registration, its root and its one route.
- **[`synthetic-data-react`](./synthetic-data-react/AGENTS.md)** —
  `SyntheticDataScreen`: reads a snapshot from its address, lists its members to
  choose from, reads the chosen members' files back and, only when every file
  reads, writes them to the FHIR server in reference order, showing each
  resource's outcome.

What a snapshot is, the generators behind it, and fetching the published one
are the [`synthetic-data` slice's](../../slices/synthetic-data/AGENTS.md).
