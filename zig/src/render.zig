const html_mod = @import("render/html.zig");
const ansi_mod = @import("render/ansi.zig");

pub const HtmlWrapper = html_mod.HtmlWrapper;
pub const HtmlOptions = html_mod.HtmlOptions;
pub const HtmlRenderer = html_mod.HtmlRenderer;
pub const appendCss = html_mod.appendCss;
pub const css = html_mod.css;
pub const appendCssVars = html_mod.appendCssVars;
pub const cssVars = html_mod.cssVars;
pub const appendCssVarRules = html_mod.appendCssVarRules;
pub const cssVarRules = html_mod.cssVarRules;

pub const AnsiOptions = ansi_mod.AnsiOptions;
pub const AnsiRenderer = ansi_mod.AnsiRenderer;
