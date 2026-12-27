# Security Policy

## Reporting a vulnerability

Please do **not** open a public issue for a suspected security vulnerability.

Report it privately to the maintainers (GitHub Security Advisory for this repository, or contact RDSS Lab). Include:

- affected component/version
- reproduction steps or proof of concept
- impact assessment
- any suggested fix

We will acknowledge the report and work on a fix before public disclosure when possible.

## Scope notes

- OBD2Workshop is self-hosted; operators are responsible for network exposure, TLS, secrets, and backups.
- Keep `GARAGE_JWT_KEY`, `GARAGE_JOB_TOKEN`, DB credentials, and admin passwords secret.
- The personal PWA is local-first and does not send data to a server unless the user configures a link.
