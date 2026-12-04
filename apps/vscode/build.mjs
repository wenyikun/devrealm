import esbuild from 'esbuild';
import { build as viteBuild } from 'vite';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('.', import.meta.url));
await Promise.all([
  esbuild.build({
    absWorkingDir: app, entryPoints: ['extension/src/activate.ts'],
    outfile: 'dist/extension.cjs', bundle: true, platform: 'node',
    target: 'node20', format: 'cjs', external: ['vscode'], sourcemap: true,
  }),
  viteBuild({ configFile: app + 'vite.config.ts' }),
]);
