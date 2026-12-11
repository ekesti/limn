import {
  codeLang,
  cs,
  esc,
  ident,
  interp,
  p,
  rule,
  strSpec,
  words,
} from "../dsl/index.ts";

const gnBuiltins = words({
  func: "action action_foreach assert bundle_data config copy create_bundle declare_args defined executable filter_exclude filter_include foreach forward_variables_from generated_file get_label_info get_path_info get_target_outputs getenv group import loadable_module not_needed pool print process_file_template read_file rebase_path rust_library rust_proc_macro set_default_toolchain set_defaults shared_library source_set split_list static_library string_join string_replace string_split target template tool toolchain toolchain_args write_file",
});

export default codeLang({
  name: "gn",
  group: "shell",
  extensions: ["gn", "gni"],
  dotLeadingNumber: false,
  rules: [ident({ table: gnBuiltins, requireTableHit: true })],
  words: {
    keywords: "else if",
    constants: "true false",
  },
  comments: { line: "#" },
  strings: [
    strSpec('"')
      .escape(esc.backslash())
      .interp(interp.dollar("${"))
      .extraRules([
        rule(
          p
            .seq("$", "0", p.char(cs.of("xX")), p.span(cs.hex, { min: 2, max: 2 }))
            .emit("esc"),
        ),
      ]),
  ],
});
