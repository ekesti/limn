//! Minimal binary stdin/stdout adapter invoked by `tools/verify.ts`
//! to verify Rust against the shared fixture suite.

use std::io::{self, BufReader, BufWriter, Read, Write};

use limn::render::{AnsiOptions, AnsiRenderer, HtmlOptions, HtmlRenderer, HtmlWrapper};
use limn::{detect, lang, render, theme};

const OP_LANG_NAMES: u8 = 1;
const OP_TOKENIZE: u8 = 2;
const OP_DETECT: u8 = 3;
const OP_RENDER_HTML: u8 = 4;
const OP_RENDER_ANSI: u8 = 5;
const OP_RENDER_CSS: u8 = 6;

fn read_u8(r: &mut impl Read) -> io::Result<Option<u8>> {
    let mut b = [0u8; 1];
    match r.read_exact(&mut b) {
        Ok(()) => Ok(Some(b[0])),
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => Ok(None),
        Err(e) => Err(e),
    }
}

fn read_byte(r: &mut impl Read) -> io::Result<u8> {
    let mut b = [0u8; 1];
    r.read_exact(&mut b)?;
    Ok(b[0])
}

fn read_u32(r: &mut impl Read) -> io::Result<u32> {
    let mut b = [0u8; 4];
    r.read_exact(&mut b)?;
    Ok(u32::from_le_bytes(b))
}

fn read_str(r: &mut impl Read) -> io::Result<String> {
    let n = read_u32(r)? as usize;
    let mut buf = vec![0u8; n];
    r.read_exact(&mut buf)?;
    String::from_utf8(buf).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

fn write_u32(w: &mut impl Write, v: u32) -> io::Result<()> {
    w.write_all(&v.to_le_bytes())
}

fn write_str(w: &mut impl Write, s: &str) -> io::Result<()> {
    write_u32(w, u32::try_from(s.len()).expect("string too large"))?;
    w.write_all(s.as_bytes())
}

fn lookup_theme(name: &str) -> Option<&'static theme::Theme> {
    if name.is_empty() {
        None
    } else {
        Some(theme::by_name(name).unwrap_or_else(|| panic!("unknown theme {name}")))
    }
}

fn run() -> io::Result<()> {
    let mut r = BufReader::with_capacity(64 * 1024, io::stdin().lock());
    let mut w = BufWriter::with_capacity(64 * 1024, io::stdout().lock());
    let reg = lang::all();

    while let Some(op) = read_u8(&mut r)? {
        match op {
            OP_LANG_NAMES => {
                let names = reg.names();
                write_u32(&mut w, u32::try_from(names.len()).expect("too many langs"))?;
                for name in names {
                    write_str(&mut w, name)?;
                }
            }
            OP_TOKENIZE => {
                let lang_name = read_str(&mut r)?;
                let src = read_str(&mut r)?;
                let toks = reg.tokenize(&src, &lang_name);
                write_u32(&mut w, u32::try_from(toks.len()).expect("too many tokens"))?;
                let mut rec = [0u8; 9];
                for tok in toks {
                    rec[0..4].copy_from_slice(&tok.start.to_le_bytes());
                    rec[4..8].copy_from_slice(&tok.end.to_le_bytes());
                    rec[8] = tok.kind as u8;
                    w.write_all(&rec)?;
                }
            }
            OP_DETECT => {
                let src = read_str(&mut r)?;
                write_str(&mut w, detect(&src))?;
            }
            OP_RENDER_HTML => {
                let lang_name = read_str(&mut r)?;
                let src = read_str(&mut r)?;
                let theme_name = read_str(&mut r)?;
                let class_prefix = read_str(&mut r)?;
                let wrapper = match read_byte(&mut r)? {
                    0 => HtmlWrapper::Pre,
                    1 => HtmlWrapper::Code,
                    2 => HtmlWrapper::None,
                    other => panic!("unknown wrapper {other}"),
                };
                let flags = read_byte(&mut r)?;
                let hr = HtmlRenderer::new(HtmlOptions {
                    theme: lookup_theme(&theme_name),
                    classes: (flags & 1) != 0,
                    class_prefix: &class_prefix,
                    wrapper,
                    line_numbers: (flags & 2) != 0,
                });
                let out = hr.highlight(reg, &src, &lang_name);
                write_str(&mut w, &out)?;
            }
            OP_RENDER_ANSI => {
                let lang_name = read_str(&mut r)?;
                let src = read_str(&mut r)?;
                let theme_name = read_str(&mut r)?;
                let italic_comments = read_byte(&mut r)? != 0;
                let ar = AnsiRenderer::new(AnsiOptions {
                    theme: lookup_theme(&theme_name),
                    italic_comments,
                });
                let out = ar.highlight(reg, &src, &lang_name);
                write_str(&mut w, &out)?;
            }
            OP_RENDER_CSS => {
                let theme_name = read_str(&mut r)?;
                let class_prefix = read_str(&mut r)?;
                let vars = read_byte(&mut r)? != 0;
                let th = lookup_theme(&theme_name).expect("css op requires theme");
                let out = if vars {
                    render::css_vars(th, &class_prefix)
                } else {
                    render::css(th, &class_prefix)
                };
                write_str(&mut w, &out)?;
            }
            other => panic!("unknown opcode {other}"),
        }
    }
    w.flush()
}

fn main() {
    if let Err(e) = run() {
        eprintln!("parity: {e}");
        std::process::exit(1);
    }
}
