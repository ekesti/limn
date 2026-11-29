const html_mod = @import("render/html.zig");
const ansi_mod = @import("render/ansi.zig");

pub const HtmlOptions = html_mod.HtmlOptions;
pub const appendHtml = html_mod.appendHtml;
pub const html = html_mod.html;
pub const htmlTokens = html_mod.htmlTokens;
pub const appendCss = html_mod.appendCss;
pub const css = html_mod.css;
pub const appendCssVars = html_mod.appendCssVars;
pub const cssVars = html_mod.cssVars;
pub const appendAnsi = ansi_mod.appendAnsi;
pub const ansi = ansi_mod.ansi;
pub const ansiTokens = ansi_mod.ansiTokens;
