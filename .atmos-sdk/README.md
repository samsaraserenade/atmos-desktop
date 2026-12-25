# Atmos SDK 1.28.0, for development

Copied from Atmos 2.0.24. Atmos gives your frames the SDK itself;
these are only for your editor and your tests, and are never served to a
frame (Atmos serves no folder whose name starts with a dot).

- `atmos-sdk.d.ts`: the SDK's types (`jsconfig.json` points `atmos-sdk` here).
- `extension.schema.json`: the manifest's JSON schema (`"$schema"` in `extension.json`).
- `testing/`: a fake Atmos for Node tests (`fake-atmos.mjs`), and
  `register.mjs`, which makes `import atmos from 'atmos-sdk'` give it.
- `pack.cjs`: packages the extension for a GitHub release (`npm run pack`;
  `-- --key <file>` to sign it, `-- --kind service` for a service). Its comment says how.

Refresh from a newer Atmos: `npm run new:extension -- <this folder> --update-sdk`
in the Atmos repository.
