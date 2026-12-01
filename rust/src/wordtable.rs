use crate::TokenKind;

/// Associates a whitespace-separated list of words with a [`TokenKind`].
#[derive(Copy, Clone, Debug)]
pub(crate) struct WordGroup<'a> {
    pub(crate) kind: TokenKind,
    pub(crate) words: &'a str,
}

#[derive(Copy, Clone, Debug, Default)]
struct WordSlot {
    tag: u32,
    off: u16,
    kind: TokenKind,
}

/// Compact open-addressed lookup table for keywords, types, and constants.
#[derive(Clone, Debug)]
pub(crate) struct WordTable {
    blob: Box<str>,
    slots: Box<[WordSlot]>,
    len_mask: [u32; 256],
    max_len: usize,
    min_first: u8,
    max_first: u8,
    fold_case: bool,
}

impl WordTable {
    /// Compiles `groups` into an open-addressed lookup table.
    /// Later groups override earlier ones if the same word appears multiple
    /// times.
    #[must_use]
    pub(crate) fn new(fold_case: bool, groups: &[WordGroup<'_>]) -> Self {
        let mut entries: Vec<(String, TokenKind)> = Vec::new();
        for g in groups {
            if g.kind == TokenKind::Plain || g.words.is_empty() {
                continue;
            }
            for raw in g.words.split_ascii_whitespace() {
                let word = if fold_case {
                    raw.to_ascii_lowercase()
                } else {
                    raw.to_owned()
                };
                if let Some((_, kind)) = entries.iter_mut().find(|(w, _)| *w == word) {
                    *kind = g.kind;
                } else {
                    entries.push((word, g.kind));
                }
            }
        }

        if entries.is_empty() {
            return Self {
                blob: Box::from(""),
                slots: Box::default(),
                len_mask: [0; 256],
                max_len: 0,
                min_first: u8::MAX,
                max_first: 0,
                fold_case,
            };
        }

        let mut size = 16usize;
        while size < entries.len() * 5 / 2 {
            size <<= 1;
        }

        let mut sb = String::new();
        let mut slots = vec![WordSlot::default(); size];
        let mask = (size - 1) as u32;
        let mut len_mask = [0u32; 256];
        let mut max_len = 0usize;
        let mut min_first = u8::MAX;
        let mut max_first = 0u8;

        for (word, kind) in &entries {
            let bytes = word.as_bytes();
            if bytes.len() > 255 || sb.len() + bytes.len() > 65535 {
                continue;
            }
            let off = sb.len() as u16;
            sb.push_str(word);
            let n = bytes.len();
            if n > max_len {
                max_len = n;
            }
            let c0 = bytes[0];
            let bit = if n < 32 { 1u32 << n } else { 1u32 };
            len_mask[c0 as usize] |= bit;
            min_first = min_first.min(c0);
            max_first = max_first.max(c0);
            if fold_case && c0.is_ascii_lowercase() {
                let up = c0.to_ascii_uppercase();
                len_mask[up as usize] |= bit;
                min_first = min_first.min(up);
                max_first = max_first.max(up);
            }

            let tag = word_tag(bytes, false);
            let mut idx = mix_word_tag(tag) & mask;
            while slots[idx as usize].tag != 0 {
                idx = (idx + 1) & mask;
            }
            slots[idx as usize] = WordSlot {
                tag,
                off,
                kind: *kind,
            };
        }

        Self {
            blob: sb.into_boxed_str(),
            slots: slots.into_boxed_slice(),
            len_mask,
            max_len,
            min_first,
            max_first,
            fold_case,
        }
    }

    #[inline]
    pub(crate) const fn first_bounds(&self) -> (u8, u8) {
        (self.min_first, self.max_first)
    }

    #[inline]
    pub(crate) const fn has_first(&self, b: u8) -> bool {
        self.len_mask[b as usize] != 0
    }

    /// Returns the [`TokenKind`] for `bytes`, avoiding UTF-8 boundary slicing.
    #[inline]
    #[must_use]
    pub(crate) fn lookup_bytes(&self, bytes: &[u8]) -> TokenKind {
        let n = bytes.len();
        if n == 0
            || n > self.max_len
            || (n < 32 && (self.len_mask[bytes[0] as usize] & (1u32 << n)) == 0)
        {
            return TokenKind::Plain;
        }
        self.lookup_slow(bytes)
    }

    #[inline]
    fn lookup_slow(&self, bytes: &[u8]) -> TokenKind {
        let slots = &*self.slots;
        let n = bytes.len();
        let mask = slots.len() - 1;
        let tag = word_tag(bytes, self.fold_case);
        let blob = self.blob.as_bytes();
        let mut idx = (mix_word_tag(tag) as usize) & mask;
        loop {
            let s = slots[idx & mask];
            if s.tag == 0 {
                return TokenKind::Plain;
            }
            if s.tag == tag {
                if n <= 3 {
                    return s.kind;
                }
                let off = s.off as usize;
                let cand = &blob[off..off + n];
                let eq = if self.fold_case {
                    cand.eq_ignore_ascii_case(bytes)
                } else {
                    cand == bytes
                };
                if eq {
                    return s.kind;
                }
            }
            idx = (idx + 1) & mask;
        }
    }
}

#[inline]
const fn word_tag(bytes: &[u8], fold: bool) -> u32 {
    let n = bytes.len();
    let mut c0 = bytes[0];
    let mut cm = bytes[n >> 1];
    let mut cl = bytes[n - 1];
    if fold {
        c0 = c0.to_ascii_lowercase();
        cm = cm.to_ascii_lowercase();
        cl = cl.to_ascii_lowercase();
    }
    (c0 as u32) | ((cm as u32) << 8) | ((cl as u32) << 16) | ((n as u32) << 24)
}

#[inline]
const fn mix_word_tag(mut h: u32) -> u32 {
    h ^= h >> 16;
    h = h.wrapping_mul(0x7feb_352d);
    h ^= h >> 15;
    h
}
