import type { LangSpec } from "../../tools/compiler/dsl/index.ts";
import { cLang } from "./c.ts";
import { cppLang } from "./cpp.ts";
import { csLang } from "./cs.ts";
import { dartLang } from "./dart.ts";
import { gleamLang } from "./gleam.ts";
import { glslLang } from "./glsl.ts";
import { goLang } from "./go.ts";
import { groovyLang } from "./groovy.ts";
import { javaLang } from "./java.ts";
import { ktLang } from "./kt.ts";
import { phpLang } from "./php.ts";
import { rsLang } from "./rs.ts";
import { scalaLang } from "./scala.ts";
import { solidityLang } from "./solidity.ts";
import { sqlLang } from "./sql.ts";
import { swiftLang } from "./swift.ts";
import { wgslLang } from "./wgsl.ts";
import { zigLang } from "./zig.ts";

export const CLIKE_LANGS: readonly LangSpec[] = [
  goLang,
  cLang,
  cppLang,
  csLang,
  javaLang,
  ktLang,
  swiftLang,
  rsLang,
  zigLang,
  dartLang,
  phpLang,
  sqlLang,
  scalaLang,
  groovyLang,
  glslLang,
  wgslLang,
  solidityLang,
  gleamLang,
];
