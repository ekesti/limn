//! Built-in color palettes for limn.
//!
//! Themes are stored as compile-time static structs with fixed-size `Palette`
//! arrays and pre-parsed RGB values so both HTML and ANSI renderers operate
//! without allocations.

mod generated;

pub use generated::*;

use crate::KIND_COUNT;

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
/// RGB.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub struct Color {
    pub hex: &'static str,
    pub rgb: Option<Rgb>,
}

impl Color {
    /// An empty/unset color slot.
    pub const EMPTY: Self = Self { hex: "", rgb: None };

    /// Creates a [`Color`] from a pre-validated `#rrggbb` string and RGB tuple.
    #[must_use]
    pub const fn from_rgb(hex: &'static str, r: u8, g: u8, b: u8) -> Self {
        Self {
            hex,
            rgb: Some(Rgb::new(r, g, b)),
        }
    }

    /// Creates a [`Color`] by parsing a `#rgb` or `#rrggbb` hex literal at
    /// compile time or runtime.
    #[must_use]
    pub const fn new(hex: &'static str) -> Self {
        Self {
            hex,
            rgb: parse_hex_rgb(hex),
        }
    }

    /// Returns `true` if this color slot has no hex string.
    #[must_use]
    pub const fn is_empty(self) -> bool {
        self.hex.is_empty()
    }
}

/// Maps each [`crate::TokenKind`] index directly to a [`Color`].
pub type Palette = [Color; KIND_COUNT];

/// Syntax highlighting color palette.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct Theme {
    pub name: &'static str,
    pub scheme: ColorScheme,
    pub bg: Color,
    pub fg: Color,
    pub numbers: Color,
    pub tokens: Palette,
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
