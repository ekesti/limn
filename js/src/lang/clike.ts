import type { Grammar } from "../engine.js";
import {
  scanCPreprocessor,
  scanRustLifetimeOrChar,
  tryCPPRawString,
  tryPHPTag,
  tryRustCustom,
  tryRustString,
  tryZigCustom,
} from "./clike_helpers.js";
import { buildCodeGrammar, type CustomHook, onceGrammar } from "./code.js";
import {
  specC,
  specCpp,
  specCs,
  specGlsl,
  specPhp,
  specRs,
  specZig,
} from "./specs_gen.js";

function cPreprocessorHook(self: () => Grammar): CustomHook {
  return {
    leadBytes: "#",
    scan: (src, pos, lineStart, e) =>
      lineStart ? scanCPreprocessor(src, pos, self(), e) : 0,
  };
}

/** Returns the C grammar. */
export const c: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(specC, cPreprocessorHook(c)),
);

/** Returns the C++ grammar. */
export const cpp: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(specCpp, cPreprocessorHook(cpp), {
    leadBytes: "R",
    scan: tryCPPRawString,
  }),
);

/** Returns the C# grammar. */
export const cs: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(specCs, cPreprocessorHook(cs)),
);

/** Returns the GLSL shader grammar. */
export const glsl: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(specGlsl, cPreprocessorHook(glsl)),
);

/** Returns the Rust grammar. */
export const rs: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(
    specRs,
    { leadBytes: "#", scan: tryRustCustom },
    { leadBytes: "rbc", scan: tryRustString },
    { leadBytes: "'", scan: scanRustLifetimeOrChar },
  ),
);

/** Returns the Zig grammar. */
export const zig: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(specZig, { leadBytes: "\\@", scan: tryZigCustom }),
);

/** Returns the PHP grammar. */
export const php: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(specPhp, { leadBytes: "<?", scan: tryPHPTag }),
);
