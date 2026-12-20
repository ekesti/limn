import { resolve } from "node:path";
import { defineConfig } from "@ekesti/prophecy";

const docsRoot = import.meta.dirname;
const repoRoot = resolve(docsRoot, "..");
const limnJsRoot = resolve(repoRoot, "js");

export default defineConfig({
  vite: {
    resolve: {
      alias: {
        "$limn-js": resolve(limnJsRoot, "src"),
        "$playground": resolve(docsRoot, "src/playground"),
      },
    },
    server: {
      fs: {
        allow: [limnJsRoot],
      },
    },
  },
});
