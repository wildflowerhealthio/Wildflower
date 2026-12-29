# Security

## Reporting a vulnerability

Report it privately through GitHub:
[Report a vulnerability](https://github.com/wildflowerhealthio/Wildflower/security/advisories/new).
The report is visible only to the repository's maintainers. Please do not open
a public issue or pull request for something that can be exploited.

A report is easiest to act on when it says:

- which part it is in: the host app, the Wildflower server, the relay, or one
  of the apps hosted at `*.wildflowerhealth.io`;
- the commit or the host app's version;
- who the attacker is and what they must already have, in the terms of the
  [Threat Model](./docs/Security/Threat%20Model%20Explanation.md)'s parties;
- the steps, or better a failing test, that show it.

## What counts

The [Threat Model](./docs/Security/Threat%20Model%20Explanation.md) says what
Wildflower protects, from whom, and what it leaves undefended. Anything that
breaks one of its defences is a vulnerability. Something it lists as undefended
or as a known gap is worth reporting when it is worse than the doc says, and a
party, asset or entry point the doc does not mention at all is worth reporting
too.

## Where fixes land

Fixes are made on `main`. The hosted apps and the relay deploy from it; the
host app carries a fix from its next release, and earlier builds are not
patched.
