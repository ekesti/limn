import { rmSync } from "node:fs";
import { basename, join } from "node:path";
import homepage from "./index.html";

const WEB_DIR = import.meta.dir;
const DIST_DIR = join(WEB_DIR, "dist");

function parseFlag(name: string): string | undefined {
  const idx = Bun.argv.indexOf(name);
  if (idx !== -1 && idx + 1 < Bun.argv.length) {
    return Bun.argv[idx + 1];
  }
  const prefix = `${name}=`;
  const found = Bun.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

async function buildStatic(): Promise<void> {
  const outdir = parseFlag("--outdir") ?? DIST_DIR;
  const publicPath = parseFlag("--public-path") ?? "./";
  rmSync(outdir, { recursive: true, force: true });
  const res = await Bun.build({
    entrypoints: [join(WEB_DIR, "index.html")],
    outdir,
    target: "browser",
    minify: true,
    publicPath,
  });
  if (!res.success) {
    const msgs = res.logs.map((l) => l.message).join("\n");
    throw new Error(`Failed to build web/index.html:\n${msgs}`);
  }
  const summary = res.outputs
    .map((o) => `${basename(o.path)} ${(o.size / 1024).toFixed(1)} KB`)
    .join(", ");
  console.log(`Built ${outdir} (${summary})`);
}

if (Bun.argv.includes("--build")) {
  await buildStatic();
  process.exit(0);
}

const port = Number(Bun.env.PORT ?? "4173");
const host = Bun.env.HOST ?? "127.0.0.1";

const server = Bun.serve({
  hostname: host,
  port,
  routes: {
    "/": homepage,
    "/index.html": homepage,
  },
  development: {
    hmr: true,
    console: true,
  },
});

console.log(`limn playground running at ${server.url}`);
