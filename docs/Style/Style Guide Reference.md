# Style Guide Reference

How code, designs and PRs in this repository are expected to look, distilled from the maintainer's reviews. Each rule is a bold statement, what to do, and an example where one helps. Quotes are hers, kept where the wording itself is the test. A PR number points at the thread that set the rule.

[Review Standards](../Agents/Review%20Standards%20Reference.md) is the pre-push checklist of defects; this guide says what "good" looks like at every altitude, and links rules already there rather than restating them. Read it before designing a change, and check a diff against it before pushing. Structure and line-level reading count equally: a well-placed PR that reads badly gets the same "changes requested" as a tidy one in the wrong place.

## 1. The reviewer's lens

The maintainer reads names first, then asks what each new concept is for:

- **"What is this, really?"** Vague nouns (`Unit`, `Init`, `Context`, `Core`, `Signal`, `Lease`) are stopped until they can be stated plainly (#676).
- **"Does this already exist?"** Before any new type, store, helper or constant, look for a FHIR type, Effect module, existing store, kitchen-sink helper or crate that already says it (#712).
- **"Can this be simpler?"** Every mode, flag, wrapper and indirection must justify itself (#1219).

## 2. System design

### 2.1 Where code lives

- **Slices are layered and pure at the core.** `<name>-core` is pure; adapters depend on it, never the reverse and never on each other (a host adapter does not import the React one). Logic that needs no React or platform goes in core. Fix the placement, not the import. See [slices/AGENTS.md](../../slices/AGENTS.md) (#23, #676).
- **Generic helpers go to `kitchen-sink`, FHIR helpers to `fhir-r4`.** `stripTrailingSlash`, `NonBlankString`, `useContextOrThrow` and test logging layers live in kitchen-sink; Quantity arithmetic, `.empty` values and date search parsing live in the relevant `fhir-r4` namespace (#752).
- **Code used by one product lives with that product.** A slice only the website uses moves into the website's app folder; HAR code lives in the HAR package. Apps compose and hold no business logic (#48, #1281).
- **A package does one job and mirrors its siblings.** A crate that only sets up FHIR R4 is `fhir-r4-rust`, matching the TS split. Read the neighbouring package before designing a new one; new Rust slices follow gatekeeper-rust's patterns (#146, #177).

### 2.2 One source of truth

[Review Standards §1](../Agents/Review%20Standards%20Reference.md#1-one-source-of-truth-across-boundaries), [§2](../Agents/Review%20Standards%20Reference.md#2-a-faithful-mirror-claim-requires-parity-tests) and [§10](../Agents/Review%20Standards%20Reference.md#10-read-config-dont-assume) are the checklist. The habits behind them:

- **Shared values are read from one file.** Issuer, scopes, ports and origins live in `tauri-shared-config.json` or `dev-app-ports.json` and are read by both languages; a port pinned in two languages is a drift hazard (#253).
- **Derive, don't redefine.** Types come from schemas, route paths from the generated route tree, bridge handler types from the message schemas. Where two copies must exist, such as a TS mirror of a Rust model, a test fails when they diverge (#19, #160).
- **A rule is stated in one place.** The function that needs an order sorts its own input (`IncomingRecord.inMergeOrder`) rather than asking callers to; other docs point at it and say no more (#1585).

### 2.3 Extend, reuse, borrow

- **Extend the existing piece rather than adding a parallel one.** "Don't invent a new store, just add impl methods to the other one." When a ticket proposes machinery the code already has, the codebase beats the ticket (#241).
- **Off-the-shelf before custom, even for names.** Check Effect (Platform, `Encoding`, `Array`'s binary search), the package's dependencies, kitchen-sink and the crate ecosystem (the Tauri dialog plugin, rathole's `Config` structs) before writing a helper or runner, and borrow their names where you don't borrow their code. A helper with no caller is deleted (#1001, #1371).
- **Ship the simplest fix first.** Land the smallest fix for the diagnosed cause; offer the rest only if the bug survives (#880).

### 2.4 Boundaries and layers

- **Rust slices: pure domain actions, a thin store, adapting handlers.** The store is a trait of simple CRUD on domain types; domain actions hold the logic; HTTP handlers only transform wire input, call an action and transform the output. Writes take the concrete kind, and choosing the table is domain logic. A wire-only shape such as `NewCloudApp` is resolved by the HTTP layer before the domain sees it (#355, #356).
- **Policy sits at the edge, not inside helpers.** Who may connect is middleware applied where routes are mounted; a path helper or origin reader does not also test the peer (#30, #125).
- **Effect code takes its dependencies from the context.** Services, the clock and the store come from the context, not parameters: `DateTime.now`, never `Date.now()`, even if functions start returning effects (#19).
- **Decode at the boundary.** Bodies are parsed and responses declared by the route and API definitions, not by hand in a handler (#19).

### 2.5 HTTP and resource design

- **APIs are resource-shaped.** A PATCH on the field that changes, not an enable/disable verb; `PUT /home-screen` with the whole ordered array so ordering is atomic. Disabling is a timestamp the server clamps to now; enabling sets it to null (#258, #736).
- **Match the RFC's vocabulary.** "I want to match them fairly exactly." Device flow, not "out of band"; the spec's error codes (`invalid_grant`) and required headers (#19, #149).
- **Status codes are exact and declared.** A 404 is a 404; a client declares the 204 and 302 it accepts. A trailing slash in a route table is a fault (#253, #258).

### 2.6 Pre-launch defaults

[Review Standards §12](../Agents/Review%20Standards%20Reference.md#12-pre-launch-defaults-no-compatibility-no-swallowed-errors): no backwards compatibility, errors bubble. Its corollaries:

- **Delete, don't deprecate.** Dead code, empty exports, stale `TODO.md` files and drifted design docs go in the PR that makes them dead (#1000).
- **YAGNI.** Add fields and columns when they are truly required (#177).

### 2.7 Security and safety defaults

- **Default-deny at the edge, redundantly.** The server's only listener is the tunnel listener ([wildflower-server-rust/AGENTS.md](../../apps/host/wildflower-server/wildflower-server-rust/AGENTS.md)). A request that reaches a handler without the edge's marker is refused and logged, even where the edge should have stopped it. Gate before side effects, no fail-open defaults: [Review Standards §5](../Agents/Review%20Standards%20Reference.md#5-security-ordering-and-defaults) (#241).
- **Crash on the impossible; never default it.** "If there's no byte, surely we should crash or try again not default to zero?" A missing SOP class is a parse error, not `?? ''`; a failing migration fails. In Effect, `Effect.die` for the impossible and a typed failure for everything else (#19, #712).
- **Panicking is the caller's choice.** Library functions return `Result` or `Option`, never `expect`; inside a transaction, fail with a result so it rolls back (#355).
- **Locks are explicit and brief.** One lock per shared map, held as briefly as possible; `BEGIN IMMEDIATE` when a read decides a write (#177, #355).
- **Secrets and assets.** Client secrets use a slow salted KDF. Hosted pages do not reach the LAN; loopback targets stay allowed. Large assets ship as files, not strings compiled into the binary (#149, #324, #1147).

## 3. Modules and files

- **Namespace-style modules.** One concept per file, exported as a namespace holding `Schema`, `Type`, `make` and its operations, read as `HarSelection.make(...)`: `DomainResource.UpsertEvent`, not `DomainResourceUpsertEvent`. An abstract class is a namespace with a type and a make. `import { Schema as ES }` is banned (#14, #752).
- **A file owns a decision.** Split by Parnas's test: which decision does this file keep, and how many other files also know it? A concept's file holds its type, constructors, accessors and the transitions that depend on its insides; a rule that could change without the concept changing gets its own file with its args struct. Outside a concept's file, nobody builds it from an object literal or re-derives a decision it owns (`copies[0]`). Sorting files by grammar, nouns here and verbs there, is the anti-pattern (#1552).
- **Busy files become a folder with an index.** One route per file mirroring the route path; one domain action per file; a human-named folder whose index collects the exports. A busy index calls for a sub-entry or a namespace (#149, #355, #1149).
- **Colocate code with its one user.** Route-only files sit beside the route; a wire type used by one route is declared in its file; a one-caller helper moves to its caller (#355, #1270).
- **No barrel files.** Define in a logical file and collect exports in the named index; import directly; never re-export a module's contents beside the module (#15, #843).
- **File names tell the truth.** `tab-mapping.ts` with no mapping is `tabs.ts`; `download.rs` that takes an id is `download_by_id.rs`. Non-test code sits above the Rust test block (#160, #353).

## 4. Types and data modelling

- **Start from the FHIR resource and narrow it.** No parallel domain types with `toFhir`/`fromFhir` adapters. Define a schema that decodes a parsed `fhir-r4` type into a narrowed, branded extension guaranteeing the required data, and export getters. "Pass around a FHIR object and have getters for these fields." (PR #752) A domain-specific medication representation "that duplicates so much from the fhir-r4 package" is a smell (PR #747). Brands mark a narrowed schema; branded id schemas were removed "for the sake of ergonomics" (PRs #19, #28, #30).
- **"Could this be schema code?"** Range checks, exactly-one lookups and all-or-nothing readers are `Schema.filter`, `transformOrFail` or refinements, not helper predicates. "This whole PR needs an audit for 'could this be schema code?'" (PR #752) A bidirectional encode/decode pair "should be assembled into a complete schema that fails as one expects for a schema" (PRs #381, #445). "These methods should expect values to parse before trying to manicure the data." (PR #747) `unknown` plus `Array.isArray`/`instanceof` checks inside logic is the smell; chained conditions become schema decodes (PR #413).
- **Model cases as unions, not optionals.** "This seems to me like two (maybe 3?) cases, please use an enum of cases instead of all these optionals." (PR #333) `EditorState | null` becomes a tagged union in a namespace (PR #620); a discriminated union of props over boolean flags (PR #8); `Data.TaggedEnum` for state (PR #271).
- **Absence is modelled honestly.** An `Option` where a value may be absent; an `Either` with named failure cases where null "has a lot of semantics" (PRs #506, #1167, #1168). Return `Either` rather than a sentinel string so the caller can show the error (PR #23). Use `?? null`, never `orUndefined` (PR #39). If the data really carries a field, the field is mandatory; optionals are not a way to defer modelling (PR #712). A nullable field says nullable, not optional (PR #14), and whether a column is nullable is decided at the schema and tested (PR #19). An empty collection is empty, not `None` (PR #149).
- **A new type must earn its keep.** Suspects: single-variant enums, "confusing half objects", parameter bags that repeat an existing type, anonymous multi-field returns, enums mirroring one that exists, `ListEntry` types that are just the entity (PRs #314, #718, #722, #730, #747). "Does this app struct do anything at all?" (PR #355) See [Review Standards §11](../Agents/Review%20Standards%20Reference.md#11-types-must-earn-their-keep-decode-before-transforming).
- **Sets that coincide are not one concept.** When the same resource types gate several features, name each list for the capability it gates and keep it beside that capability's per-type rule: "you're getting caught on the temporary fact that some linking behaviour only exists for patients and providers" (PR #1586). `PersonResource` and `PickableType` gave way to `ExistingRecordQuery.QueriableResourceType`. Before proposing a shared concept, check the roadmap for a type that would break it.
- **Args structs and object parameters.** Several same-typed positional parameters are a transposition hazard: take a labelled object in TS (PRs #113, #752, #1258) and an `*Args` struct in Rust (PRs #149, #238, #355, #1219). Store methods take args structs "where the names match up with the return object types" (PR #355). Tuples with meaning get named fields (PRs #304, #1033). Absent a clearer order, parameters go from least-changing to most-changing: the table built once first, the value that varies call to call last (PR #1553).
- **Newtypes convert, never expose `.0`.** `JsonColumn`/`UriColumn` implement `From` both ways "so this doesn't have a magic `.0`" (PR #149). A `From` impl beats a `*_from_row` function (PR #355). A bool with a policy meaning may be a newtype with a clear default (PR #730).
- **Time is typed.** Effect `DateTime` and `Duration` in TS, never numbers of seconds or JS dates (PRs #19, #22, #29, #104, #125, #444); chrono/`Instant` types in Rust rather than `i64` claims (PR #149). Formatting goes through Effect "so the style is handled globally and deterministically" (PR #22).
- **Primitives are as narrow as the data.** `Schema.JsonNumber`/`Schema.finite()`; `Schema.Int` where the value is a count; `Schema.NonEmptyString` where emptiness is not meaningful (PRs #27, #30, #131). Prefer Effect's built-in schemas (`NonEmptyTrimmedString`) to custom ones; use standard codes (UCUM) directly (PR #752). A `method` column that "actually got a finite set of values" is an enum (PR #19); a named enum schema rather than inline literals (PR #14); a multi-value `Schema.Literal` rather than a union of singles (PR #70).
- **Make the type system carry the fact.** A `DocumentReference/${string}` template literal, a `satisfies Schema.Schema<Row, any, never>` on every wire schema that decodes to a row ("otherwise I don't trust them"), a generic on the key union rather than `TSettings, TReview` (PRs #19, #640, #676). Prove a property structurally rather than asserting it (PRs #27, #91).

## 5. Naming

Naming is the single largest category of review comments. The core rules (names carry their context, two of a kind are named by origin, types are nouns for what they hold, functions say what they do to their input, a bool is named for its policy) are in [Review Standards §8](../Agents/Review%20Standards%20Reference.md#8-naming-match-the-domain-vocabulary-be-precise-dont-overload) and [AGENTS.md](../../AGENTS.md#agents-should-write-code-that-reads-the-way-the-maintainer-reviews-it). The principles that go beyond them:

- **Name for purpose, not metaphor.** "Lease" became "keep-alive" because the reviewer could not tell what a lease was for: "Lease gained is an entirely unclear term." (PR #1005) `Core`, `State`, `board`, `signal`, `drive`, `caller`, `member`, `unit`, `slot`, `Init`, `Filing`, `ArchiveLinks` all drew "what is this, really?" (PRs #28, #397, #686, #712, #1005, #1027). "Set result sounds like empty programming words." Prefer the domain's own vocabulary: `ExerciseRequest` (a ServiceRequest whose service is an exercise), `ExerciseSetObservation`, `WorkoutDefinition`, `ImportedDocumentReference`, `StudyFileSet`, `RelatedSubjects` (PRs #22, #676, #712, #752), and RFC terms exactly (§2.5).
- **Split the fact from the decision.** "In use" became `open` (the fact) and `open_or_in_grace` (the decision) (PR #1005). "What does first party mean? I'll probably learn later?" (PR #690) is the sound of a name that leaks a decision.
- **Tense matches timing.** A flag telling the caller to act is `unit_restarts_needed`, not `running_units_restarted`; `entered_grace_period_at`; `in_use_after_event` for a temporal event (PR #1005). A name must say which side of a restart it is on. A type must not read like the thing that runs: `CertificateRun` → `ObservedCertificate` (PR #1029).
- **One meaning per word, and no collisions with neighbours.** `enabled` clashes with a run policy's always/off; `lock` "makes me think mutexes"; `kind` is the project's discriminator word; `denied` vs `declined` must be harmonised (PRs #19, #396, #667, #1005, #1141). Ambiguous imports get a qualifying prefix: `TauriBackgroundServiceStopReason` (PR #1005).
- **Split catch-all variants by cause.** `StoppedByRunner` → `Replaced` / `Removed` / `PolicyInactive` / `StoppedForRestart` (PR #1005). A word true of several siblings is wrong for one of them: `Validity::Valid` → `NoRenewalNeeded`, because `RenewalDue` certificates are valid too (PR #1029).
- **Be literal about the kind of string.** A `string` field says whether it is an id, a reference or a name (PR #752). `hostname` has no port; `host` may; `origin` has a scheme; a function that reads an origin header returns an origin, not a host (PRs #240, #241). A URL value is a `URL`, "lets go even further with the urlifying" (PR #258).
- **Fixed suffixes and prefixes.** Rust channel ends are `_tx`/`_rx` (`visitor_stream_tx`, `shutdown_request_rx`) (PRs #149, #924, #1001, #1011). React handlers are `handleX`, not `onX` (PR #48). DOM ids are `codeInputDomId` (PR #191). Defaults say `default` (PR #48). Test constants say their role: `HANG_TIMEOUT`, `QUIET_PERIOD`. Routes name their access tier: `openRoutes`, `authenticatedRoutes`, `settingsRoutes`, not "flow" (PR #49). Package names: npm `@wildflowerhealthio/<folder>`; crates `wildflowerhealthio-<folder minus -rust>`; Rust crates `-tauri`, TS `-tauri-js`/`-tauri-react`; product names are "Wildflower …" followed by the app name (PRs #1042, #1053, #1281).
- **`try` is fallible, `maybe` is optional, `If` names the `None`, and a conversion says its direction.** An Option-returning function says `try` when the operation can fail for reasons a caller might want (`Practitioner.tryReferenceFromName`: blank name), and a `try` whose reasons matter is an `Either`. `maybe` is only for an attribute that is legitimately absent and nobody would ask why (`maybeDisplayName`: no name renders). When the `None` is one nameable fact and no conversion is happening, the name is `<thing>If<condition>` and states that fact: `LinkTarget.resourceIfLinked` (`None`: the target is `Unlinked`), `LinkPlan.redirectionIfLinked`, `LinkPlan.resolvedResourceIfReferent`. A conversion between named types is `tryFrom<Source>` when it builds the namespace's own type (`LinkableLogicalReference.tryFromReference`) and `tryInto<Target>` when it leaves it (`LinkableResource.tryIntoLogicalReference`); `maybeXOf` hides that a conversion is happening (PRs #1424, #1435).
- **Name which side of a pipeline a thing is on.** Where values exist in several states, fix one adjective per state and use nothing else: the importer's identity map says **decoded** (as the file arrived), **resolved** (every link followed, as it will be written) and **stored** (already on the device); "own", "held", "local" and "source" were the words that made the same code unreadable (PR #1424).
- **A name places the value beside its neighbours.** The fold's running value is `accumulatedIntoExisting` because the existing resource sits on the same line; "ahead" read two ways and "accumulated" alone did not say into what (PR #1585). A narrowed union's name starts with the union's noun (`PhaseHoldingReview`). A function name reads without its caller and fits the module's scheme: `.again` became `apply<Event>` (PR #1583). Name for what the code does with a thing, not the widget that shows it or today's members (`Queriable`, not `Pickable` or `Person`), and spell it out inside a namespace (`queriableResourceTypeOf`). Say which Effect: `propsAreEffectTsEqual` (PR #1586). When a type is renamed, rename the variables that hold it.
- **A resource is a value, and a record is an identity.** **Resource** is a FHIR value in hand. Every identifier, parameter, type and sentence that holds one says `resource`, so a list of them is `resources`, never `records`. **Record** is the identity several resources can be copies of. It appears in code only where identity is the point (`LinkableResource.sameRecord`) and in the established terms `linkedRecords`, `FileSetRecord` and `WrittenRecord`. Prose follows the same split: "the stored resource", but "copies of the same record" (PR #1546).
- **Expand abbreviations.** `RT` → `ResourceType` (PR #14); JWT claim fields keep long readable names and serialise to the short form (PR #149). Wordy is fine; vague is not.
- **Name the messy expression.** A dense `if let` chain, an arcane boolean, an opaque computation: "This is really messy, let's name a function for this" (PR #253); "lift out and name the thing you're matching on" (PR #1253); "Generally try to explain your goals and methods with variable names, as is, the math is a little arcane" (PR #1173). Applying De Morgan and naming the result turned a suspected bug into obviously correct code (PR #1005).

When a review asks "what is this for", answer with a rename table (old → new → why) rather than a prose defence; the #1005 rename proposal was approved wholesale on that basis.

## 6. Control flow and Effect style

### TypeScript

- **Pipelines of named steps.** A handler body reads as a series of comprehensible function calls; "every one of these possibly erroring test steps should be their own function with a good name" (PR #19). Early returns become named effect functions. Mixing `Effect.gen` inside a `pipe` "feels awkward": pick one (PRs #19, #82). Too much nesting means "make use of pipe()" (PR #125).
- **`Match` for mutually exclusive cases.** Double ternaries, switch chains, status branching and final returns use `Match.value`/`Match.type` (PRs #19, #41, #318, #607, #631, #654, #676, #1016, #1270). An exhaustive match "fails if a new kind is added" (PR #1175). Many ternaries on one flag means "split into larger cases" (PR #1296).
- **Effect's data modules over hand-rolled loops.** `Array.groupBy`, `Array.partitionMap`, `Array.filterMap`, `Array.dedupe`, `Array.findFirst`, `Order`, `Option.getOrder` with no sentinels (PRs #515, #641, #712). "This file is rich with things that might be clearer if you used Effect's Array module." Prefer a `Stream<Either>` to a tower of pipes (PR #396).
- **Each line reads without hovering for types.** A result with parts is unpacked at the call under role names, `const { destination: planningDestination, sideEffects: planningSideEffects } = …`, not held as `started` or `result`; no `event.event` reads; where a value is `never`, or a type is why the line is correct, annotate it at the site (PR #1583). When one case is marked, sweep the PR for the family.
- **Pipes over nested `Option.match`.** Where one branch gives back what was there, `pipe(option, Option.map(f), Option.getOrElse(() => same))`; two short `Option.map` steps over one map holding a nested call (PR #1585). A chain of try-this-else-that probes becomes one `Match.tagsExhaustive` on the tagged value.
- **A map owns its key conversion.** A string-keyed map whose callers each convert keys and default missing reads becomes a type made with the key's `textOf` that returns an empty list for a missing key (`TextKeyedMap`, PR #1585).
- **Options in JSX**: `opt.pipe(Option.map((v) => <p key="…">{v}</p>), Option.getOrNull)`; never `Option.isSome` ternaries or `Option.match` with inline components (PR #888). "This is hard to read, rewrite it with optionals." Inside an existing pipe use `Option.filter`/`Option.map` rather than re-wrapping (PR #1033).
- **Errors are values that surface.** Promise error handling becomes "one big effect" (PR #631). A fetch that returns empty on failure becomes an Effect whose failure the UI shows (PR #682). Fault-tolerant fan-out logs each failure with `Effect.logError` rather than letting one block the rest (PR #74). Logs have levels: `Effect.logDebug`/`logWarning`/`logError`, with `console.*` only through a leveled bridge (PRs #68, #125). A log on a known-unlikely branch beats silence (PR #48).
- **Layers compose; providers don't pre-provide.** Merge layers before providing; don't bake a runtime into a client object: a layer that provides the client is what gets shared (PRs #26, #42, #48). A `Layer` is for a long-lived service; a one-off seed is "a function returning an effect that I can call after the store is available" (PR #19). Hooks take a layer, not a runtime, when the pattern repeats (PR #29).
- **Navigation is a thrown redirect**, not a rendered component (PRs #304, #1277). `replace: true` only where the page should vanish from history, such as an index route redirecting to its default child (PR #49).

### Rust

- **Iterators over premature collection.** "Just return an Iter? avoid premature collection of sequences that will be consumed later." (PR #149) `any` over `collect` + `contains`.
- **Struct-update syntax**, not `let mut x = Default::default(); x.a = …` (PR #146). Destructure at the top of a function so moves are explicit (PR #146).
- **Visibility is the minimum.** `pub(crate)` unless something outside needs it; "How are these used, do they need to be pub? Examine this across the board." (PRs #149, #181) `#[must_use]` on functions whose result matters (PR #177).
- **Modules export under their own name.** `pub mod sql_builder`, read as `response_templates::internal_error`, rather than flat re-exports: "It's much clearer to read `response_templates::internal_error` and know its about generating a template." (PRs #149, #181)
- **Borrow where you can.** "Could the state be passed by ref?" "Do I need to clone the handle?" "Does the extensions in arc require the arc?" (PR #149) Ask these before adding `Arc` or `clone`.
- **`RETURNING` over read-back**; one query over read-modify-write (PRs #177, #355).
- **Async discipline.** Blocking work in `spawn_blocking`; stream large bodies; read just the head when that is all that is needed (PRs #228, #921). Bounded timers and disposal on anything that waits (PR #429).

## 7. React, UI and product

### Structure

- **CSS modules with BEM, built on tundraish.** Per-component modules; block is the component file in kebab-case, `block__element`, `block--modifier`, read as `styles['tab-bar__tab']`; the existing CSS variables and shared classes; "Do as much styling as you can with tundra and react-tundraish" (PRs #22, #30, #160, #199, #454, #686). Shared elements (fields, loaders, error pages, avatars) belong in `react-tundraish`, not a slice (PRs #41, #48, #304, #746). A page padding variable, not per-page padding (PR #199). Breakpoints switch together (PR #1252). Dark and light mode use the app palette everywhere (PR #238).
- **Components speak the domain.** A consent form "needs to become a folder of several things with components that speak the domain" (PR #304). Lift repeated JSX into a component (PR #22); lift page wrapping into the route component when every page uses it (PR #112). Page logic lives in a page hook declared beside the page, "so that it and the UI can be examined independently" (PR #1270); pure logic goes further down, into core.
- **The router owns navigational state.** Tabs are child routes, not a query param (PR #1252); links are `<Link>`s and switching is handled by the router (PR #1118); file-based routing where the app has it (PRs #1140, #1270); a value tied to the route is read from the router or passed as a prop, not stuffed in a React context (PR #1270). Every page that needs a patient has the patient in its URL (PR #1277).
- **Minimise wrappers and refs.** "Is every single div/span needed?" (PR #8) A hook that renders nothing must not render an empty div (PR #888). A body component is a fragment so the container's styles apply (PR #126). State over refs, unless something genuinely must be a ref (PR #128); updater-function `setState` when the next state depends on the previous (PR #783).
- **Root props pass through.** A shared component's props extend its outermost element's props, `Omit`ting the ones it sets itself, and it spreads the rest onto that element before its own attributes; a caller's `className` joins its own through `cn`. A caller puts an `id`, `aria-*`, `data-*` or `ref` on the component rather than wrapping it (PR #1390).

### Behaviour

- **Mutations are honest.** Optimistic updates roll back on error, errors render in a banner, sibling writers are disabled while a request is in flight (PR #258). Don't clobber a user's dirty field on an unrelated revision bump: "If the state on server hasn't changed for a field, don't replace it, is a general rule." (PR #191)
- **Errors and notes go above the buttons, full width.** "I never want to see a message below the buttons." (PR #1095) "Please use the full width above that button to display any error or info." (PRs #1162, #1270) Each fact has one wording in one place; an action's reason never restates a status shown nearby.
- **Do both, not a mode.** Show a button for folders _and_ a button for files; always render the multipicker; "Rather than a mode, I think we should always have a great multipicker." (PR #712) Infinite scroll, not "Show more", matching the other apps (PR #712).
- **First paint is real.** Prefetch so the page has data on first render, "hiding the web app nature of these pages" (PR #121); redirect in a way that avoids a flash rather than rendering a transient page (PR #304). Banners and content sit inside the safe-area padding (PR #888).
- **Status is served, not polled.** Manual refresh until a live stream exists; health comes from the server's `/health`, not a separate status slice (PRs #980, #1000, #1004).

### Copy and product sense

- **Think like the product owner.** "Maybe just 'Delete from my device' with a 'this doesn't necessarily remove information this app has stored', idk, think about it as a product owner." (PR #318) Settings get a reassuring explainer under them ("Some apps need to access your health data over the internet to work."). Describe a FHIR server, not a device, in user-facing language about data sources (PR #506).
- **Labels are literal and consistent.** "Apps" on the home button and "app launcher" in settings (PR #1270); "Wildflower Medications", "OHIF Imaging Viewer" (PR #1281); Title Case for titles, `Authorize a Device` (PR #125); names with ids, not ids alone, because "Client IDs are random and opaque" (PR #1140).
- **Say how long data lasts, not where it lives.** "Keep until this tab closes or refreshes", not "Keep this chat in memory" (PR #1533).
- **Borrow familiar interaction design.** iOS home-screen rearrange for reordering (PR #318); a tabs-style picker when switching forms (PR #318); a closed eye for anonymise and an open eye for dismiss (PR #632).

## 8. Comments and documentation

- **A comment is TSDoc that is useful on hover, or an explanation of why.** "Try to pare them down to either informative tsdoc that's useful on hover or explanation of the why of the code. Remove anything that can be found by reading the module." (PR #23) "This whole file has outlandishly too many comments. Delete everything that isn't genuinely surprising from reading the code." (PR #104) Paragraphs of architecture in a file become an `Explanation.md` plus quick-reference comments (PR #208). "The variable names in this file are unclear, try to move the understanding from the comments into the variable names." (PR #128) A comment that explains a swallow or a default is a signal to fix the code instead.
- **Docs speak in the present tense about the current state.** No comparisons to the past, no "removed X and why" tables, no changelog narration in a doc comment (PRs #160, #258, #818). Delete docs about code that no longer exists (PRs #122, #208, #316, #356). "Ignore the PR description, verify that the code and comments are correct." (PR #429) Reconcile every touched doc comment against the diff before pushing. See [Review Standards §9](../Agents/Review%20Standards%20Reference.md#9-docs-speak-in-the-present-tense-about-the-current-state).
- **Entities, oddities and jargon each get their one line.** "This and methods like it need a doc comment explaining the entity's role in an auth flow." (PR #19) Structs with cryptic fields get brief doc comments (PR #149). The deliberate oddity is explained where it sits: why the transmitted field is snake_case, why `-0` is excluded, why a sniffer cannot use the shared schema (PRs #10, #15, #131); caveats the maintainer chooses to accept are documented, not fixed (PRs #410, #476). Domain terms go in a definitions doc: a `Jargon Explanation.md` for Challenge, Grant, issuer, audience (PR #19); a `Capability Statement.md` listing known gaps in FHIR conformance (PR #15); a `Packages Explanation.md` note when a crate's naming diverges (PR #146).
- **Define a term once, then use it bare.** The definition sits on the field or type that holds the value; prose elsewhere uses the word without re-explaining it (PR #1585).
- **Lint clean.** `vp run lint:docs` and `vp run lint:comments` are clean before pushing; escape braces in comments (PRs #43, #113, #122).

## 9. Tests

The testing docs say how; this is what the reviewer expects to see.

- **Property-based first.** Round trips, codecs, parsers, sniffers and concurrent capture are property tests over `Arbitrary.make(Schema)` or proptest (PRs #15, #27, #70, #149, #381). "Make this actually property based." An arbitrary that efficiently guarantees compliant values beats filtering (PR #28). Explicit filtered cases show the limits of a lossy conversion (PR #381).
- **Whole-value assertions.** Compare the entire decoded object, claims set or JSON body in one `assert_eq!`/`toEqual`, passing dynamic fields through from the actual, so a diff names every wrong field and nothing goes unpinned (PR #149). Expectation helpers match `{ _tag: 'Right' }` so the whole object is logged on failure (PR #28).
- **Tests must be able to fail.** No self-referential drift guards, no stubbing the subject, no negative assertions that pass when the code grows an extra hop: "anchor the absence to a presence" (PR #149). See [Review Standards §4](../Agents/Review%20Standards%20Reference.md#4-tests-must-be-able-to-fail).
- **Deterministic over sleeps.** Named timeouts and quiet periods; allow for uncertainty in timing-dependent values (PR #149); use the kitchen-sink logging layer to assert on logs rather than silencing them (PRs #28, #78).
- **Real stores on an in-memory database.** Rust DB tests run against `open_in_memory_pool`; a DI requirement that only needs an answer gets an always-allowed fake, since a whole fake database "feels overdone" (PRs #149, #333). Test doubles live behind `#[cfg(test)]`; shared test helpers in a `test_support` module or a `/test` export (PRs #78, #241).
- **Cover the security branches and the happy path end to end.** Wrong verifier, expired code, double redemption, pending/slow_down/single-use (PR #149).
- **Don't over-test UI.** "Add some tests for all these. Don't worry about exhaustively covering ui behaviour though." (PR #11) Manual testing is acceptable when the behaviour lives in a native handler, but automated is "most preferred" (PRs #239, #429), and a manual test plan is written down.
- **Tests import from the index under test** and live beside the code (PRs #28, #266).

## 10. Working with the maintainer

- **Discuss the plan first; mirror existing structure.** Pre-read neighbouring packages, propose the shape, then build. "Verify that plan with me." (PR #676) When a concept needs a noun, propose it before coding around it (PR #1001). Ask when guessing: three investigative actions without converging, two plausible interpretations, a workaround for something that looks accidental all mean stop and ask.
- **Answer every comment, and apply it across the whole PR.** "Reply here with your plans. Don't dismiss this comment." (PR #19) Questions in review are genuine ("Help me understand", "genuine question, I may be off here"); answer them with evidence from the code, and say when the reviewer is right that something is unneeded (PR #713). "Apply this principle across this project." "Audit the whole PR for date code that should use effect." A fix to one instance of a pattern is expected everywhere the pattern occurs (PRs #19, #29, #607). Review comments carry an analysis and then emoji-tagged action options (🎉 / 🚀 / 😕 / 😄, one action each); the `/answer` command reads them (PR #33).
- **Small PRs, pushed sooner.** One concern each: a fundamentals change and a source-specific change are two PRs (PR #797); risky refactors land "in an independent rollback friendly commit" (PR #112); suggestions are "isolated into individually readable commits" (PR #191). Run the tests that cover the change, `vp check` the touched paths, push, and let CI catch the rest.
- **Deferred work becomes a ticket, not a comment.** "Create a GitHub issue about this, I agree, but not right now." (PR #15) Caveats worth retaining go to a named doc (§8), not a TODO.
- **Rebase onto main and resolve conflicts carefully**; don't revert others' recent changes in the process (PRs #65, #201, #733).
- **Draft vs ready, assignment, and the review loop** are in [AGENTS.md](../../AGENTS.md#pull-requests-drafts-and-assignment).

## See Also

- [Review Standards Reference](../Agents/Review%20Standards%20Reference.md) — the pre-push defect checklist with PR evidence
- [Effect Patterns Reference](../Effect/Patterns%20Reference.md) — the Effect idioms this guide assumes
- [Testing Reference](../Testing/Testing%20Reference.md) — how to write the tests §9 asks for
- [Doc Comments Reference](../Documentation/Doc%20Comments%20Reference.md) — TSDoc conventions behind §8
- [Page Headers Reference](../UI/Page%20Headers%20Reference.md) — the launcher's page header rule
- [slices/AGENTS.md](../../slices/AGENTS.md) — slice layering and placement
- [AGENTS.md](../../AGENTS.md) — the guardrails reviewers cite by name
