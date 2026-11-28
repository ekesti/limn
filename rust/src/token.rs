use core::fmt;

/// Identifies the semantic category of a highlighted token.
#[repr(u8)]
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum TokenKind {
    #[default]
    Plain = 0,
    Keyword = 1,
    Type = 2,
    Constant = 3,
    Number = 4,
    String = 5,
    Escape = 6,
    Comment = 7,
    Func = 8,
    Variable = 9,
    Property = 10,
    Operator = 11,
    Punctuation = 12,
    Section = 13,
    Inserted = 14,
    Deleted = 15,
    Error = 16,
}

/// Total number of built-in [`TokenKind`] variants.
pub const KIND_COUNT: usize = 17;

const KIND_NAMES: [&str; KIND_COUNT] = [
    "plain", "kwd", "type", "const", "num", "str", "esc", "cmnt", "func", "var", "prop", "oper",
    "punct", "section", "ins", "del", "err",
];

impl TokenKind {
    /// Returns the short lowercase name of the token kind (e.g. `"kwd"`,
    /// `"str"`).
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        KIND_NAMES[self as usize]
    }

    /// Returns the array index of this token kind (`0..KIND_COUNT`).
    #[must_use]
    pub const fn index(self) -> usize {
        self as usize
    }

    /// Returns an iterator over all non-`Plain` token kinds in canonical order.
    pub fn all_semantic() -> impl Iterator<Item = Self> {
        [
            Self::Keyword,
            Self::Type,
            Self::Constant,
            Self::Number,
            Self::String,
            Self::Escape,
            Self::Comment,
            Self::Func,
            Self::Variable,
            Self::Property,
            Self::Operator,
            Self::Punctuation,
            Self::Section,
            Self::Inserted,
            Self::Deleted,
            Self::Error,
        ]
        .into_iter()
    }
}

impl fmt::Display for TokenKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// A contiguous UTF-8 byte span `[start, end)` paired with a [`TokenKind`].
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub struct Token {
    pub start: u32,
    pub end: u32,
    pub kind: TokenKind,
}

impl Token {
    /// Creates a new token span.
    #[must_use]
    pub const fn new(start: u32, end: u32, kind: TokenKind) -> Self {
        Self { start, end, kind }
    }

    /// Returns the byte slice of `src` covered by this token without
    /// allocation.
    #[must_use]
    pub fn text<'a>(&self, src: &'a str) -> &'a str {
        &src[self.start as usize..self.end as usize]
    }

    /// Returns the byte length of this token.
    #[must_use]
    pub const fn len(&self) -> usize {
        (self.end - self.start) as usize
    }

    /// Returns `true` if the token has zero byte length.
    #[must_use]
    pub const fn is_empty(&self) -> bool {
        self.start >= self.end
    }

    /// Returns `(start, end)` as `usize` byte offsets.
    #[must_use]
    pub const fn span(&self) -> (usize, usize) {
        (self.start as usize, self.end as usize)
    }
}

/// Groups tokens by `'\n'` line boundaries, splitting tokens that span newlines
/// and omitting the `'\n'` bytes while preserving exact UTF-8 byte offsets into
/// `src`.
#[must_use]
pub fn split_lines(src: &str, tokens: &[Token]) -> Vec<Vec<Token>> {
    if src.is_empty() {
        return Vec::new();
    }
    let bytes = src.as_bytes();
    let mut lines: Vec<Vec<Token>> = Vec::with_capacity(8);
    lines.push(Vec::new());

    for &tok in tokens {
        let mut cur = (tok.start as usize).min(bytes.len());
        let end = (tok.end as usize).min(bytes.len());
        while cur < end {
            let mut rel = None;
            for (idx, &b) in bytes[cur..end].iter().enumerate() {
                if b == b'\n' {
                    rel = Some(cur + idx);
                    break;
                }
            }
            let Some(nl) = rel else {
                if let Some(last) = lines.last_mut() {
                    last.push(Token::new(cur as u32, end as u32, tok.kind));
                }
                break;
            };
            if nl > cur
                && let Some(last) = lines.last_mut()
            {
                last.push(Token::new(cur as u32, nl as u32, tok.kind));
            }
            lines.push(Vec::new());
            cur = nl + 1;
        }
    }
    lines
}
