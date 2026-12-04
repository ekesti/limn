import type { TokenKey } from "../../tools/compiler/ir.ts";
import { type HeredocStrip, p, type PatInput, type Pattern, type PatternLike } from "./pattern.ts";
import { type ModeTarget, rule, type SyntaxRule, type SyntaxRuleCommon } from "./rules.ts";

export type HeredocDelimBuilder = (capture: (pat: PatInput) => Pattern) => PatInput;

interface HeredocData {
  readonly open?: string;
  readonly openKind: TokenKey;
  readonly space?: PatInput;
  readonly delim?: HeredocDelimBuilder;
  readonly delimKind: TokenKey;
  readonly restOfLine?: PatInput;
  readonly strip?: HeredocStrip;
  readonly allowTrail?: boolean;
  readonly bodyKind: TokenKey;
  readonly bodyEmbed?: string;
  readonly bodyMode?: ModeTarget;
  readonly closeKind?: TokenKey;
}

/** Immutable fluent builder for heredoc patterns (`<<EOF`, `<<-EOF`, `<<<'NOW'`). */
export class HeredocBuilder implements PatternLike {
  private readonly _d: HeredocData;

  constructor(data: HeredocData) {
    this._d = data;
  }

  private with(patch: Partial<HeredocData>): HeredocBuilder {
    return new HeredocBuilder({ ...this._d, ...patch });
  }

  /** Sets the opening operator (`<<`, `<<-`, `<<~`, `<<<`) and optional kind/strip behavior. */
  open(
    open: string,
    opts?: { readonly kind?: TokenKey; readonly strip?: HeredocStrip },
  ): HeredocBuilder {
    return this.with({
      open,
      openKind: opts?.kind ?? this._d.openKind,
      strip: opts && "strip" in opts ? opts.strip : this._d.strip,
    });
  }

  /** Sets the optional whitespace pattern between opener and delimiter. */
  space(pat: PatInput): HeredocBuilder {
    return this.with({ space: pat });
  }

  /** Disallows whitespace between opener and delimiter (`space: p.empty()`). */
  noSpace(): HeredocBuilder {
    return this.with({ space: p.empty() });
  }

  /** Sets the delimiter capture pattern and optional delimiter token kind (default `"kwd"`). */
  delim(build: HeredocDelimBuilder, kind?: TokenKey): HeredocBuilder {
    return this.with({ delim: build, delimKind: kind ?? this._d.delimKind });
  }

  /** Sets the pattern for trailing content on the opening header line. */
  restOfLine(pat: PatInput): HeredocBuilder {
    return this.with({ restOfLine: pat });
  }

  /** Configures leading indentation stripping on the closing line (`"space" | "tab" | "ws"`). */
  strip(mode?: HeredocStrip): HeredocBuilder {
    return this.with({ strip: mode });
  }

  /** Allows trailing characters after the closing delimiter (e.g. PHP `EOT;`). */
  allowTrail(enabled = true): HeredocBuilder {
    return this.with({ allowTrail: enabled });
  }

  /** Sets the token kind emitted for plain heredoc bodies (default `"str"`). */
  bodyKind(kind: TokenKey): HeredocBuilder {
    return this.with({ bodyKind: kind });
  }

  /** Tokenizes the heredoc body using a mode in the current grammar (default fallback `"plain"`). */
  bodyMode(mode: ModeTarget, fallback: TokenKey = "plain"): HeredocBuilder {
    return this.with({ bodyMode: mode, bodyKind: fallback });
  }

  /** Tokenizes the heredoc body using an embedded grammar (default fallback `"plain"`). */
  bodyEmbed(lang: string, fallback: TokenKey = "plain"): HeredocBuilder {
    return this.with({ bodyEmbed: lang, bodyKind: fallback });
  }

  /** Overrides the token kind emitted for the closing delimiter line. */
  closeKind(kind: TokenKey): HeredocBuilder {
    return this.with({ closeKind: kind });
  }

  /** Compiles this builder into a heredoc `Pattern`. */
  toPattern(): Pattern {
    if (!this._d.open) throw new Error("heredoc() requires .open(...)");
    if (!this._d.delim) throw new Error("heredoc() requires .delim(...)");
    return p.heredoc({
      open: this._d.open,
      openKind: this._d.openKind,
      space: this._d.space,
      delim: this._d.delim,
      delimKind: this._d.delimKind,
      restOfLine: this._d.restOfLine,
      strip: this._d.strip,
      allowTrail: this._d.allowTrail,
      bodyKind: this._d.bodyKind,
      bodyEmbed: this._d.bodyEmbed,
      bodyMode: this._d.bodyMode,
      closeKind: this._d.closeKind,
    });
  }

  /** Wraps the compiled heredoc pattern into a `SyntaxRule`. */
  toRule(opts?: SyntaxRuleCommon): SyntaxRule {
    return rule(this.toPattern(), opts);
  }
}

/** Creates an immutable heredoc builder (`openKind: "oper"`, `delimKind: "kwd"`, `bodyKind: "str"`). */
export function heredoc(open?: string): HeredocBuilder {
  return new HeredocBuilder({
    open,
    openKind: "oper",
    delimKind: "kwd",
    bodyKind: "str",
  });
}
