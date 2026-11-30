import type { LangSpec } from "../../tools/compiler/dsl/index.ts";
import { cmakeLang } from "./cmake.ts";
import { graphqlLang } from "./graphql.ts";
import { hclLang } from "./hcl.ts";
import { iniLang } from "./ini.ts";
import { jsonLang } from "./json.ts";
import { nginxLang } from "./nginx.ts";
import { prismaLang } from "./prisma.ts";
import { protoLang } from "./proto.ts";
import { tomlLang } from "./toml.ts";
import { yamlLang } from "./yaml.ts";

export const DATA_LANGS: readonly LangSpec[] = [
  tomlLang,
  iniLang,
  jsonLang,
  yamlLang,
  nginxLang,
  cmakeLang,
  graphqlLang,
  protoLang,
  hclLang,
  prismaLang,
];
