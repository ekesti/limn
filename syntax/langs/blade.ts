import {
  blockComment,
  cs,
  lit,
  markupLang,
  p,
  rule,
  skip,
  type SyntaxRule,
  type Trans,
  words,
} from "../dsl/index.ts";

const BLADE_DIRECTIVES = words({
  kwd: "append auth aware break can canany cannot case checked choice class component context continue csrf dd default disabled dump each else elsecan elsecanany elsecannot elseif empty endauth endcan endcanany endcannot endcomponent endcontext endempty endenv enderror endfor endforeach endforelse endfragment endguest endif endisset endonce endphp endprepend endproduction endpush endpushIf endpushOnce endsection endsession endslot endswitch endunless endverbatim endwhile env error extends for foreach forelse fragment guest hasSection if include includeFirst includeIf includeUnless includeWhen inject isset js json lang livewire livewireScripts livewireStyles method once overwrite parent php prepend production props push pushIf pushOnce readonly required section sectionMissing selected session show slot stack stop style switch unless use verbatim vite viteReactRefresh while yield",
});

const phpExprSkip = skip()
  .quote('"')
  .quote("'")
  .lineComment(["//", "#"])
  .blockComment("/*", "*/");

const phpDblStr = p.seq(
  '"',
  p.repeat(p.choice(p.span(cs.not('"\\'), { min: 1 }), p.seq("\\", p.anyUtf8()))),
  p.opt('"'),
);
const phpSglStr = p.seq(
  "'",
  p.repeat(p.choice(p.span(cs.not("'\\"), { min: 1 }), p.seq("\\", p.anyUtf8()))),
  p.opt("'"),
);

function rawEchoRule(tr?: Trans): SyntaxRule {
  return rule(
    p.seq(
      p.lit("{!!").emit("punct"),
      p
        .repeat(
          p.choice(
            phpDblStr,
            phpSglStr,
            p.span(cs.not("!\"'"), { min: 1 }),
            p.seq(p.notLook("!!}"), p.lit("!")),
          ),
        )
        .embedLookup("php"),
      p.opt(p.lit("!!}").emit("punct")),
    ),
    tr ? { trans: tr } : undefined,
  );
}

function echoRule(tr?: Trans): SyntaxRule {
  return rule(
    p.seq(
      p.lit("{{").emit("punct"),
      p
        .repeat(
          p.choice(
            phpDblStr,
            phpSglStr,
            p.span(cs.not("}\"'"), { min: 1 }),
            p.seq(p.notLook("}}"), p.lit("}")),
          ),
        )
        .embedLookup("php"),
      p.opt(p.lit("}}").emit("punct")),
    ),
    tr ? { trans: tr } : undefined,
  );
}

function attrEchoRule(quote: '"' | "'"): SyntaxRule {
  return rule(
    p.seq(
      p.lit("{{").emit("punct"),
      p
        .repeat(
          p.choice(
            quote === '"' ? phpSglStr : phpDblStr,
            p.span(cs.not(`}\n${quote === '"' ? "\"'" : "'\""}`), { min: 1 }),
            p.seq(p.notLook("}}"), p.lit("}")),
          ),
        )
        .embedLookup("php"),
      p.opt(p.lit("}}").emit("punct")),
    ),
  );
}

function attrRawEchoRule(quote: '"' | "'"): SyntaxRule {
  return rule(
    p.seq(
      p.lit("{!!").emit("punct"),
      p
        .repeat(
          p.choice(
            quote === '"' ? phpSglStr : phpDblStr,
            p.span(cs.not(`!\n${quote === '"' ? "\"'" : "'\""}`), { min: 1 }),
            p.seq(p.notLook("!!}"), p.lit("!")),
          ),
        )
        .embedLookup("php"),
      p.opt(p.lit("!!}").emit("punct")),
    ),
  );
}

const bladeDirectiveRule: SyntaxRule = rule(
  p.seq(
    p.classifySpan((key) => p.seq("@", key(p.ident())), BLADE_DIRECTIVES, "plain", {
      requireHit: true,
    }),
    p.opt(
      p.seq(
        p.span(cs.ws),
        p.lit("(").emit("punct"),
        p.balanced("(", ")", {
          skip: phpExprSkip,
          body: { embedLookup: "php" },
          closeKind: "punct",
        }),
      ),
    ),
  ),
  { prevNot: cs.identCont },
);

export default markupLang({
  name: "blade",
  aliases: ["laravel-blade"],
  embedTags: true,
  directives: [":", "wire:", "x-"],
  extend: (g) => {
    const verbatimMode = g.mode("bladeVerbatim");
    const verbatimWord = words({ kwd: "verbatim" });
    const endverbatimWord = words({ kwd: "endverbatim" });
    const phpWord = words({ kwd: "php" });

    verbatimMode.defaultKind("plain").rules(
      rule(
        p.classifySpan((key) => p.seq("@", key(p.ident())), endverbatimWord, "plain", {
          requireHit: true,
        }),
        { prevNot: cs.identCont, trans: g.pop() },
      ),
    );

    const phpBlockRule = rule(
      p.seq(
        p.classifySpan((key) => p.seq("@", key(p.ident())), phpWord, "plain", {
          requireHit: true,
        }),
        p.notLook(p.seq(p.span(cs.ws), "(")),
        p.until("@endphp", { body: { embedLookup: "php" } }),
        p.opt(p.lit("@endphp").emit("kwd")),
      ),
      { prevNot: cs.identCont },
    );

    const verbatimOpenRule = rule(
      p.classifySpan((key) => p.seq("@", key(p.ident())), verbatimWord, "plain", {
        requireHit: true,
      }),
      { prevNot: cs.identCont, trans: g.push(verbatimMode) },
    );

    const bladeComment = blockComment("{{--", "--}}");
    const bladeEscapes = rule(p.seq("@", p.choice("{!!", "{{")).emit("esc"));

    const rootRules: SyntaxRule[] = [
      bladeComment,
      bladeEscapes,
      rawEchoRule(),
      echoRule(),
      verbatimOpenRule,
      phpBlockRule,
      bladeDirectiveRule,
    ];

    const attrRules: SyntaxRule[] = [
      bladeComment,
      rawEchoRule(),
      echoRule(),
      bladeDirectiveRule,
    ];

    const attrValRules: SyntaxRule[] = [
      blockComment("{{--", "--}}", { trans: g.pop() }),
      rawEchoRule(g.pop()),
      echoRule(g.pop()),
    ];

    const attrDbl = g.mode("bladeAttrDbl");
    const attrSgl = g.mode("bladeAttrSgl");
    attrDbl
      .defaultKind("str")
      .rules(
        lit('"', "str", { trans: g.pop() }),
        bladeComment,
        bladeEscapes,
        attrRawEchoRule('"'),
        attrEchoRule('"'),
      );
    attrSgl
      .defaultKind("str")
      .rules(
        lit("'", "str", { trans: g.pop() }),
        bladeComment,
        bladeEscapes,
        attrRawEchoRule("'"),
        attrEchoRule("'"),
      );

    return {
      root: rootRules,
      attrs: attrRules,
      attrVal: attrValRules,
      attrStrings: [
        lit('"', "str", { trans: g.to(attrDbl) }),
        lit("'", "str", { trans: g.to(attrSgl) }),
      ],
    };
  },
});
