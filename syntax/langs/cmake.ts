import {
  esc,
  balancedRule,
  barewordRule,
  cs,
  defineLang,
  lineComment,
  lit,
  p,
  rule,
  sigilIdent,
  words,
} from "../dsl/index.ts";

const cmakeCmds = words({
  foldCase: true,
  kwd: "add_compile_definitions add_compile_options add_custom_command add_custom_target add_definitions add_dependencies add_executable add_library add_link_options add_subdirectory add_test block break cmake_minimum_required cmake_policy configure_file continue else elseif endblock endforeach endfunction endif endmacro endwhile execute_process fetchcontent_declare fetchcontent_makeavailable file find_library find_package find_path find_program foreach function get_property if include include_directories install list macro mark_as_advanced math message option project return set set_property set_target_properties string target_compile_definitions target_compile_features target_compile_options target_include_directories target_link_directories target_link_libraries target_link_options target_sources unset while",
});
const cmakeConsts = words({
  const:
    "ON OFF TRUE FALSE YES NO NOTFOUND PUBLIC PRIVATE INTERFACE STATIC SHARED MODULE OBJECT IMPORTED REQUIRED QUIET CONFIG",
});
const CMAKE_STOP = cs.allWs.union("(){}[];#\"$");

export default defineLang(
  {
    name: "cmake",
    group: "data",
    filenames: ["cmakelists.txt"],
    extensions: ["cmake"],
  },
  (g) => {
    const cmd = g.mode("cmd");
    const arg = g.mode("arg");
    const varRules = [
      balancedRule("$ENV{", "}", "var"),
      balancedRule("$CACHE{", "}", "var"),
      balancedRule("${", "}", "var"),
    ] as const;
    const dblStr = g.interpString("dblStr", {
      close: '"',
      multiline: true,
      escape: esc.backslash(),
      extraRules: varRules,
    });

    const shared = [
      // CMake bracket comments (#[[...]], #[=[...]=]) and bracket arguments ([[...]], [=[...]=])
      rule(
        p
          .delimited({
            open: "#[",
            capture: p.span(cs.of("=")),
            openAfter: "[",
            closePre: "]",
            closePost: "]",
          })
          .emit("cmnt"),
      ),
      lineComment("#"),
      rule(
        p
          .delimited({
            open: "[",
            capture: p.span(cs.of("=")),
            openAfter: "[",
            closePre: "]",
            closePost: "]",
          })
          .emit("str"),
      ),
      lit('"', "str", { trans: g.push(dblStr) }),
      lit("(", "punct", { trans: g.push(arg) }),
      lit(")", "punct", { trans: g.pop(cmd) }),
      lit(["{", "}", "[", "]", ";"], "punct"),
      ...varRules,
      sigilIdent("$", { emit: "var" }),
    ] as const;

    cmd
      .skipSpaces()
      .rules(...shared, barewordRule(CMAKE_STOP, { table: cmakeCmds, callParen: true }));

    arg
      .skipSpaces()
      .rules(
        // Escaped punctuation in unquoted arguments (e.g. `set(PREFIX \()`) must not push parens.
        rule(p.seq("\\", p.char(cs.of("()#\"\\; \t$[]"))).emit("esc")),
        ...shared,
        barewordRule(CMAKE_STOP, { table: cmakeConsts, strictNum: true }),
      );
  },
);
