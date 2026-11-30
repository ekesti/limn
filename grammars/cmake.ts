import {
  balanced,
  bareword,
  commentEol,
  type LangSpec,
  lit,
  prefixIdent,
  quoted,
  tr,
} from "../tools/compiler/dsl/index.ts";

const cmakeShared = [
  commentEol(["#"], { emitTodo: true }),
  quoted('"', { multiline: true, escapes: true, emit: "str" }),
  lit(["("], "punct", tr.push("arg")),
  lit([")"], "punct", tr.pop("cmd")),
  lit(["{", "}", "[", "]", ";"], "punct"),
  balanced("$ENV{", "}", "var"),
  balanced("$CACHE{", "}", "var"),
  balanced("${", "}", "var"),
  prefixIdent("$", { emit: "var" }),
] as const;

const cmakeLang: LangSpec = {
  name: "cmake",
  group: "data",
  filenames: ["cmakelists.txt"],
  extensions: ["cmake"],
  tables: [
    {
      foldCase: true,
      groups: [
        [
          "kwd",
          "add_compile_definitions add_compile_options add_custom_command add_custom_target add_definitions add_dependencies add_executable add_library add_link_options add_subdirectory add_test block break cmake_minimum_required cmake_policy configure_file continue else elseif endblock endforeach endfunction endif endmacro endwhile execute_process fetchcontent_declare fetchcontent_makeavailable file find_library find_package find_path find_program foreach function get_property if include include_directories install list macro mark_as_advanced math message option project return set set_property set_target_properties string target_compile_definitions target_compile_features target_compile_options target_include_directories target_link_directories target_link_libraries target_link_options target_sources unset while",
        ],
      ],
    },
    {
      groups: [
        [
          "const",
          "ON OFF TRUE FALSE YES NO NOTFOUND PUBLIC PRIVATE INTERFACE STATIC SHARED MODULE OBJECT IMPORTED REQUIRED QUIET CONFIG",
        ],
      ],
    },
  ],
  modes: [
    {
      name: "cmd",
      skipSpaces: true,
      rules: [
        ...cmakeShared,
        bareword(" \t\r\n(){}[];#\"$", { table: 0, callParenSpaces: true }),
      ],
    },
    {
      name: "arg",
      skipSpaces: true,
      rules: [
        ...cmakeShared,
        bareword(" \t\r\n(){}[];#\"$", { table: 1, strictNum: true }),
      ],
    },
  ],
};

export default cmakeLang;
