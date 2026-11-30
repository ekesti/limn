import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const WEB_DIR = import.meta.dir;
const ASSETS_DIR = join(WEB_DIR, "..", "assets");
const DIST_DIR = join(WEB_DIR, "dist");
const WEB_ASSETS = ["mark.svg", "logo-dark.svg", "logo-light.svg"] as const;

async function bundleApp(minify: boolean): Promise<string> {
  const res = await Bun.build({
    entrypoints: [join(WEB_DIR, "app.ts")],
    target: "browser",
    format: "esm",
    minify,
  });
  if (!res.success) {
    const msgs = res.logs.map((l) => l.message).join("\n");
    throw new Error(`Failed to bundle web/app.ts:\n${msgs}`);
  }
  const out = res.outputs[0];
  if (!out) throw new Error("Bun.build returned no outputs");
  return await out.text();
}

function contentHash(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex").slice(0, 10);
}

async function buildStatic(): Promise<void> {
  rmSync(DIST_DIR, { recursive: true, force: true });
  mkdirSync(join(DIST_DIR, "assets"), { recursive: true });
  const js = await bundleApp(true);
  const css = readFileSync(join(WEB_DIR, "style.css"));
  const jsFile = `app.${contentHash(js)}.js`;
  const cssFile = `style.${contentHash(css)}.css`;
  await Bun.write(join(DIST_DIR, jsFile), js);
  await Bun.write(join(DIST_DIR, cssFile), css);

  const rawHtml = readFileSync(join(WEB_DIR, "index.html"), "utf8");
  if (!rawHtml.includes("./app.js") || !rawHtml.includes("./style.css")) {
    throw new Error("web/index.html must reference ./app.js and ./style.css for asset hashing");
  }
  const html = rawHtml
    .replaceAll("./app.js", `./${jsFile}`)
    .replaceAll("./style.css", `./${cssFile}`);
  await Bun.write(join(DIST_DIR, "index.html"), html);

  for (const name of WEB_ASSETS) {
    cpSync(join(ASSETS_DIR, name), join(DIST_DIR, "assets", name));
  }
  const kb = (Buffer.byteLength(js) / 1024).toFixed(1);
  console.log(`Built web/dist/ (${jsFile} ${kb} KB, ${cssFile})`);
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
  async fetch(req) {
    const { pathname } = new URL(req.url);
    if (pathname === "/" || pathname === "/index.html") {
      return new Response(Bun.file(join(WEB_DIR, "index.html")), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (pathname === "/style.css") {
      return new Response(Bun.file(join(WEB_DIR, "style.css")), {
        headers: { "content-type": "text/css; charset=utf-8" },
      });
    }
    if (pathname === "/app.js") {
      try {
        const js = await bundleApp(false);
        return new Response(js, {
          headers: {
            "content-type": "text/javascript; charset=utf-8",
            "cache-control": "no-store",
          },
        });
      } catch (err) {
        return new Response(String(err), { status: 500 });
      }
    }
    if (pathname.startsWith("/assets/")) {
      const name = pathname.slice("/assets/".length);
      if ((WEB_ASSETS as readonly string[]).includes(name)) {
        return new Response(Bun.file(join(ASSETS_DIR, name)), {
          headers: { "content-type": "image/svg+xml; charset=utf-8" },
        });
      }
    }
    return new Response("Not found", { status: 404 });
  },
});

console.log(`limn playground running at http://${server.hostname}:${server.port}`);
