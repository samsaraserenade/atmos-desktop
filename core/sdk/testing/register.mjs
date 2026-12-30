/**
 * Makes `import atmos from 'atmos-sdk'` work in Node tests: the import
 * resolves to sdk.mjs beside this file, which hands out whatever fake
 * installFakeAtmos() installed last.
 *
 *   node --import ./.atmos-sdk/testing/register.mjs --test tests/
 *
 * MIT licence, like the SDK.
 */
import * as nodeModule from 'node:module';

const sdk = new URL('./sdk.mjs', import.meta.url).href;
// Node 22.15 and later; register() before that (deprecated since, with a warning on every run).
if (nodeModule.registerHooks) {
  nodeModule.registerHooks({
    resolve: (specifier, context, nextResolve) => (specifier === 'atmos-sdk' ? { url: sdk, shortCircuit: true } : nextResolve(specifier, context)),
  });
} else nodeModule.register(new URL('./resolve.mjs', import.meta.url));
