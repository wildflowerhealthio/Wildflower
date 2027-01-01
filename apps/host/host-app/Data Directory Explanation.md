# Data Directory Explanation

The host keeps everything it owns under one directory, the data root:

```text
<data root>/
  host.lock               desktop only: locked by the one host process running this root
  servers.json            the install's servers
  recorder-bookmarks.json the Recorder's bookmarks
  saved_data/             desktop only: files a page in the sniffer webview downloads
  fhir-search-params/     Android only: the materialized FHIR SearchParameter bundle
  acme-account/           the install's ACME account keys, one per CA
  servers/<domain>/       one folder per server, named by its domain
    wildflower.sqlite
    health-data.sqlite
    fhir-exports/         the FHIR API's bulk-export and `$sql-export` files
    certificates/         the server's certificates, their keys and history
```

What belongs to the install sits in the data root, including the ACME account
every server orders its certificates with. What belongs to one server sits in
that server's folder, `<data root>/servers/<domain>/` (`ServerRecord::server_dir`
in `servers-rust`), so servers never share a database, and removing a server
deletes its certificates but not the account. `acme-account/` and each
`certificates/` are readable by the host's user only (mode 0700) on macOS,
Linux, iOS and Android, since they hold private keys. On Windows they keep
the permissions they inherit from the data root. The data root itself is made
for the host's user only (mode 0700) at every start on macOS, Linux and
Android; on iOS it is `Documents`, whose mode is the platform's.

On the desktop one host process at a time runs a data root, the one holding
the lock on `host.lock`
([One host process on the desktop](#one-host-process-on-the-desktop)).

`setup()` in [`src-tauri/src/lib.rs`](./src-tauri/src/lib.rs) resolves the data
root and hands it to the slices that keep install-wide files, among them
`servers-tauri`, which reads `servers.json` and pushes every server to the
unit runner with its run policy (see the servers package group's
[Server Runs Explanation](../servers/docs/Server%20Runs%20Explanation.md)),
and `recorder-tauri`, which keeps the Recorder's bookmarks in
`recorder-bookmarks.json`.
Each run of a server gets its folder as `ServerRuntimeConfig.server_dir`, and
the server creates the folder, applies scheduled database deletions in it, and
opens both databases there; the data-management screen (`/databases`) exports
and deletes that server's databases only. The base's `server_remove` takes
the server off `TauriUnitRunner`, waiting for its run to end, then deletes its
whole folder and then its record. A `servers.json` that can't be read is
logged, and no server runs; the base's `servers_list` answers with the error,
which the base shows. Every slice that needs a path joins onto the data root or
the server's folder rather than resolving its own.

Deleting `health-data.sqlite` deletes `fhir-exports/` with it, since every
export there was made from it. A database download is written beside the
database as `<stem>.export-<random>.tmp`, and loses that name as soon as it is
written, so its space is freed when the download ends, however it ends. The
start that applies the deletions also removes any such file, and its
`-journal`, that an earlier run left there.

Recordings are the exception: the Recorder resolves its own folder, one the
user can browse to, which is outside the data root on the desktop and Android
and inside it on iOS, where the data root is `Documents` itself (see
[Recordings](#recordings)).

## One host process on the desktop

Two processes on one data root would dial the relay for the same tunnels and
rewrite `servers.json` over each other. On Windows, macOS and Linux, `run()` in
[`src-tauri/src/lib.rs`](./src-tauri/src/lib.rs) meets a second start with two
mechanisms, in this order:

1. **The single-instance plugin** (`tauri-plugin-single-instance`, registered
   ahead of the host's other plugins) is what the person sees. A start that finds
   the running copy asks it to bring its `main` window forward (shown, out of
   the taskbar or dock, focused where the system allows it) and exits with
   code 0, in the plugin's setup.
2. **The lock on the data root** is the guarantee. A start the plugin lets
   through creates the data root and takes an exclusive lock on `host.lock`
   ([`src-tauri/src/data_root_claim.rs`](./src-tauri/src/data_root_claim.rs)),
   which it holds for as long as it runs. If another process holds the lock,
   the start prints one line to stderr and exits with code 1. Started from a
   menu, that shows the person nothing.

Both come before any window exists and before anything reads the data root.
Tauri builds the windows only after the lock is taken, so on Linux, where the
webview keeps its profile under the data root, the profile is opened after it
too.

### Where the plugin finds the running copy

The plugin looks for the app's identifier (`io.wildflowerhealth.hostapp`), not
the data root, and each platform has its own means:

| Platform | How a start finds the running copy                                             | Within              |
| -------- | ------------------------------------------------------------------------------ | ------------------- |
| Windows  | a named mutex (`<identifier>-sim`), then a message to the copy's hidden window | one sign-in session |
| Linux    | the name `<identifier>.SingleInstance` on the D-Bus session bus                | one session bus     |
| macOS    | a connection to the copy's socket, `/tmp/io_wildflowerhealth_hostapp_si.sock`  | one account         |

It lets a start through to the lock when:

- **The running copy is on its way out.** It gives up its claim as the app
  exits and holds the lock until the process ends.
- **Linux has no session bus to connect to**, or the start is on a different
  session bus from the running copy's (a remote shell with its own, say).
- **Windows finds the mutex and not the window**, which is a running copy
  still starting, or the start is in another sign-in session of the same
  account.
- **macOS can't connect** for any reason, the running copy couldn't listen on
  the socket, or two starts at the same moment both find no socket. After
  such a pair the one left running may not be found again until it restarts.
  Launch Services already brings a running app forward for an ordinary
  launch; the socket covers a start of the binary itself.

On Linux a `DBUS_SESSION_BUS_ADDRESS` that is set to something the plugin can't
read (empty, `disabled:` or `autolaunch:`) stops the host from starting at all:
the plugin panics.

A development build has the installed build's identifier, and with it the same
data root, so `tauri dev` beside an installed host brings the installed one
forward and exits. Two processes given different data roots (another
`$XDG_DATA_HOME`) hold different locks but are still one app to the plugin, so
the second exits.

A second start that has found the running copy hands it a message. On Windows
and Linux it waits for the copy to take the message, so a copy that has stopped
answering keeps it waiting. On Linux it exits with code 0 even if the message
fails. The running copy uses nothing in the message: the host takes no
command-line arguments. With no `main` window, because it is
still starting or is on its way out, the copy logs a warning and shows nothing.

The window doesn't always come forward on Linux. Under GNOME's window manager
(Mutter) on X11 it comes to the front from behind other windows, but a minimized
one stays minimized and is only marked as wanting attention: tao, Tauri's window
library, drops a focus request while it holds the window to be minimized. On
Wayland GNOME gives focus only for the activation token the launcher hands the
second start, which the plugin doesn't pass on, so the window stays where it is.

### The lock file

`host.lock` stays when the process ends; the OS releases the lock however the
process ends. On a filesystem that can't lock at all, the start goes ahead with
a warning in the log, and only the plugin is left to stop a second one; any
other failure to open or lock the file stops the start.

iOS and Android run one process per app: the plugin is not built there, and no
lock is taken.

## `servers.json`

`servers-rust`'s `JsonServerRegistry` owns the file. It holds the install's
configuration only, never whether a server is up:

```json
{
  "version": 3,
  "servers": [
    {
      "relay": { "kind": "wildflowerOfficial" },
      "tunnelName": "turing",
      "token": "<the tunnel's token>",
      "publicSettings": {
        "remoteAddr": "relay.wildflowerhealth.io:2333",
        "transport": "noise",
        "noisePattern": "Noise_NK_25519_ChaChaPoly_BLAKE2s",
        "publicKey": "<the relay's noise key>",
        "domain": "relay.wildflowerhealth.io"
      },
      "launcherUrl": "https://launcher.wildflowerhealth.io/",
      "authorizationUrl": "https://authorization.wildflowerhealth.io/",
      "certificateAuthority": "letsEncrypt",
      "runPolicy": { "kind": "whileOpen" }
    }
  ]
}
```

`runPolicy` is when the user wants the server run, in the unit runner's own
shape, which the host pushes to `TauriUnitRunner` unchanged:
`{"kind": "off"}`, `{"kind": "whileOpen"}`,
`{"kind": "until", "at": "<RFC 3339>"}` or `{"kind": "always"}`. A new server
gets `whileOpen` when no other server's policy wants it running, and `off`
otherwise. An `until` whose `at` has passed stays in the file and no longer
wants its server running.

`launcherUrl` and `authorizationUrl` are the pages the base opens for the
server, its launcher and its Wildflower Authorization app, both signed in as
the Owner; a new server gets the hosted ones. A version 2 file, which has no
`authorizationUrl`, reads each server's as the hosted Authorization app.

`certificateAuthority` is the ACME CA the server's certificates are ordered
from: `"letsEncryptStaging"` or `"letsEncrypt"`.

## `recorder-bookmarks.json`

`recorder-rust`'s `JsonBookmarks` owns the file: the pages the Recorder page
lists to record from, and when a recording last started from each. It is
written the way `servers.json` is, through a fsynced
`.recorder-bookmarks.json.tmp` renamed over it, and a version this build
doesn't read is neither read nor overwritten:

```json
{
  "version": 1,
  "bookmarks": [
    {
      "name": "LifeLabs reports",
      "url": "https://www.on.mycarecompass.lifelabs.com/reports",
      "lastRecordedAt": "2026-09-25T14:02:11Z"
    },
    {
      "name": "Shoppers prescriptions",
      "url": "https://mypharmacy.shoppersdrugmart.ca/en/prescription-dashboard/",
      "lastRecordedAt": null
    }
  ]
}
```

The URL is a bookmark's key. `lastRecordedAt` is always present, `null` until
a recording starts from exactly that URL, when the host stamps it. A missing
file reads as four first-run bookmarks, the pharmacy and lab portals the
Recorder was first used with, and is written by the first change; a file that
exists is never reseeded, so removing every bookmark leaves `"bookmarks": []`.

Where the data root lands is a per-platform decision, and on iOS it is a
deliberate one.

## Where it lands

| Platform             | Directory                                                                | Visible to the user?              |
| -------------------- | ------------------------------------------------------------------------ | --------------------------------- |
| iOS                  | `<container>/Documents`                                                  | yes — "On My iPhone → Wildflower" |
| macOS (Developer ID) | `~/Library/Application Support/<identifier>`                             | yes, via Finder's Go-to-Folder    |
| macOS (App Store)    | the same path inside `~/Library/Containers/<identifier>/Data/`           | same, one container deeper        |
| Windows / Linux      | Tauri's `app_data_dir()` — `{FOLDERID_RoamingAppData}`, `$XDG_DATA_HOME` | yes                               |
| Android              | `activity.dataDir` — `/data/user/0/<package>`                            | no — app-private internal storage |

Everything but iOS takes Tauri's `app_data_dir()` unchanged. The macOS App Store
row is not a choice we made — the App Sandbox relocates it, which is why the
entitlements are confined to an overlay config rather than the default one (see
the [Apple Release Signing Explanation](../../../docs/Rust/Apple%20Release%20Signing%20Explanation.md)).

## Why iOS uses `Documents`

Tauri's `app_data_dir()` on iOS resolves to
`<container>/Library/Application Support/<identifier>`, which iOS never exposes
to anything outside the app. `<container>/Documents` is the only part of an iOS
container the system will show, so pointing the data directory there is what
makes a **Wildflower** folder appear under "On My iPhone" in the Files app,
alongside the ones Pages, Preview and Firefox get. A user can copy a database
off the device, back it up, or drop a file in, without the app having to grow a
transfer feature for it.

Three things have to be true for that folder to appear, and none works alone:

1. The data has to be in `Documents`. `resolve_data_dir` in `src-tauri/src/lib.rs`
   borrows the app handle and asks its path resolver for `document_dir()` on iOS,
   `app_data_dir()` everywhere else. The arm is chosen with `cfg`, so only the
   platform's own candidate is ever resolved — `document_dir()` fails outright on
   a desktop that has no such user directory, and a platform that never reads it
   must not be able to fail startup on it.
2. The bundle has to opt in, with `UIFileSharingEnabled`.
3. The bundle has to opt in **again**, with `LSSupportsOpeningDocumentsInPlace`.

The third is the one that catches people. `UIFileSharingEnabled` on its own
exposes `Documents` to Finder/iTunes file sharing over a cable and nothing more;
the **on-device** Files app lists a folder under "On My iPhone" only when the
bundle also declares `LSSupportsOpeningDocumentsInPlace`. With either key
missing, `Documents` is still where the data lives — it is simply invisible on
the device, which is indistinguishable from the data directory pointing
somewhere else entirely.

`LSSupportsOpeningDocumentsInPlace` is what makes the folder a real document
container: other apps open and save files inside it in place rather than taking a
copy, and that includes the live SQLite databases. Opening a `.sqlite` in place
from another app while the host holds it open is a corruption risk and is not a
supported workflow — the key admits it, it does not invite it. The visibility is
worth that: the point of the folder is that a user can copy a database off the
device or drop a file in without the app carrying a transfer feature.

Both keys live in [`src-tauri/Info.ios.plist`](./src-tauri/Info.ios.plist) rather
than only in the generated `gen/apple/host-app_iOS/Info.plist`:
`tauri ios build` merges `Info.ios.plist` over the generated plist on every build
(last writer wins), so that copy survives a regenerated Xcode project. The
generated plist carries them too — it is committed, and it is what an
Xcode-opened build of `gen/apple/host-app.xcodeproj` reads directly,
without the merge step.

Three unit tests hold that arrangement together.
`both_ios_plists_declare_files_app_keys` pins both keys, as `true`, in both iOS
plists. `apple_plists_declare_local_network_access` does the same for the network
keys below. `overlay_keys_reach_the_generated_ios_plist` is the general guard:
rather than pinning a list, it reads every key the overlays declare — with the
value each one carries — and requires the generated plist to declare the same
pair, so neither a key added to an overlay later nor a reworded string can drift
out of the copy an Xcode build reads.

Nothing migrates. An install that already holds databases under
`Library/Application Support` keeps them there, untouched and unread, and comes
up with an empty `Documents` — worth knowing when a TestFlight build suddenly
looks like a fresh one.

The folder is named after the target's `PRODUCT_NAME` (`Wildflower`), not the
app's `productName` (`Wildflower Host`).

## Apple plist layering

There are three plists in play, and which one reaches which bundle is not
guessable from the filenames. The Tauri CLI's own config schema
(`node_modules/@tauri-apps/cli/config.schema.json`, under `bundle.macOS.infoPlist`
and `bundle.iOS.infoPlist`) is the authority:

| File                                | Merged into                    |
| ----------------------------------- | ------------------------------ |
| `src-tauri/Info.plist`              | macOS **and** iOS              |
| `src-tauri/Info.ios.plist`          | iOS only                       |
| `gen/apple/host-app_iOS/Info.plist` | nothing — it _is_ the iOS base |

So a key both Apple platforms need goes in `Info.plist`; a key only iPhones care
about goes in `Info.ios.plist`. Either way the generated plist needs its own copy,
because an Xcode-opened build never runs the merge. There is no
`Info.macos.plist` — the CLI does not look for one.

The Files-app pair above is iOS-only. The network pair below is shared.

## Reaching the network at all

Two more keys sit in [`src-tauri/Info.plist`](./src-tauri/Info.plist):

- **`NSLocalNetworkUsageDescription`** — the string the system shows in its
  local-network permission prompt, required on macOS 15+ and iOS 14+ for any
  connection off the loopback interface. The `dev:ios` script serves the UI from a
  LAN address, and the apps launch flow opens apps that may live on the same
  network. Without the key the OS denies the connection outright, and
  never prompts — so the failure looks like a broken dev server rather than a
  missing plist entry.
- **`NSAppTransportSecurity`** — App Transport Security blocks cleartext HTTP by
  default, and the host serves and loads a lot of it. The exemptions are scoped
  rather than blanket: `NSAllowsLocalNetworking` for the LAN dev server,
  `NSAllowsArbitraryLoadsInWebContent` because the native-webview plugin's
  `parse_http_url` admits plain `http` pages, and an
  `NSExceptionDomains` entry for `localhost` (loopback is not covered by
  `NSAllowsLocalNetworking`, and stating it here keeps it even if the merge
  replaces Tauri's own `bundle.macOS.exceptionDomain` default wholesale).

  `NSAllowsArbitraryLoads`, the blanket switch, is deliberately absent, and the
  test asserts its absence in all three plists. It is the key Apple asks for
  written justification about at App Store review, and the scoped keys above
  take precedence over it on the deployment targets here (iOS 14, macOS 10.13),
  so setting it would buy nothing and cost a review conversation.

  ATS reaches only what goes through CFNetwork/`URLSession` — the web views and
  the WebKit content above. It has no say over the Rust side: `reqwest` here is
  built `default-features = false` with `rustls-tls`, so the rathole tunnel
  client and the reachability monitor's `/health` probe open their own sockets and speak their own TLS. Whatever those are allowed to
  reach is a question for that code, not for this plist.

## Recordings

The Recorder saves each recording, a `.har` file, into a folder named
`Wildflower Recordings` that the user can browse to and the Importer's file
picker can reach. `recorder-rust`'s `Platform::recordings_locations` picks it,
and `recorder-tauri`'s `attach_recorder` resolves it once, through Tauri's
path API, when the app starts:

| Platform          | Folder                                                                                                         | How it is reached                                          |
| ----------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Desktop           | `<Documents>/Wildflower Recordings` (`document_dir()`), else `<Downloads>/…`                                   | Finder, Explorer or the file manager; Show file reveals it |
| Android           | `/storage/emulated/0/Documents/Wildflower Recordings` (`home_dir()` + `Documents`)                             | the Files app and the system file picker, under Documents  |
| iOS               | `<container>/Documents/Wildflower Recordings` (`document_dir()`, the data root itself)                         | the Files app, "On My iPhone → Wildflower"                 |
| macOS (App Store) | `~/Downloads/Wildflower Recordings` (`download_dir()`, symlinks resolved), else `<container>/Data/Documents/…` | Finder; Show file reveals it                               |

On the desktop, `attach_recorder` falls back to the user's Downloads folder
(`download_dir()`) when there is no Documents folder (a Linux desktop without
an XDG Documents directory, where `document_dir()` fails) or the app can't
create `Wildflower Recordings` in it.

The Mac App Store build runs in the App Sandbox, where `document_dir()` is the
container's `~/Library/Containers/<identifier>/Data/Documents`, which Finder
never shows. That build saves to the user's Downloads instead, which its
`com.apple.security.files.downloads.read-write` entitlement opens to it.
`download_dir()` there is the container's `Data/Downloads`, a symlink to
`~/Downloads`, so `attach_recorder` resolves it and the Recorder page shows
the real folder. The App Store and Developer ID builds are one binary, so
`Platform::current` tells them apart at run time, by the
`APP_SANDBOX_CONTAINER_ID` macOS sets in a sandboxed process. The container's
Documents is the fallback only for a sandboxed build signed without the
entitlement.

On Android, Tauri's `document_dir()` is the app's own
`Android/data/<package>/files/Documents`, which Android 11+ hides from every
file manager, so the Recorder uses the shared `Documents` folder instead. An
app can create files of any type there without a storage permission from
Android 11 on; on an older Android, where it can't, `attach_recorder` falls
back to the app's own `Documents` folder, which a computer still sees over
USB. A platform where
no folder resolves still runs, and the Recorder page says why it can't save.

The Recorder page shows the folder, read through the `recorder_save_folder`
command, and on the desktop offers Show file after a save, which reveals the
file in the file manager through `tauri-plugin-opener`.

## Android is still private

Android keeps `app_data_dir()`, which is app-private internal storage and shows
up in no file browser. The analogous move would be `document_dir()`
(`getExternalFilesDir(DIRECTORY_DOCUMENTS)` →
`/sdcard/Android/data/<package>/files/Documents`), but Android 11+ blocks the
stock Files app and third-party file managers from `Android/data`, so that path
is browsable only over USB/MTP or `adb` — it would move the databases onto
FUSE-emulated external storage without actually making them visible on the
device. A folder the user can reach on-device needs a custom `DocumentsProvider`,
which is a separate piece of work.

## Related

- [Apple Release Signing Explanation](../../../docs/Rust/Apple%20Release%20Signing%20Explanation.md) — the certificates, entitlements and sandbox behind the macOS/iOS builds
- [Shared Diesel Pool Explanation](../../../docs/Persistence/Shared%20Diesel%20Pool%20Explanation.md) — what opens the databases this directory holds
