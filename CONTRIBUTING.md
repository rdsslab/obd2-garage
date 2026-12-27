# Contributing to TorqueGarage

Thanks for helping improve TorqueGarage.

## Good ways to contribute

- ECU profiles and vehicle compatibility reports (with capture logs).
- Adapter compatibility (ELM327 USB/BLE/Bluetooth classic) and OS notes.
- Bug reports with reproduction steps.
- Tests (core, garage-core, e2e).
- Docs and Spanish/English improvements.

## Development

```bash
npm install
npm test
npm run pwa
npm run server -- --sim
docker compose up --build
```

## Pull requests

- Keep changes focused and explain the why.
- Add/update tests when behavior changes.
- Do not commit secrets (`.env`, tokens, credentials).
- For ECU/profile data, avoid personal data (VINs/plates) unless anonymized.

## Reporting issues

Include: OS, Node version, adapter model, vehicle/ECU (if relevant), logs, and steps to reproduce.
