# Threat Model Explanation

What the Wildflower server, the process that composes every server slice
behind one tunnel listener, enforces at its edge. The general model is the
[Threat Model Explanation](../../../../../docs/Security/Threat%20Model%20Explanation.md);
the listener and the origin are the
[Origins Explanation](../../../../../docs/Origins/Explanation.md), assumed
here.

## The edge, from the outside in

1. **The tunnel.** `tunnel-rust` dials the relay as a rathole client over
   Noise NK to the relay's pinned key, authenticated by the tunnel token,
   and hands each visitor's stream over in process. It stops dialing when the
   relay refuses the token or no longer knows the tunnel. It opens a data
   channel to the relay for each one the relay asks for, with no cap of its
   own.
2. **PROXY v2.** The visitor's address, from the relay, becomes the
   connection's `TunnelVisitor`. No header can set it.
3. **TLS.** Terminated here, with the certificate ordered from Let's Encrypt
   over TLS-ALPN-01 and served only to a ClientHello naming the server's
   domain. At most 64 tunnel connections open at once, handshaking or
   served; one past that, a certificate validation included, is closed
   before its handshake. One visitor address (an IPv4 address or an IPv6
   `/64`) holds at most 16 of them, so it takes four addresses to fill the
   64; its next is closed before TLS. An upgraded connection (a WebSocket)
   leaves both counts. 5 s handshake timeout, at most 32 handshakes in flight.
4. **HTTP/1,** never HTTP/2, whatever the connection's ALPN. A
   connection that sends no request head for 30 s, from its handshake or its
   last answer, is closed. A request in flight, its body or its answer, has
   no deadline and keeps its connection's place among the 64. A visitor
   that sends a small request before each 30 s is up keeps its place too:
   the idle bound frees what a client forgot, not what one holds on
   purpose.
5. **The tunnel front.** Every host the request names must be the server's
   domain, as an `https` origin, or the answer is `421`; `Forwarded` and
   `X-Forwarded-*` are dropped. Outside every layer but CORS.
6. **The cookie-to-bearer layer.** `__Host-browser_session` and
   `__Host-hfs_session` become `Authorization: Bearer` only when the
   request's `Origin` is the server's own; a write with a cookie and a
   foreign origin is `403`.
7. **The bearer gate** (`require_valid_bearer_token`) in front of FHIR,
   databases, request log and OHIF; the authorization server gates its own
   routes. Discovery documents, `/health` and `/apps` (the server's own
   app catalog, the same file on every server) are the only unauthenticated
   paths.
8. **Per-slice capabilities**, scope by scope.

Nothing is reached any other way. There is no loopback listener, so a
process on the same machine is a visitor like any other.

## What this crate owns

- **The public origin**, built once from the record's domain and handed to
  every slice; `iss`, `aud`, HFS's `base_url`, launch URLs and redirects all
  read it from config, never from the request.
- **The certificate order and renewal**, the TLS key under
  `certificates/` (0700), renewal at one third of lifetime left, no revocation.
- **The authorization start limit**: 10 then 1 per 30 s per visitor address
  (IPv4, or IPv6 /64), 30 then 1 per 10 s globally, 1024 visitors tracked. A
  request with no `TunnelVisitor` is admitted, which only in-process and test
  callers are.
- **The request log**: route, status, size, duration, client id and the
  visitor's address, no ids or query, 30 days and row caps.
- **The database endpoints**: `GET /databases/{id}` returns a full snapshot;
  `health-data.sqlite` needs `system/*.rs`, `wildflower.sqlite` needs
  `wildflower/*.r`, deletes need the matching `.d`.
- **Reachability**: the server checks itself at its public origin, through
  the relay, so "reachable" means the whole path works.

## Threats

| Threat                                        | Outcome                                                                                                                                            |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Forged `Host`, `Forwarded`, visitor address   | `421`, dropped, or ignored: the front compares against config and the address is a typed extension.                                                |
| Token from another Wildflower server          | Refused: `iss` and `aud` name that server's origin.                                                                                                |
| Cross-site write with the cookie              | `403` on `Origin`; `SameSite=Lax` alone is not enough because relay tunnels are same-site with each other.                                         |
| Connection exhaustion through the tunnel      | 64 open, 16 for one address, the rest closed at once; 32 handshaking, 5 s each; 30 s idle. Four addresses, each keeping its connections busy, still fill it. |
| Relay impersonating the device's TLS          | Needs a certificate for the hostname: see the [Relay Threat Model](../../../../relay/docs/Threat%20Model%20Explanation.md).                        |
| `wildflower.sqlite` downloaded                | The signing key leaves with it: see the [Authorization Server Threat Model](../../authorization-server-rust/docs/Threat%20Model%20Explanation.md). |
| Address-based rate limit behind stock rathole | No PROXY header, so every visitor shares one bucket and a visitor can write its own header: wildflower-relay only.                                 |
| HFS vulnerability                             | Reached only after the bearer gate, with a verified token; HFS re-verifies. HFS's own code is unaudited here.                                      |

## See also

- [Host Threat Model](../../../host-app/Threat%20Model%20Explanation.md):
  the files this server writes and who can read them on the device.
- [Server Runs Explanation](../../../servers/docs/Server%20Runs%20Explanation.md):
  when the process runs at all.
