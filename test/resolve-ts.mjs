// The sources import each other with a ".js" ending, which is what the bundler
// and the type checker expect. The tests run the ".ts" files directly, so those
// imports are pointed at the file that actually exists.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.{1,2}\//.test(specifier) && specifier.endsWith('.js')) {
      try {
        return nextResolve(`${specifier.slice(0, -3)}.ts`, context);
      } catch {
        // Not one of the TypeScript sources after all.
      }
    }
    return nextResolve(specifier, context);
  },
});
