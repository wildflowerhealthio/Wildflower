# Standalone Server How-To

Run the whole Wildflower server on this machine and open it in a desktop browser, for manual and Playwright testing, with no phone and no relay. The runner is the crate's `serve_on_loopback` example ([`examples/serve_on_loopback.rs`](../examples/serve_on_loopback.rs)). It sets the server up as [`tests/serve.rs`](../tests/serve.rs) does and hands each connection to `127.0.0.1:<port>` to the server's [tunnel listener](../AGENTS.md#package-roles) the way the relay does, so a browser is served exactly as a remote visitor is.

It is not for real data. It listens on loopback only, serves a self-signed certificate for a made-up domain, and builds only with the crate's `test-support` feature, so no release build of the host app holds it.

## Run it

The server embeds the authorization pages, so build them once, then run the example from the repository root with a data folder:

```bash
vp run -F @wildflowerhealthio/authorization-server-web build
cargo run -p wildflowerhealthio-wildflower-server --features test-support \
  --example serve_on_loopback -- /tmp/wildflower-server
```

The folder is created if missing and holds the server's databases and certificate, so data persists from run to run. Give it a folder of its own, never a host app server's: it migrates the databases to this checkout and ends that server's browser sessions. Options:

| Option                      | Default                                                                           |
| --------------------------- | --------------------------------------------------------------------------------- |
| `--port <port>`             | `8443`                                                                            |
| `--domain <domain>`         | `server.wildflower.test`                                                          |
| `--launcher-url <url>`      | the release launcher, from `apps/host/host-app/tauri-shared-config.json`          |
| `--authorization-url <url>` | the release Authorization app, from `apps/host/host-app/tauri-shared-config.json` |

Once the server is set up (the FHIR search index takes a while), it prints the server's origin, the Chromium flags that reach it, the path of its certificate (`certificate.pem` in the data folder) and an Owner sign-in link. Ctrl-C shuts the server down.

## Open it in Chromium

Start Chromium with the two flags it printed: the first sends the domain to the loopback port, the second trusts this certificate alone. Give it a `--user-data-dir` of its own; whether desktop Chromium honours the second flag in an existing profile is unverified.

```bash
chromium --user-data-dir=/tmp/wildflower-chromium \
  --host-resolver-rules="MAP server.wildflower.test:443 127.0.0.1:8443" \
  --ignore-certificate-errors-spki-list=<hash it printed>
```

To sign the browser in as the Owner, open the sign-in link within 60 seconds. A code signs in one browser once; press Enter in the runner's terminal to print a new link. The link signs the browser in, sets its `__Host-browser_session` cookie and sends it on to the Authorization app pointed at the server, as the host app's Authorization button does. Each start of the runner ends the sessions of the run before, so sign in again after a restart.

## Open it in Playwright

```js
import { chromium } from 'playwright'

const browser = await chromium.launch({
  args: [
    '--host-resolver-rules=MAP server.wildflower.test:443 127.0.0.1:8443',
    '--ignore-certificate-errors-spki-list=<hash it printed>',
  ],
})
const page = await browser.newPage()
await page.goto('https://server.wildflower.test/.well-known/smart-configuration')
await page.goto(signInLink) // the link the runner printed
```

## Limits

- The FHIR web UI's own sign-in (`/ui/login`) can't finish: its callback redeems the code at the server's public origin through the relay, which doesn't exist here.
- The server's `/health` reports its connectivity as `warn`: its tunnel keeps dialling a relay that isn't there.
- Every visitor is `127.0.0.1` in the request log and to the limit on starting authorization requests, so browsers not signed in as the Owner share one allowance.
