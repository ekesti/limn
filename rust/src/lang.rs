//! Built-in language grammars for limn.
//!
//! Each language grammar initializes lazily via [`std::sync::OnceLock`] and is
//! gated behind modular Cargo features (`lang-clike`, `lang-js`,
//! `lang-scripting`, `lang-data`, `lang-markup`, `lang-shell`).

use std::sync::OnceLock;

use crate::Registry;

#[cfg(feature = "lang-clike")]
mod clike;
#[cfg(any(
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-js",
    feature = "lang-scripting"
))]
mod code;
#[cfg(feature = "lang-data")]
mod data;
#[cfg(feature = "lang-js")]
mod js;
#[cfg(feature = "lang-markup")]
mod markup;
#[cfg(feature = "lang-scripting")]
mod scripting;
#[cfg(feature = "lang-shell")]
mod shell;
#[cfg(any(
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-scripting"
))]
mod specs_gen;

#[cfg(feature = "lang-clike")]
pub use clike::{
    c, cpp, cs, dart, gleam, glsl, go, groovy, java, kt, php, rs, scala, solidity, sql, swift,
    wgsl, zig,
};
#[cfg(feature = "lang-data")]
pub use data::{cmake, graphql, hcl, ini, json, nginx, prisma, proto, toml, yaml};
#[cfg(feature = "lang-js")]
pub use js::{js, jsx, ts, tsx};
#[cfg(feature = "lang-markup")]
pub use markup::{astro, css, html, markdown, mermaid, scss, svelte, tex, typst, vue, xml};
#[cfg(feature = "lang-scripting")]
pub use scripting::{lua, nix, python, r, ruby};
#[cfg(feature = "lang-shell")]
pub use shell::{asm, bash, bat, diff, docker, http, log, make, plain, powershell, regex};

static ALL_REG: OnceLock<Registry> = OnceLock::new();

/// Returns an immutable [`Registry`] containing every enabled built-in language
/// and alias.
#[must_use]
pub fn all() -> &'static Registry {
    ALL_REG.get_or_init(|| {
        #[allow(unused_mut)]
        let mut grammars = Vec::with_capacity(59);

        #[cfg(feature = "lang-markup")]
        {
            grammars.push(astro().clone());
            grammars.push(css().clone());
            grammars.push(html().clone());
            grammars.push(markdown().clone());
            grammars.push(mermaid().clone());
            grammars.push(scss().clone());
            grammars.push(svelte().clone());
            grammars.push(tex().clone());
            grammars.push(typst().clone());
            grammars.push(vue().clone());
            grammars.push(xml().clone());
        }
        #[cfg(feature = "lang-shell")]
        {
            grammars.push(asm().clone());
            grammars.push(bash().clone());
            grammars.push(bat().clone());
            grammars.push(diff().clone());
            grammars.push(docker().clone());
            grammars.push(http().clone());
            grammars.push(log().clone());
            grammars.push(make().clone());
            grammars.push(plain().clone());
            grammars.push(powershell().clone());
            grammars.push(regex().clone());
        }
        #[cfg(feature = "lang-clike")]
        {
            grammars.push(c().clone());
            grammars.push(cpp().clone());
            grammars.push(cs().clone());
            grammars.push(dart().clone());
            grammars.push(gleam().clone());
            grammars.push(glsl().clone());
            grammars.push(go().clone());
            grammars.push(groovy().clone());
            grammars.push(java().clone());
            grammars.push(kt().clone());
            grammars.push(php().clone());
            grammars.push(rs().clone());
            grammars.push(scala().clone());
            grammars.push(solidity().clone());
            grammars.push(sql().clone());
            grammars.push(swift().clone());
            grammars.push(wgsl().clone());
            grammars.push(zig().clone());
        }
        #[cfg(feature = "lang-data")]
        {
            grammars.push(cmake().clone());
            grammars.push(graphql().clone());
            grammars.push(hcl().clone());
            grammars.push(ini().clone());
            grammars.push(json().clone());
            grammars.push(nginx().clone());
            grammars.push(prisma().clone());
            grammars.push(proto().clone());
            grammars.push(toml().clone());
            grammars.push(yaml().clone());
        }
        #[cfg(feature = "lang-js")]
        {
            grammars.push(js().clone());
            grammars.push(jsx().clone());
            grammars.push(ts().clone());
            grammars.push(tsx().clone());
        }
        #[cfg(feature = "lang-scripting")]
        {
            grammars.push(lua().clone());
            grammars.push(nix().clone());
            grammars.push(python().clone());
            grammars.push(r().clone());
            grammars.push(ruby().clone());
        }

        Registry::new(grammars)
    })
}

/// Returns sorted canonical names of all enabled built-in languages.
#[must_use]
pub fn names() -> Vec<&'static str> {
    all().names()
}
