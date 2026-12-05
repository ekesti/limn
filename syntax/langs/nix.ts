import { codeLang, cs, esc, interp, lit, p, rule, sigilIdent } from "../dsl/index.ts";

const NIX_PATH_SEG = cs.identCont.union(".-+");

export default codeLang({
  name: "nix",
  group: "scripting",
  extensions: ["nix"],
  rules: (g, ctx) => {
    const nixPath = g.mode("nixPath");
    nixPath
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        lit("${", "kwd", { trans: g.push(ctx.interpExpr!) }),
        rule(
          p
            .repeat(
              p.choice(
                p.span(NIX_PATH_SEG, { min: 1 }),
                p.seq("/", p.notLook(p.char(cs.of("/*")))),
              ),
              1,
            )
            .emit("str"),
        ),
      );

    return [
      sigilIdent("<", { cont: cs.identCont.union("-./"), close: ">", emit: "str" }),
      // Relative paths (`./foo`, `../bar`, `modules/web.nix`, `./profiles/${name}.nix`)
      rule(
        p.seq(p.span(NIX_PATH_SEG, { min: 1 }), "/", p.notLook(p.char(cs.of("/*")))).emit("str"),
        { trans: g.push(nixPath) },
      ),
      // Absolute paths (`/etc/hosts`, `/nix/store/${hash}-pkg`)
      rule(
        p
          .seq(
            "/",
            p.notLook(p.char(cs.of("/*"))),
            p.look(p.char(NIX_PATH_SEG.union("$"))),
          )
          .emit("str"),
        { prevIn: cs.allWs.union("=[("), trans: g.push(nixPath) },
      ),
    ];
  },
  words: {
    keywords: "assert else if import in inherit let or rec then with",
    constants: "true false null",
    cont: cs.identCont.union("-'"),
  },
  comments: { line: "#", block: ["/*", "*/"] },
  strings: [
    {
      quote: "''",
      multiline: true,
      interp: interp.expr("${"),
      escLits: ["'''", "''$"],
      extraRules: [
        lit("$$", "str"),
        rule(p.seq("''\\", p.opt(p.anyUtf8())).emit("esc")),
      ],
    },
    {
      quote: '"',
      multiline: true,
      escape: esc.backslash(),
      interp: interp.expr("${"),
      extraRules: [lit("$$", "str")],
    },
  ],
});
