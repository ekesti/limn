#include "limn.h"

#include <assert.h>
#include <stdio.h>
#include <string.h>

typedef struct stop_ctx {
  size_t count;
  size_t limit;
} stop_ctx;

static bool count_cb(const limn_token *tok, void *userdata) {
  stop_ctx *ctx = (stop_ctx *)userdata;
  assert(tok != NULL);
  assert(tok->end > tok->start);
  ctx->count++;
  return ctx->limit == 0 || ctx->count < ctx->limit;
}

int main(void) {
  assert(sizeof(limn_token) == 12);
  assert(strcmp(limn_kind_name(LIMN_TOK_PLAIN), "plain") == 0);
  assert(strcmp(limn_kind_name(LIMN_TOK_KEYWORD), "kwd") == 0);
  assert(strcmp(limn_kind_name(LIMN_TOK_ERROR), "err") == 0);
  assert(limn_kind_name(LIMN_TOK_KIND_COUNT) == NULL);

  size_t lang_count = limn_lang_count();
  assert(lang_count > 0);
  assert(limn_lang_name(0) != NULL);
  assert(limn_lang_name(lang_count - 1) != NULL);
  assert(limn_lang_name(lang_count) == NULL);
  assert(limn_has_lang("go", 2));
  assert(limn_has_lang("GOLANG", 6));
  assert(!limn_has_lang("no-such-lang", 12));

  size_t theme_count = limn_theme_count();
  assert(theme_count > 0);
  assert(limn_theme_name(0) != NULL);
  assert(limn_theme_name(theme_count - 1) != NULL);
  assert(limn_theme_name(theme_count) == NULL);
  assert(limn_has_theme("tokyo-night", 11));
  assert(limn_has_theme("  TOKYO-NIGHT ", 14));
  assert(limn_has_theme("undefined-theme", 15));
  assert(!limn_has_theme("missing", 7));

  const char *go_src = "package main\nimport \"fmt\"\nfunc main() { fmt.Println(\"hi\") }\n";
  size_t det_len = 0;
  const char *det = limn_detect(go_src, strlen(go_src), &det_len);
  assert(det != NULL);
  assert(det_len == 2);
  assert(strcmp(det, "go") == 0);

  det = limn_detect("", 0, &det_len);
  assert(det != NULL);
  assert(det_len == 5);
  assert(strcmp(det, "plain") == 0);

  stop_ctx full = {0, 0};
  limn_each_token(go_src, strlen(go_src), "go", 2, count_cb, &full);
  assert(full.count > 2);

  stop_ctx early = {0, 2};
  limn_each_token(go_src, strlen(go_src), "go", 2, count_cb, &early);
  assert(early.count == 2);

  limn_tokens toks = limn_tokenize(go_src, strlen(go_src), "go", 2);
  assert(toks.ptr != NULL);
  assert(toks.len == full.count);
  assert(toks.ptr[0].kind == LIMN_TOK_KEYWORD);
  assert(toks.ptr[0].start == 0);
  assert(toks.ptr[0].end == 7);
  limn_tokens_free(toks);

  limn_tokens empty_toks = limn_tokenize("", 0, "go", 2);
  assert(empty_toks.ptr == NULL);
  assert(empty_toks.len == 0);
  limn_tokens_free(empty_toks);

  limn_tokens plain_toks = limn_tokenize("abc", 3, "nonexistent", 11);
  assert(plain_toks.len == 1);
  assert(plain_toks.ptr[0].kind == LIMN_TOK_PLAIN);
  assert(plain_toks.ptr[0].start == 0);
  assert(plain_toks.ptr[0].end == 3);
  limn_tokens_free(plain_toks);

  limn_string html_default = limn_render_html("x := 1", 6, NULL);
  assert(html_default.ptr != NULL);
  assert(strlen(html_default.ptr) == html_default.len);
  assert(strncmp(html_default.ptr, "<pre class=\"limn\"", 17) == 0);
  limn_string_free(html_default);

  limn_html_options opts = {0};
  opts.lang = "go";
  opts.lang_len = 2;
  opts.theme = "tokyo-night";
  opts.theme_len = 11;
  opts.wrapper = LIMN_HTML_CODE;
  limn_string html_inline = limn_render_html("x := 1", 6, &opts);
  assert(html_inline.ptr != NULL);
  assert(strncmp(html_inline.ptr, "<code ", 6) == 0);
  assert(strstr(html_inline.ptr, "#bb9af7") == NULL);
  assert(strstr(html_inline.ptr, "color:#ff9e64") != NULL);
  limn_string_free(html_inline);

  opts.theme = "unknown-theme";
  opts.theme_len = 13;
  limn_string bad_html = limn_render_html("x", 1, &opts);
  assert(bad_html.ptr == NULL);
  assert(bad_html.len == 0);
  limn_string_free(bad_html);

  const char *js_src = "const x = 1;";
  limn_string ansi = limn_render_ansi(js_src, strlen(js_src), "js", 2, "tokyo-night", 11);
  assert(ansi.ptr != NULL);
  assert(strstr(ansi.ptr, "\x1b[38;2;187;154;247mconst\x1b[0m") != NULL);
  limn_string_free(ansi);

  limn_string css = limn_render_css("tokyo-night", 11, NULL, 0);
  assert(css.ptr != NULL);
  assert(strstr(css.ptr, ".limn-kwd { color: #bb9af7; }") != NULL);
  limn_string_free(css);

  limn_string vars = limn_render_css_vars("github-light", 12, "sh", 2);
  assert(vars.ptr != NULL);
  assert(strstr(vars.ptr, "--sh-kwd: #cf222e;") != NULL);
  limn_string_free(vars);

  limn_string var_rules = limn_render_css_var_rules("sh", 2);
  assert(var_rules.ptr != NULL);
  assert(strstr(var_rules.ptr, ".sh-kwd { color: var(--sh-kwd); }") != NULL);
  assert(strstr(var_rules.ptr, ".sh-cmnt { color: var(--sh-cmnt); font-style: italic; }") != NULL);
  limn_string_free(var_rules);

  limn_custom_theme custom = {0};
  custom.scheme = "dark";
  custom.bg = "#101010";
  custom.fg = "#f0f0f0";
  custom.tokens[LIMN_TOK_KEYWORD] = "#ff00aa";
  custom.styles[LIMN_TOK_KEYWORD] = LIMN_STYLE_BOLD | LIMN_STYLE_UNDERLINE;
  custom.tokens[LIMN_TOK_COMMENT] = "#666666";

  limn_html_options custom_opts = {0};
  custom_opts.lang = "js";
  custom_opts.lang_len = 2;
  custom_opts.custom_theme = &custom;
  limn_string custom_html = limn_render_html("const x = 1; // hi", 18, &custom_opts);
  assert(custom_html.ptr != NULL);
  assert(strstr(custom_html.ptr, "color:#ff00aa;font-weight:bold;text-decoration:underline") != NULL);
  assert(strstr(custom_html.ptr, "color:#666666") != NULL);
  assert(strstr(custom_html.ptr, "font-style:italic") == NULL);
  limn_string_free(custom_html);

  limn_string custom_ansi = limn_render_ansi_custom("const x = 1;", 12, "js", 2, &custom);
  assert(custom_ansi.ptr != NULL);
  assert(strstr(custom_ansi.ptr, "\x1b[1;4;38;2;255;0;170mconst\x1b[0m") != NULL);
  limn_string_free(custom_ansi);

  printf("c_api_test passed\n");
  return 0;
}
