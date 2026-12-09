import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const studioRoot = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = path.resolve(studioRoot, "../..");
const simEntry = path.resolve(repoRoot, "packages/tonybot-sim/src/index.ts");
const glbFile = path.resolve(repoRoot, "simulator/assets/tonybot_rigged.glb");
const dataRoot = path.resolve(repoRoot, "data");
const customActionsRoot = path.resolve(repoRoot, "custom-actions");

/**
 * Serve the single-source-of-truth GLB from `simulator/assets/tonybot_rigged.glb`
 * in dev/preview and copy the stage assets and action catalogue into the build.
 */
function tonybotGlbAsset(): Plugin {
  const serveGlb = (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void
  ): void => {
    const pathname = (req.url ?? "/").split("?")[0];
    let file: string | undefined;
    if (pathname === "/tonybot-assets/tonybot_rigged.glb") {
      file = glbFile;
    } else if (pathname.startsWith("/tonybot-data/")) {
      const relative = decodeURIComponent(pathname.slice("/tonybot-data/".length));
      const resolved = path.resolve(dataRoot, relative);
      if (resolved === dataRoot || resolved.startsWith(dataRoot + path.sep)) {
        file = resolved;
      }
    } else if (pathname.startsWith("/tonybot-custom/")) {
      const relative = decodeURIComponent(pathname.slice("/tonybot-custom/".length));
      const resolved = path.resolve(customActionsRoot, relative);
      if (resolved === customActionsRoot || resolved.startsWith(customActionsRoot + path.sep)) {
        file = resolved;
      }
    }
    if (!file) {
      next();
      return;
    }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.statusCode = 404;
      res.end("Not found");
      return;
    }
    const ext = path.extname(file);
    res.setHeader(
      "Content-Type",
      ext === ".glb"
        ? "model/gltf-binary"
        : ext === ".json"
        ? "application/json; charset=utf-8"
        : "application/octet-stream"
    );
    res.setHeader("Content-Length", fs.statSync(file).size);
    res.setHeader("Cache-Control", "no-cache");
    fs.createReadStream(file).pipe(res);
  };

  return {
    name: "studio-tonybot-glb",
    configureServer(server) {
      server.middlewares.use(serveGlb);
    },
    configurePreviewServer(server) {
      server.middlewares.use(serveGlb);
    },
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(options.dir) : path.resolve(studioRoot, "dist");
      if (fs.existsSync(glbFile)) {
        const targetDir = path.join(outDir, "tonybot-assets");
        fs.mkdirSync(targetDir, { recursive: true });
        fs.copyFileSync(glbFile, path.join(targetDir, "tonybot_rigged.glb"));
      }
      if (fs.existsSync(customActionsRoot)) {
        const customTarget = path.join(outDir, "tonybot-custom");
        fs.mkdirSync(customTarget, { recursive: true });
        for (const name of fs.readdirSync(customActionsRoot)) {
          if (name.toLowerCase().endsWith(".rob")) {
            fs.copyFileSync(
              path.join(customActionsRoot, name),
              path.join(customTarget, name)
            );
          }
        }
      }
      const dataTarget = path.join(outDir, "tonybot-data");
      const officialTarget = path.join(dataTarget, "official-actions");
      fs.mkdirSync(officialTarget, { recursive: true });
      fs.copyFileSync(path.join(dataRoot, "servo-map.json"), path.join(dataTarget, "servo-map.json"));
      for (const entry of ["index.json", "categories.json", "actions"]) {
        fs.cpSync(path.join(dataRoot, "official-actions", entry), path.join(officialTarget, entry), { recursive: true });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tonybotGlbAsset()],
  resolve: {
    alias: {
      "@avorenq/tonybot-sim": simEntry,
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    fs: {
      allow: [repoRoot, studioRoot],
    },
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
