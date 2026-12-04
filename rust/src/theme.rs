//! Built-in and customizable color palettes for limn.
//!
//! Built-in themes are stored as compile-time static structs with fixed-size
//! `Palette` arrays and pre-parsed RGB values so both HTML and ANSI renderers
//! operate without allocations. Custom themes can also be constructed at
//! runtime using [`Color::owned`] and [`Theme`] builder methods.

use std::borrow::Cow;
use std::ops::{BitOr, BitOrAssign};

pub use crate::generated::themes::*;
use crate::{KIND_COUNT, TokenKind};

/// Indicates whether a [`Theme`] targets light or dark backgrounds.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum ColorScheme {
    Light,
    Dark,
}

impl ColorScheme {
    /// Returns the CSS `color-scheme` keyword (`"light"` or `"dark"`).
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }
}

/// A 24-bit RGB color value.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub struct Rgb {
    pub r: u8,
    pub g: u8,
    pub b: u8,
}

impl Rgb {
    /// Creates an RGB color from its components.
    #[must_use]
    pub const fn new(r: u8, g: u8, b: u8) -> Self {
        Self { r, g, b }
    }
}

/// A theme color slot holding a hex CSS string and optional pre-parsed 24-bit
/// RGB. Supports both compile-time `'static` literals ([`Color::new`]) and
/// runtime-owned strings ([`Color::owned`]).
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Color {
    pub hex: Cow<'static, str>,
    pub rgb: Option<Rgb>,
}

impl Color {
    /// An empty/unset color slot.
    pub const EMPTY: Self = Self {
        hex: Cow::Borrowed(""),
        rgb: None,
    };

    /// Creates a [`Color`] by parsing a `#rgb` or `#rrggbb` static hex literal
    /// at compile time or runtime.
    #[must_use]
    pub const fn new(hex: &'static str) -> Self {
        Self {
            hex: Cow::Borrowed(hex),
            rgb: parse_hex_rgb(hex),
        }
    }

    /// Creates a [`Color`] from a runtime string (e.g. loaded from JSON/TOML),
    /// parsing 24-bit RGB when valid hex.
    #[must_use]
    pub fn owned(hex: impl Into<String>) -> Self {
        let hex = hex.into();
        let rgb = parse_hex_rgb(&hex);
        Self {
            hex: Cow::Owned(hex),
            rgb,
        }
    }

    /// Returns the underlying CSS color string.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.hex
    }

    /// Returns `true` if this color slot has no hex string.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.hex.is_empty()
    }
}

/// Bitmask of font style modifiers applied to a token kind.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub struct FontStyle(u8);

impl FontStyle {
    /// No font style modifiers.
    pub const NONE: Self = Self(0);
    /// Bold text (`font-weight: bold` / ANSI SGR `1`).
    pub const BOLD: Self = Self(1 << 0);
    /// Italic text (`font-style: italic` / ANSI SGR `3`).
    pub const ITALIC: Self = Self(1 << 1);
    /// Underlined text (`text-decoration: underline` / ANSI SGR `4`).
    pub const UNDERLINE: Self = Self(1 << 2);

    /// Combines two font styles at compile time or runtime.
    #[must_use]
    pub const fn union(self, other: Self) -> Self {
        Self(self.0 | other.0)
    }

    /// Returns `true` when no modifiers are set.
    #[must_use]
    pub const fn is_empty(self) -> bool {
        self.0 == 0
    }

    /// Returns `true` when [`Self::BOLD`] is set.
    #[must_use]
    pub const fn is_bold(self) -> bool {
        (self.0 & Self::BOLD.0) != 0
    }

    /// Returns `true` when [`Self::ITALIC`] is set.
    #[must_use]
    pub const fn is_italic(self) -> bool {
        (self.0 & Self::ITALIC.0) != 0
    }

    /// Returns `true` when [`Self::UNDERLINE`] is set.
    #[must_use]
    pub const fn is_underline(self) -> bool {
        (self.0 & Self::UNDERLINE.0) != 0
    }

    /// Returns the raw modifier bitmask (`1=bold, 2=italic, 4=underline`).
    #[must_use]
    pub const fn bits(self) -> u8 {
        self.0
    }

    /// Constructs a [`FontStyle`] from raw modifier bits (`1=bold, 2=italic,
    /// 4=underline`).
    #[must_use]
    pub const fn from_bits(bits: u8) -> Self {
        Self(bits & 0b111)
    }
}

impl BitOr for FontStyle {
    type Output = Self;

    fn bitor(self, rhs: Self) -> Self::Output {
        self.union(rhs)
    }
}

impl BitOrAssign for FontStyle {
    fn bitor_assign(&mut self, rhs: Self) {
        self.0 |= rhs.0;
    }
}

/// Maps each [`crate::TokenKind`] index directly to a [`Color`].
pub type Palette = [Color; KIND_COUNT];

/// Maps each [`crate::TokenKind`] index directly to a [`FontStyle`].
pub type StylePalette = [FontStyle; KIND_COUNT];

/// Syntax highlighting color palette and per-token font styles.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Theme {
    pub name: Cow<'static, str>,
    pub scheme: ColorScheme,
    pub bg: Color,
    pub fg: Color,
    pub numbers: Color,
    pub tokens: Palette,
    pub styles: StylePalette,
}

impl Theme {
    /// Returns a copy of this theme with a new name.
    #[must_use]
    pub fn with_name(mut self, name: impl Into<Cow<'static, str>>) -> Self {
        self.name = name.into();
        self
    }

    /// Returns a copy of this theme with `kind` set to `color`.
    #[must_use]
    pub fn with_token(mut self, kind: TokenKind, color: Color) -> Self {
        self.set_token(kind, color);
        self
    }

    /// Updates the color slot for `kind` in place.
    pub fn set_token(&mut self, kind: TokenKind, color: Color) {
        if kind != TokenKind::Plain {
            self.tokens[kind.index()] = color;
        }
    }

    /// Returns a copy of this theme with `kind`'s font style set to `style`.
    #[must_use]
    pub fn with_style(mut self, kind: TokenKind, style: FontStyle) -> Self {
        self.set_style(kind, style);
        self
    }

    /// Updates the font style slot for `kind` in place.
    pub fn set_style(&mut self, kind: TokenKind, style: FontStyle) {
        if kind != TokenKind::Plain {
            self.styles[kind.index()] = style;
        }
    }
}

const fn parse_hex_nibble(c: u8) -> Option<u8> {
    match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        b'A'..=b'F' => Some(c - b'A' + 10),
        _ => None,
    }
}

const fn parse_hex_byte(hi: u8, lo: u8) -> Option<u8> {
    let Some(a) = parse_hex_nibble(hi) else {
        return None;
    };
    let Some(b) = parse_hex_nibble(lo) else {
        return None;
    };
    Some((a << 4) | b)
}

/// Parses a `#rgb`, `#rgba`, `#rrggbb`, or `#rrggbbaa` color string into 24-bit
/// [`Rgb`].
#[must_use]
pub const fn parse_hex_rgb(color: &str) -> Option<Rgb> {
    let bytes = color.as_bytes();
    if bytes.is_empty() || bytes[0] != b'#' {
        return None;
    }
    let hex_len = bytes.len() - 1;
    match hex_len {
        3 | 4 => {
            let Some(r0) = parse_hex_nibble(bytes[1]) else {
                return None;
            };
            let Some(g0) = parse_hex_nibble(bytes[2]) else {
                return None;
            };
            let Some(b0) = parse_hex_nibble(bytes[3]) else {
                return None;
            };
            Some(Rgb::new(r0 * 17, g0 * 17, b0 * 17))
        }
        6 | 8 => {
            let Some(r) = parse_hex_byte(bytes[1], bytes[2]) else {
                return None;
            };
            let Some(g) = parse_hex_byte(bytes[3], bytes[4]) else {
                return None;
            };
            let Some(b) = parse_hex_byte(bytes[5], bytes[6]) else {
                return None;
            };
            Some(Rgb::new(r, g, b))
        }
        _ => None,
    }
}

/// Returns all built-in theme names in sorted order.
#[must_use]
pub const fn names() -> &'static [&'static str] {
    NAMES
}
