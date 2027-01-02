# app-catalog-web

Wildflower's App Catalog, published at
`https://app-catalog.wildflowerhealth.io/`: the SMART on FHIR apps worth
trying with a Wildflower server, as a
[HALO 2.0.0-DFT-preBallot App Catalog](https://simplifier.net/guide/halo/Home/HALO-Components/App-Catalog).
`GET /apps` answers the whole catalog, a JSON array of HALO application
objects whose schema is `app-catalog-core-js`'s `AppCatalog.Catalog`. Every
entry is a `smart-app`.

## The catalog file

`public/apps.json` is the catalog, hand-edited, each entry's fields in the
order the spec lists them. Vite copies it into `dist/`, and a plugin in
`vite.config.ts` publishes the same bytes at `apps`: `vp build` emits
`dist/apps`, and `vp dev` answers `GET /apps` with the file (as
`application/json`) rather than the page.

## Where a static catalog falls short of HALO

The catalog is a file on GitHub Pages, not a server, so two of HALO's
expectations go unmet:

- **One language.** HALO expects a catalog in English and French, chosen by
  the client's `Accept-Language` and labelled with a `Content-Language`
  header. A static file cannot negotiate and sends no `Content-Language`, so
  every entry is in one language, `contentLanguage: "en-CA"`.
- **`/apps` is served as `application/octet-stream`.** Pages picks a file's
  content type from its extension, so the extensionless path HALO names goes
  out as octet-stream (with `access-control-allow-origin: *`). `/apps.json`
  carries the same bytes as `application/json`, for a client that checks the
  type.

## Adding an app

1. Mint the app's id once, with `uuidgen`, and never change it.
2. Add the entry to `public/apps.json`. A Wildflower app takes the Wildflower
   Health publisher and contacts the other entries carry, its menu name from
   `branding-core`'s `HEADER_NAV_GROUPS` as `name`, its `APP_DESCRIPTIONS`
   tagline as `descriptionShort` and paragraphs (joined by a space) as
   `description`, its landing page as `helpUrl`, and the site's privacy policy
   and terms, with `type: "smart-app"` and `contentLanguage: "en-CA"`. Its OAuth
   client goes in `preassignedCredentials`, with
   `registrationModes: ["preassigned"]`, and its `scopes` are those its config
   requests: this site registers the app from them. `eligibilityCriteria`
   says who the app is for, naming the resources it reads in parentheses rather
   than FHIR or Wildflower. Another publisher's app takes its fields from what
   its own project publishes.
3. Give it an icon, as `iconUrl`. A Wildflower app has its own, published at
   `https://app-catalog.wildflowerhealth.io/images/icons/<app>.png`: a 256×256
   PNG under 50 KB, on flat cream that fills the square, since the pages that
   show it round the corners. That is enough for the largest it is drawn, 72
   CSS pixels on the launcher's home screen, on a screen of three device pixels
   to one. It is drawn in
   [`slices/branding/icons`](../../../slices/branding/icons/README.md), which
   says how to draw one that belongs with the rest, and copied to
   `public/images/icons/`, never edited here. Another publisher's app keeps the
   icon its publisher hosts; where that icon doesn't load, the publisher's own
   logo, unaltered, is a 512×512 PNG here.
4. Add two or three screenshots, listed in `screenshots` right after
   `iconUrl`, the most telling first. Each is a file at
   `public/images/screenshots/<app>/<what-it-shows>.png`, published at
   `https://app-catalog.wildflowerhealth.io/images/screenshots/<app>/<what-it-shows>.png`.
   - **What they show:** the app doing what its `description` says, not a
     sign-in, a consent card, an empty page or a page still loading, and with
     no caption, frame or artwork added.
   - **Size:** a phone in portrait, 390×844 CSS pixels at a device scale
     factor of 2 (780×1688), the light theme, the viewport rather than the
     whole page, under 300 KB. An app that only makes sense on a wide screen,
     as the imaging viewer does, is 1280×800 at the same factor (2560×1600).
   - **Synthetic data only.** The images are public. Every name, date, result
     and image in them is made up: the
     [Synthetic Data Loader](../../synthetic-data/synthetic-data-web/AGENTS.md)'s
     people, a public sandbox's synthetic patients, or values invented for the
     picture, never a real person's record, even a de-identified one. No real
     account, address, token or server's name is in sight.
5. List a Wildflower app's config in `src/catalog-registrations.test.ts`, then
   run `vp test` here: that test checks the entry's client id and scopes
   against the config, and `src/catalog.test.ts` decodes the file, checks each
   Wildflower app against `branding-core`, and checks that every app's
   screenshots, and every icon served from here, are files here, with no two
   Wildflower apps sharing an icon.

## The page

The site is a React app with TanStack Router's file routes under
`src/routes/`. `src/main.tsx` restores a GitHub Pages 404 redirect before
anything else reads the URL, then starts the router at the directory the
build is served from. Every page has the shared site header and footer
(`branding-react`) around its own title.

`/` is the catalog list: a search field, a chip per tag and per publisher
with how many apps each holds (behind a Filter button on a phone), and the apps
found, each with its icon, name,
one-line description, tags and publisher, linking to `app/<id>`. When nothing
is found it says so and offers to clear the search and filters.

`/app/<id>` is one app's page: its icon, name and publisher, its short
description, its screenshots, what it does, who it is for, what it asks to
access in words (`app-catalog-core-js`'s `requestedAccessOf`, with what its
sign-in needs folded beneath), and its policies and contacts. An id the
catalog doesn't list is looked up among the connected server's own apps; one
listed nowhere says so and links back to the list.

### On a server

Connected to a Wildflower server, the site adds apps to it. A launcher opens it
with a SMART launch (`?iss=` and `launch`), or the reader picks a server with
"connect your server". Either way it signs in there
(`src/server-session/`, over `authorization-core/smart-client`), refusing
before it leaves a server that isn't a Wildflower one, and comes back to the
page it was on. The access token stays in memory and lasts minutes. The tab
remembers which server it is signed in to (`signed-in-server.ts`), so a reload
signs in again, and the URL names none, so a copied link takes nobody to it. A
request the server refuses as no longer signed in offers to sign in again, back
to the same page. A failed sign-in is said on the list and on an app's page,
and neither a reload nor coming Back from the server repeats it. A server that
doesn't answer in 20 seconds is given up on. Disconnect forgets the sign-in.

Signed in (`src/set-up-apps/`):

- The list marks each app that is set up, read from the server's list of its
  clients, and starts with the apps that come with the server, from its own
  `GET /apps`.
- An app's page has **Add**, which registers its client with its launch page and
  icon, or **Remove**, which asks first and signs the app out everywhere
  (`app-catalog-core-js/registration`). The page says what the app asks for, so
  it is Add's confirmation, and the list has no Add. An app that is never added
  in advance says why instead, and the App Catalog doesn't offer to remove
  itself.

### Reading the catalog

The page reads the catalog as any HALO client does: `useCatalog()`
(`src/catalog-query.ts`) fetches `apps` under the directory the page is
served from, so a PR preview reads its own copy, and decodes it with
`AppCatalog.Catalog`. Until it arrives the page says it is loading. If the
read fails with no catalog on screen yet, the page says in plain words that
the catalog could not be read, keeps the failure's own message under Details,
and offers Retry. A failed fetch is tried again three times first; a body that
is not JSON, or not a catalog, is not, since the same file would come back.

### Search rules

Searching and filtering are `app-catalog-core-js`'s `search` and `filter`:

- **Search** splits the typed text into words and finds the apps in which
  every word appears, ignoring case and accents, in the name, either
  description, a tag's label or the publisher's name. No words finds the
  whole catalog, in file order.
- **Tag chips** narrow to the apps carrying every selected tag.
- **Publisher chips** narrow to the apps from any one of the selected
  publishers.

The chips' counts are over the whole catalog, so a chip never disappears
while it is selected. A selected tag no app carries keeps a chip, at 0 apps,
so it can be cleared; a selected publisher no app comes from is ignored.

### Where state lives

The search and filters are the URL's search params, validated with Effect
Schema, so a narrowed list is a link to share: `?q=` the typed words,
`?tag=` the selected tags and `?publisher=` the selected publishers' ids.
The page writes the router's default form, the last two as JSON arrays
(`?tag=%5B%22fitness%22%5D`), and reads a hand-written link leniently:
`?tag=fitness` or `?tag=fitness&tag=vitals` too, `?q=2024` as text, and a
tag or publisher id it does not know dropped. Typing replaces the history
entry; pressing a chip adds one, so Back undoes it. The search field shows
what was typed while the URL catches up.
