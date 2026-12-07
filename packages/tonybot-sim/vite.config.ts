import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vitest/config';

const packageRoot = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = path.resolve(packageRoot, '../..');
const glbFile = path.join(repoRoot, 'simulator/assets/tonybot_rigged.glb');
const dataRoot = path.join(repoRoot, 'data');

/**
 * Serve the single source of truth for the GLB and the official action JSON
 * files directly from the repository. Nothing is copied into the package,
 * and the library build never includes the workbench.
 */
function tonybotAssets(): Plugin {
  const handler = (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): void => {
    const pathname = (req.url ?? '/').split('?')[0];
    let file: string | undefined;
    if (pathname === '/tonybot-assets/tonybot_rigged.glb') {
      file = glbFile;
    } else if (pathname.startsWith('/tonybot-data/')) {
      const relative = decodeURIComponent(pathname.slice('/tonybot-data/'.length));
      const resolved = path.resolve(dataRoot, relative);
      if (resolved === dataRoot || resolved.startsWith(dataRoot + path.sep)) file = resolved;
    }
    if (!file) { next(); return; }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }
    const extension = path.extname(file);
    res.setHeader(
      'Content-Type',
      extension === '.glb'
        ? 'model/gltf-binary'
        : extension === '.json'
          ? 'application/json; charset=utf-8'
          : 'application/octet-stream',
    );
    res.setHeader('Content-Length', fs.statSync(file).size);
    res.setHeader('Cache-Control', 'no-cache');
    fs.createReadStream(file).pipe(res);
  };
  return {
    name: 'tonybot-assets',
    configureServer(server) { server.middlewares.use(handler); },
    configurePreviewServer(server) { server.middlewares.use(handler); },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [tonybotAssets()],
  server: {
    fs: { allow: [repoRoot, packageRoot] },
  },
  build: mode === 'lib'
    ? {
        outDir: 'dist',
        emptyOutDir: false,
        lib: {
          entry: 'src/index.ts',
          name: 'TonybotSim',
          formats: ['es', 'cjs'],
          fileName: (format) => (format === 'es' ? 'tonybot-sim.js' : 'tonybot-sim.cjs'),
        },
        rollupOptions: {
          external: [
            '@dimforge/rapier3d-compat',
            'three',
            'three/addons/loaders/GLTFLoader.js',
            'three/addons/controls/OrbitControls.js',
          ],
        },
      }
    : {
        outDir: 'dist-demo',
      },
  test: {
    environment: 'node',
    testTimeout: 120000,
    hookTimeout: 120000,
    include: ['tests/**/*.test.ts'],
  },
}));
