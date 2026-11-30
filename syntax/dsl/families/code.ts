import {
  CCBit,
  commentBlock,
  commentEol,
  type LangMeta,
  type LangSpec,
  lit,
  type ModeDef,
  numberRule,
  patRule,
  quoted,
  type RuleDef,
  tr,
  type WordTableDef,
  type WordTransDef,
} from "../../../tools/compiler/ir.ts";
import { pat } from "../pat.ts";
import { identWord, prefixIdent } from "../rules.ts";
import { interpStringMode } from "../helpers/interp.ts";
import { afterDotMode, nestedExprModes, typeExpectMode } from "../helpers/modes.ts";

export type InterpolationKind =
  | "dollarBrace"
  | "hashBrace"
  | "backslashParen"
  | "brace";

export interface CodeLangInput extends LangMeta {
  readonly aliases?: readonly string[];
  readonly keywords?: string;
  readonly types?: string;
  readonly constants?: string;
  readonly typeAfterKeywords?: string;
  readonly caseInsensitive?: boolean;
  readonly lineComments?: readonly string[];
  readonly blockComment?: readonly [string, string];
  readonly nestedBlockComments?: boolean;
  readonly quotes?: string;
  readonly multilineQuotes?: string;
  readonly rawQuotes?: string;
  readonly doubledQuotes?: string;
  readonly tripleQuotes?: string;
  readonly rawTripleQuotes?: boolean;
  readonly stringEscapes?: boolean;
  readonly interpolation?: {
    readonly kind: InterpolationKind;
    readonly quotes?: string;
    readonly bareDollarIdent?: boolean;
  };
  readonly typeAfterArrow?: boolean;
  readonly bangMacros?: boolean;
  readonly identStartExtra?: string;
  readonly identContExtra?: string;
  readonly prefixIdent?: {
    readonly prefixes: string;
    readonly contExtra?: string;
  };
  readonly cPreproc?: boolean;
  readonly extraTables?: readonly WordTableDef[];
  readonly extraRules?: readonly RuleDef[];
  readonly extraModes?: readonly ModeDef[];
}

export const CODE_PUNCT = [
  "{",
  "}",
  "(",
  ")",
  "[",
  "]",
  ",",
  ";",
  ":",
] as const;

export const CODE_OPER = [
  "+",
  "-",
  "*",
  "/",
  "%",
  "&",
  "|",
  "^",
  "~",
  "!",
  "=",
  "<",
  ">",
  "?",
] as const;

function interpOpener(kind: InterpolationKind): string {
  switch (kind) {
    case "dollarBrace":
      return "${";
    case "hashBrace":
      return "#{";
    case "brace":
      return "{";
    case "backslashParen":
      return "\\(";
  }
}

export function codeLang(spec: CodeLangInput): LangSpec {
  const mainGroups: Array<["kwd" | "type" | "const", string]> = [];
  if (spec.keywords) mainGroups.push(["kwd", spec.keywords]);
  if (spec.types) mainGroups.push(["type", spec.types]);
  if (spec.constants) mainGroups.push(["const", spec.constants]);
  const tables: WordTableDef[] = [
    { foldCase: spec.caseInsensitive, groups: mainGroups },
    ...(spec.extraTables ?? []),
  ];

  const interpModes: ModeDef[] = [];
  const extraCont =
    (spec.identStartExtra ?? "") + (spec.identContExtra ?? "") || undefined;

  const interp = spec.interpolation;
  const quotes = spec.quotes ?? "";
  const multi = spec.multilineQuotes ?? "";
  const raw = spec.rawQuotes ?? "";
  const doubled = spec.doubledQuotes ?? "";
  const triple = spec.tripleQuotes ?? "";
  const interpQuotes = interp?.quotes ?? "";

  const rules: RuleDef[] = [numberRule({ dotLeading: true })];

  if (spec.cPreproc) {
    rules.push(
      patRule(
        { firstBytes: "#" },
        pat.token(
          pat.seq(
            pat.lit("#"),
            pat.spanBytes(" \t"),
            pat.lit("include"),
            pat.notLook(pat.cls(CCBit.IdentCont)),
          ),
          "kwd",
        ),
        { atLineStart: true, trans: tr.push("ppInclude", "ppLine") },
      ),
      patRule(
        { firstBytes: "#" },
        pat.token(
          pat.seq(
            pat.lit("#"),
            pat.spanBytes(" \t"),
            pat.cls(CCBit.IdentStart),
            pat.span(CCBit.IdentCont),
          ),
          "kwd",
        ),
        { atLineStart: true, trans: tr.set("ppLine") },
      ),
      lit(["#"], "kwd", tr.set("ppLine"), { atLineStart: true }),
    );
  }

  if (spec.extraRules?.length) {
    rules.push(...spec.extraRules);
  }

  if (spec.prefixIdent?.prefixes) {
    for (let i = 0; i < spec.prefixIdent.prefixes.length; i++) {
      rules.push(
        prefixIdent(spec.prefixIdent.prefixes[i]!, {
          extraContBytes: spec.prefixIdent.contExtra,
          emit: "var",
        }),
      );
    }
  }

  if (spec.lineComments?.length) {
    rules.push(commentEol(spec.lineComments, { emitTodo: true }));
  }
  if (spec.blockComment) {
    rules.push(
      commentBlock(spec.blockComment[0], spec.blockComment[1], {
        nested: spec.nestedBlockComments,
        emitTodo: true,
      }),
    );
  }

  for (let i = 0; i < quotes.length; i++) {
    const q = quotes[i]!;
    const isMulti = multi.includes(q);
    const isRaw = raw.includes(q);
    const isDoubled = doubled.includes(q);
    const isInterp =
      interp !== undefined && !isRaw && !isDoubled && interpQuotes.includes(q);

    if (triple.includes(q)) {
      const tripleRaw = isRaw || !!spec.rawTripleQuotes;
      if (isInterp) {
        const mode = `interpStrTriple_${i}`;
        interpModes.push(
          interpStringMode({
            name: mode,
            close: q + q + q,
            multiline: true,
            exprOpener: interpOpener(interp.kind),
            bareDollarIdent: interp.bareDollarIdent,
            backslashEscapes: !tripleRaw && !!spec.stringEscapes,
          }),
        );
        rules.push(lit([q + q + q], "str", tr.push(mode)));
      } else {
        rules.push(
          quoted(q, {
            emit: "str",
            triple: true,
            multiline: true,
            raw: tripleRaw,
            escapes: !tripleRaw && !!spec.stringEscapes,
          }),
        );
      }
    }

    if (isInterp) {
      const mode = `interpStr_${i}`;
      interpModes.push(
        interpStringMode({
          name: mode,
          close: q,
          multiline: isMulti,
          exprOpener: interpOpener(interp.kind),
          bareDollarIdent: interp.bareDollarIdent,
          backslashEscapes: !!spec.stringEscapes,
        }),
      );
      rules.push(lit([q], "str", tr.push(mode)));
    } else {
      rules.push(
        quoted(q, {
          emit: "str",
          multiline: isMulti,
          raw: isRaw || isDoubled,
          doubledQuote: isDoubled,
          escapes: isDoubled || (!isRaw && !!spec.stringEscapes),
        }),
      );
    }
  }

  if (spec.typeAfterArrow) {
    rules.push(lit(["->"], "oper", tr.push("typeExpect")));
  }

  rules.push(
    lit(["...", ".."], "punct"),
    lit(["."], "punct", tr.push("afterDot")),
  );

  const wordTrans: WordTransDef[] = (spec.typeAfterKeywords ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => ({ word, trans: tr.push("typeExpect") }));

  rules.push(
    identWord({
      extraStartBytes: spec.identStartExtra,
      extraContBytes: extraCont,
      table: 0,
      bangMacro: spec.bangMacros,
      callParenSpaces: true,
      wordTrans: wordTrans.length > 0 ? wordTrans : undefined,
      fallbackKind: "plain",
    }),
    numberRule(),
    lit(CODE_PUNCT, "punct"),
    lit(CODE_OPER, "oper"),
  );

  const modes: ModeDef[] = [
    { name: "root", skipSpaces: true, rules },
    afterDotMode({ extraStartBytes: spec.identStartExtra, extraContBytes: extraCont }),
    typeExpectMode({ extraStartBytes: spec.identStartExtra, extraContBytes: extraCont }),
  ];

  if (interp) {
    const openB = interp.kind === "backslashParen" ? "(" : "{";
    const closeB = interp.kind === "backslashParen" ? ")" : "}";
    modes.push(...nestedExprModes({ open: openB, close: closeB, rules }));
  }

  modes.push(...interpModes);

  if (spec.extraModes?.length) {
    modes.push(...spec.extraModes);
  }

  if (spec.cPreproc) {
    modes.push(
      {
        name: "ppLine",
        skipSpaces: true,
        newlineTrans: tr.set("root"),
        rules: [lit(["\\\r\n", "\\\n"], "plain"), ...rules],
      },
      {
        name: "ppInclude",
        skipSpaces: true,
        newlineTrans: tr.set("root"),
        defaultTrans: tr.popReconsume(),
        rules: [
          patRule(
            { firstBytes: "<" },
            pat.token(
              pat.seq(pat.lit("<"), pat.spanNot(">\n"), pat.lit(">")),
              "str",
            ),
            { trans: tr.set("ppSkipEol") },
          ),
        ],
      },
      {
        name: "ppSkipEol",
        defaultKind: "plain",
        newlineTrans: tr.set("root"),
        rules: [],
      },
    );
  }

  return {
    name: spec.name,
    aliases: spec.aliases,
    group: spec.group,
    extensions: spec.extensions,
    filenames: spec.filenames,
    tables,
    modes,
  };
}
