const DETECT_MAX_BYTES = 4096;

function isIdentStart(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || c >= 0x80;
}

function isIdentCont(c: number): boolean {
  return (
    (c >= 97 && c <= 122) ||
    (c >= 65 && c <= 90) ||
    (c >= 48 && c <= 57) ||
    c === 95 ||
    c >= 0x80
  );
}

function hasPrefixFold(s: string, prefix: string): boolean {
  if (s.length < prefix.length) {
    return false;
  }
  for (let i = 0; i < prefix.length; i++) {
    let a = s.charCodeAt(i);
    let b = prefix.charCodeAt(i);
    if (a >= 65 && a <= 90) a += 32;
    if (b >= 65 && b <= 90) b += 32;
    if (a !== b) {
      return false;
    }
  }
  return true;
}

const HTTP_METHODS = [
  "GET ",
  "POST ",
  "PUT ",
  "DELETE ",
  "PATCH ",
  "HEAD ",
  "OPTIONS ",
  "HTTP/",
];

function startsWithHTTPMethod(s: string): boolean {
  for (const m of HTTP_METHODS) {
    if (s.startsWith(m)) {
      return true;
    }
  }
  return false;
}

function isSimpleKey(s: string): boolean {
  if (s === "") {
    return false;
  }
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    if (isIdentCont(ch) || ch === 45 || ch === 46) {
      continue;
    }
    return false;
  }
  return true;
}

const enum L {
  Go = 0,
  JS,
  TS,
  JSX,
  TSX,
  Py,
  Rs,
  C,
  CPP,
  CS,
  Java,
  Kt,
  Swift,
  Zig,
  Dart,
  PHP,
  SQL,
  Rb,
  Lua,
  Nix,
  JSON,
  YAML,
  TOML,
  INI,
  HTML,
  XML,
  CSS,
  SCSS,
  Vue,
  Svelte,
  Astro,
  MD,
  Bash,
  Docker,
  Make,
  Diff,
  Count,
}

const NAMES: readonly string[] = [
  "go",
  "js",
  "ts",
  "jsx",
  "tsx",
  "py",
  "rs",
  "c",
  "cpp",
  "cs",
  "java",
  "kt",
  "swift",
  "zig",
  "dart",
  "php",
  "sql",
  "rb",
  "lua",
  "nix",
  "json",
  "yaml",
  "toml",
  "ini",
  "html",
  "xml",
  "css",
  "scss",
  "vue",
  "svelte",
  "astro",
  "md",
  "bash",
  "docker",
  "make",
  "diff",
];

/**
 * Guesses the canonical language name for src using O(1) prefix inspection
 * and a single-pass structural/keyword scorer. Returns "plain" if confidence is low.
 */
export function detect(src: string): string {
  if (src.length > DETECT_MAX_BYTES) {
    src = src.slice(0, DETECT_MAX_BYTES);
  }
  const trimmed = src.trim();
  if (trimmed === "") {
    return "plain";
  }

  if (trimmed.startsWith("#!")) {
    const nl = trimmed.indexOf("\n");
    const shebang = nl >= 0 ? trimmed.slice(0, nl) : trimmed;
    if (
      shebang.includes("bash") ||
      shebang.includes("/sh") ||
      shebang.includes("zsh")
    ) {
      return "bash";
    }
    if (shebang.includes("python")) return "py";
    if (
      shebang.includes("node") ||
      shebang.includes("deno") ||
      shebang.includes("bun")
    ) {
      return "js";
    }
    if (shebang.includes("ruby")) return "rb";
    if (shebang.includes("lua")) return "lua";
    if (shebang.includes("php")) return "php";
  }
  if (trimmed.startsWith("<?php")) return "php";
  if (trimmed.startsWith("<?xml")) return "xml";
  if (hasPrefixFold(trimmed, "<!doctype html")) return "html";
  if (startsWithHTTPMethod(trimmed)) return "http";
  if (trimmed.startsWith("---\n") && trimmed.indexOf("\n---", 4) >= 0) {
    if (
      trimmed.includes("client:") ||
      trimmed.includes("set:html") ||
      trimmed.includes("<")
    ) {
      return "astro";
    }
  }

  const scores = new Int32Array(L.Count);

  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    scores[L.JSON] += 25;
  }

  const n = src.length;
  let i = 0;
  let atLineStart = true;
  let hasJSXTag = false;

  while (i < n) {
    if (atLineStart) {
      const lineStartPos = i;
      while (i < n && (src.charCodeAt(i) === 32 || src.charCodeAt(i) === 9)) {
        i++;
      }
      if (i >= n) break;
      atLineStart = false;

      const ch = src.charCodeAt(i);
      if (ch === 35) {
        if (
          src.startsWith("# ", i) ||
          src.startsWith("## ", i) ||
          src.startsWith("### ", i)
        ) {
          scores[L.MD] += 35;
        } else if (src.startsWith("#include ", i)) {
          scores[L.C] += 80;
          scores[L.CPP] += 80;
        }
      } else if (ch === 96) {
        if (src.startsWith("```", i)) {
          scores[L.MD] += 50;
        }
      } else if (ch === 64) {
        if (
          src.startsWith("@import ", i) ||
          src.startsWith("@media ", i) ||
          src.startsWith("@layer ", i)
        ) {
          scores[L.CSS] += 45;
          scores[L.SCSS] += 45;
        } else if (
          src.startsWith("@mixin ", i) ||
          src.startsWith("@include ", i) ||
          src.startsWith("@use ", i)
        ) {
          scores[L.SCSS] += 90;
        } else if (src.startsWith("@@ ", i)) {
          scores[L.Diff] += 150;
        }
      } else if (ch === 46) {
        if (src.startsWith(".PHONY:", i)) {
          scores[L.Make] += 120;
        }
      } else if (ch === 43 || ch === 45) {
        if (i === lineStartPos && i + 1 < n && src.charCodeAt(i + 1) !== ch) {
          scores[L.Diff] += 6;
        }
      } else if (ch === 36) {
        scores[L.SCSS] += 35;
      } else if (ch === 91) {
        const nl = src.indexOf("\n", i);
        const tl = (nl >= 0 ? src.slice(i, nl) : src.slice(i)).trim();
        if (
          tl.length > 2 &&
          tl.endsWith("]") &&
          !tl.includes(",") &&
          !tl.includes('"') &&
          !tl.includes("'")
        ) {
          scores[L.TOML] += 25;
          scores[L.INI] += 25;
        }
      } else if (ch === 70 || ch === 82 || ch === 69 || ch === 87) {
        if (
          src.startsWith("FROM ", i) ||
          src.startsWith("RUN ", i) ||
          src.startsWith("ENTRYPOINT ", i) ||
          src.startsWith("WORKDIR ", i)
        ) {
          scores[L.Docker] += 120;
        }
      } else if (ch === 100) {
        if (src.startsWith("diff --git ", i)) {
          scores[L.Diff] += 150;
        }
      } else if (ch === 105) {
        if (src.startsWith("ifneq ", i) || src.startsWith("ifeq ", i)) {
          scores[L.Make] += 120;
        } else if (
          src.startsWith("import java.", i) ||
          src.startsWith("import javax.", i)
        ) {
          scores[L.Java] += 200;
        } else if (src.startsWith("import 'package:", i)) {
          scores[L.Dart] += 150;
        }
      } else if (ch === 112) {
        if (src.startsWith("package ", i)) {
          scores[L.Go] += 70;
          scores[L.Java] += 40;
          scores[L.Kt] += 40;
        }
      } else if (ch === 117) {
        if (src.startsWith("using System", i)) {
          scores[L.CS] += 180;
        }
      }

      const nl = src.indexOf("\n", i);
      const line = nl >= 0 ? src.slice(i, nl) : src.slice(i);
      const colon = line.indexOf(":");
      if (colon > 0 && isSimpleKey(line.slice(0, colon))) {
        if (colon + 1 === line.length || line.charCodeAt(colon + 1) === 32) {
          scores[L.YAML] += 14;
        }
      }
      const eq = line.indexOf("=");
      if (eq > 0 && isSimpleKey(line.slice(0, eq).trim())) {
        if (line.includes('"') || line.includes("'") || line.includes("[")) {
          scores[L.TOML] += 8;
        } else {
          scores[L.INI] += 8;
        }
      }
      if (line.includes('":')) {
        scores[L.JSON] += 8;
      }
      if (line.includes(";") && line.includes("=") && !line.includes("{")) {
        scores[L.Nix] += 8;
      }
    }

    const ch = src.charCodeAt(i);
    if (ch === 10) {
      atLineStart = true;
      i++;
      continue;
    }

    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < n && isIdentCont(src.charCodeAt(i))) {
        i++;
      }
      const w = src.slice(start, i);
      switch (w) {
        case "func":
          scores[L.Go] += 45;
          scores[L.Swift] += 45;
          break;
        case "fmt":
          if (i < n && src.charCodeAt(i) === 46) scores[L.Go] += 80;
          break;
        case "chan":
        case "defer":
        case "fallthrough":
        case "go":
          scores[L.Go] += 40;
          break;
        case "const":
        case "let":
        case "async":
        case "await":
        case "export":
        case "import":
          scores[L.JS] += 10;
          scores[L.TS] += 10;
          break;
        case "function":
        case "typeof":
        case "undefined":
          scores[L.JS] += 25;
          scores[L.TS] += 20;
          break;
        case "console":
          if (src.startsWith(".log", i)) {
            scores[L.JS] += 40;
            scores[L.TS] += 30;
          }
          break;
        case "document":
          if (i < n && src.charCodeAt(i) === 46) scores[L.JS] += 25;
          break;
        case "interface":
          scores[L.TS] += 45;
          scores[L.TSX] += 35;
          break;
        case "satisfies":
          scores[L.TS] += 60;
          break;
        case "className":
          if (i < n && src.charCodeAt(i) === 61) {
            scores[L.JSX] += 60;
            scores[L.TSX] += 65;
          }
          break;
        case "def":
        case "None":
        case "True":
        case "False":
          scores[L.Py] += 25;
          break;
        case "__init__":
          scores[L.Py] += 100;
          break;
        case "elif":
          scores[L.Py] += 30;
          scores[L.Bash] += 30;
          break;
        case "self":
          if (i < n && src.charCodeAt(i) === 46) scores[L.Py] += 35;
          break;
        case "mut":
        case "pub":
        case "crate":
        case "match":
          scores[L.Rs] += 30;
          break;
        case "println":
          if (i < n && src.charCodeAt(i) === 33) scores[L.Rs] += 90;
          break;
        case "impl":
          scores[L.Rs] += 45;
          break;
        case "std":
          if (src.startsWith("::", i)) scores[L.CPP] += 90;
          break;
        case "iostream":
        case "vector":
          scores[L.CPP] += 80;
          break;
        case "template":
          if (i < n && src.charCodeAt(i) === 60) scores[L.CPP] += 70;
          break;
        case "nullptr":
          scores[L.CPP] += 60;
          break;
        case "Console":
          if (i < n && src.charCodeAt(i) === 46) scores[L.CS] += 90;
          break;
        case "System":
          if (src.startsWith(".out.", i)) scores[L.Java] += 100;
          break;
        case "main":
          if (
            start >= 19 &&
            src.startsWith("public static void ", start - 19)
          ) {
            scores[L.Java] += 150;
          }
          break;
        case "companion":
          if (src.startsWith(" object", i)) scores[L.Kt] += 120;
          break;
        case "fun":
          scores[L.Kt] += 40;
          break;
        case "val":
        case "when":
        case "object":
          scores[L.Kt] += 25;
          break;
        case "guard":
          if (src.startsWith(" let ", i)) scores[L.Swift] += 120;
          break;
        case "comptime":
          scores[L.Zig] += 120;
          break;
        case "orelse":
          scores[L.Zig] += 80;
          break;
        case "BuildContext":
          scores[L.Dart] += 120;
          break;
        case "Widget":
          scores[L.Dart] += 90;
          break;
        case "SELECT":
        case "select":
          scores[L.SQL] += 60;
          break;
        case "FROM":
        case "WHERE":
          scores[L.SQL] += 40;
          break;
        case "pkgs":
          scores[L.Nix] += 80;
          break;
        case "mkDerivation":
          scores[L.Nix] += 150;
          break;
        case "nixpkgs":
          scores[L.Nix] += 90;
          break;
        case "local":
          scores[L.Lua] += 35;
          break;
        case "elseif":
          scores[L.Lua] += 60;
          break;
        case "attr_accessor":
          scores[L.Rb] += 120;
          break;
        case "end":
          if (i < n && src.charCodeAt(i) === 10) scores[L.Rb] += 25;
          break;
        case "echo":
          scores[L.Bash] += 25;
          break;
        case "then":
        case "fi":
        case "done":
          scores[L.Bash] += 30;
          break;
        case "esac":
          scores[L.Bash] += 80;
          break;
        case "struct":
        case "enum":
          scores[L.Rs] += 10;
          scores[L.Go] += 10;
          scores[L.Zig] += 15;
          scores[L.Swift] += 10;
          break;
        case "nil":
          scores[L.Go] += 15;
          scores[L.Lua] += 15;
          scores[L.Rb] += 15;
          scores[L.Swift] += 15;
          break;
        case "xmlns":
          if (i < n && src.charCodeAt(i) === 61) scores[L.XML] += 70;
          break;
      }
      continue;
    }

    if (ch === 58) {
      if (i + 1 < n && src.charCodeAt(i + 1) === 61) {
        scores[L.Go] += 40;
        i += 2;
        continue;
      }
      if (
        src.startsWith(": string", i) ||
        src.startsWith(": number", i) ||
        src.startsWith(": boolean", i)
      ) {
        scores[L.TS] += 40;
        scores[L.TSX] += 30;
      }
    } else if (ch === 47) {
      if (i + 1 < n && src.charCodeAt(i + 1) === 62) {
        hasJSXTag = true;
        i += 2;
        continue;
      }
    } else if (ch === 60) {
      if (src.startsWith("<template>", i)) {
        scores[L.Vue] += 120;
      } else if (src.startsWith("<script setup", i)) {
        scores[L.Vue] += 150;
      } else if (src.startsWith("<html", i)) {
        scores[L.HTML] += 80;
      } else if (src.startsWith("<div", i) || src.startsWith("<span", i)) {
        scores[L.HTML] += 35;
      } else if (src.startsWith("<svg", i)) {
        scores[L.XML] += 70;
      }
    } else if (ch === 123) {
      if (src.startsWith("{#if ", i) || src.startsWith("{#each ", i)) {
        scores[L.Svelte] += 140;
      }
    } else if (ch === 64) {
      if (src.startsWith("@import(", i)) {
        scores[L.Zig] += 120;
      } else if (src.startsWith("@State ", i)) {
        scores[L.Swift] += 80;
      }
    } else if (ch === 38) {
      if (src.startsWith("&mut ", i)) {
        scores[L.Rs] += 70;
      }
    } else if (ch === 118) {
      if (src.startsWith("v-for=", i) || src.startsWith("v-if=", i)) {
        scores[L.Vue] += 90;
      }
    } else if (ch === 111) {
      if (src.startsWith("on:click", i)) {
        scores[L.Svelte] += 90;
      }
    }
    i++;
  }

  if ((scores[L.JS] > 0 || scores[L.TS] > 0) && hasJSXTag) {
    if (scores[L.TS] > scores[L.JS]) {
      scores[L.TSX] += scores[L.TS] + 30;
    } else {
      scores[L.JSX] += scores[L.JS] + 30;
    }
  }

  let bestIdx = -1;
  let bestScore = 24;
  for (let idx = 0; idx < scores.length; idx++) {
    if (scores[idx] > bestScore) {
      bestScore = scores[idx];
      bestIdx = idx;
    }
  }
  return bestIdx < 0 ? "plain" : NAMES[bestIdx];
}
