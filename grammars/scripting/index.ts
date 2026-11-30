import type { LangSpec } from "../../tools/compiler/dsl/index.ts";
import { luaLang } from "./lua.ts";
import { nixLang } from "./nix.ts";
import { pyLang } from "./py.ts";
import { rLang } from "./r.ts";
import { rbLang } from "./rb.ts";

export const SCRIPTING_LANGS: readonly LangSpec[] = [
  pyLang,
  rbLang,
  luaLang,
  nixLang,
  rLang,
];
