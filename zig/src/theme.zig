const token = @import("token.zig");

pub const ColorScheme = enum {
    light,
    dark,

    pub fn asStr(self: ColorScheme) []const u8 {
        return switch (self) {
            .light => "light",
            .dark => "dark",
        };
    }
};

pub const Rgb = struct {
    r: u8,
    g: u8,
    b: u8,
};

pub const Color = struct {
    hex: []const u8,
    rgb: ?Rgb,

    pub const empty: Color = .{ .hex = "", .rgb = null };

    pub fn init(hex: []const u8) Color {
        return .{ .hex = hex, .rgb = parseHexRgb(hex) };
    }

    pub fn isEmpty(self: Color) bool {
        return self.hex.len == 0;
    }
};

pub const FontStyle = packed struct(u8) {
    bold: bool = false,
    italic: bool = false,
    underline: bool = false,
    _pad: u5 = 0,

    pub const none: FontStyle = .{};

    pub fn isEmpty(self: FontStyle) bool {
        return !self.bold and !self.italic and !self.underline;
    }

    pub fn fromBits(bits: u8) FontStyle {
        return .{
            .bold = (bits & 1) != 0,
            .italic = (bits & 2) != 0,
            .underline = (bits & 4) != 0,
        };
    }
};

pub const Palette = [token.kind_count]Color;
pub const StylePalette = [token.kind_count]FontStyle;

pub const Theme = struct {
    name: []const u8,
    scheme: ColorScheme,
    bg: Color,
    fg: Color,
    numbers: Color,
    tokens: Palette,
    styles: StylePalette = @splat(FontStyle.none),

    pub fn withToken(self: Theme, kind: token.TokenKind, hex: []const u8) Theme {
        var copy = self;
        if (kind != .plain) {
            copy.tokens[kind.index()] = Color.init(hex);
        }
        return copy;
    }

    pub fn withStyle(self: Theme, kind: token.TokenKind, style: FontStyle) Theme {
        var copy = self;
        if (kind != .plain) {
            copy.styles[kind.index()] = style;
        }
        return copy;
    }
};

fn parseHexNibble(c: u8) ?u8 {
    return switch (c) {
        '0'...'9' => c - '0',
        'a'...'f' => c - 'a' + 10,
        'A'...'F' => c - 'A' + 10,
        else => null,
    };
}

fn parseHexByte(hi: u8, lo: u8) ?u8 {
    const a = parseHexNibble(hi) orelse return null;
    const b = parseHexNibble(lo) orelse return null;
    return (a << 4) | b;
}

pub fn parseHexRgb(color: []const u8) ?Rgb {
    if (color.len == 0 or color[0] != '#') return null;
    const hex_len = color.len - 1;
    switch (hex_len) {
        3, 4 => {
            const r0 = parseHexNibble(color[1]) orelse return null;
            const g0 = parseHexNibble(color[2]) orelse return null;
            const b0 = parseHexNibble(color[3]) orelse return null;
            return .{ .r = r0 * 17, .g = g0 * 17, .b = b0 * 17 };
        },
        6, 8 => {
            const r = parseHexByte(color[1], color[2]) orelse return null;
            const g = parseHexByte(color[3], color[4]) orelse return null;
            const b = parseHexByte(color[5], color[6]) orelse return null;
            return .{ .r = r, .g = g, .b = b };
        },
        else => return null,
    }
}
