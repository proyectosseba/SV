# SV local QA MCP

This MCP server is for local, synthetic QA only. It uses a fixed app port
(`127.0.0.1:3011`), Firebase Auth and Firestore emulators, and a fixed set of
Node test files. It does not accept arbitrary URLs or shell commands.

## Install

From the repository root in PowerShell:

```powershell
npm.cmd --prefix services\qa-mcp install
node services\qa-mcp\node_modules\playwright\cli.js install chromium
npm.cmd install --global @google/gemini-cli
```

## Start the isolated test environment

Firebase Emulator requires a Java runtime available on `PATH`.
After installing Java, open a new terminal or restart VS Code so it sees the
updated machine `PATH`.

In one terminal, from the repository root:

```powershell
npx.cmd --yes firebase-tools@13.35.1 emulators:start --project demo-sv-local --config legacy\firebase.local.json
```

Then start Gemini CLI from the repository root. The project configuration in
`.gemini\settings.json` launches the MCP bridge. Sign in when Gemini CLI prompts
you, then ask it to check the test environment, start the isolated backend,
seed the synthetic workspace, inspect either portal, or run the predefined
checks. The seed tool returns a temporary client login for the emulator only.

Suggested prompts:

- "Comprueba el entorno y ejecuta `start_local_test_backend`."
- "Ejecuta `seed_synthetic_workspace` y luego inspecciona el portal cliente."
- "Inspecciona el portal contador y ejecuta todas las pruebas contables."

The bridge starts the legacy backend on port `3011` only after checking that
both emulators are listening and the port is free. It forces the backend to use
Firestore Emulator and disables Gemini API and webhook calls. The normal portal
on port `3000` is never a target.

## Current coverage

The bridge seeds a synthetic QA company with a sale, two purchases, three
employees and simulated payroll, a draft F29, pending bank movements, and one
sample PDF. Client and accountant views authenticate only against the Auth
Emulator. This is demo data, not official payroll or tax advice. No declaration
is submitted and no bank payment is initiated.

## Client self-registration

The login page exposes client registration only when the backend starts with
`CLIENT_SELF_REGISTRATION_ENABLED=true`. New accounts are marked
`pendiente_revision`, appear in the accountant directory, and can complete the
client onboarding flow. The flag is off by default; only enable it for a
controlled test environment. Set `DISABLE_EXTERNAL_WEBHOOKS=true` to prevent
the legacy backend from calling the configured Google Sheets webhook.
