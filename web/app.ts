import { detectIn } from "../js/src/detect.ts";
import { kindName, type Token, TokenKind, tokenize } from "../js/src/index.ts";
import { all as allGrammars, names as langNames } from "../js/src/lang.ts";
import { css as renderCss, HtmlRenderer } from "../js/src/render/index.ts";
import {
  byName as themeByName,
  githubLight,
  names as themeNames,
  type Theme,
  undefinedTheme,
} from "../js/src/theme.ts";
import { SAMPLES } from "./samples.ts";

const reg = allGrammars();
const htmlGrammar = reg.lookup("html");
const bareHtml = new HtmlRenderer({ classes: true, wrapper: "none" });
const allLangs = langNames();
const allThemes = themeNames()
  .map((n) => themeByName(n))
  .filter((t): t is Theme => t !== undefined);
const utf8Encoder = new TextEncoder();

const DEFAULT_DARK_THEME = "undefined-theme";
const DEFAULT_LIGHT_THEME = "github-light";
const MAX_INSPECT_TOKENS = 400;

const SWATCH_KINDS: readonly TokenKind[] = [
  TokenKind.Keyword,
  TokenKind.Func,
  TokenKind.String,
  TokenKind.Type,
];

const LEGEND_KINDS: readonly TokenKind[] = [
  TokenKind.Keyword,
  TokenKind.Func,
  TokenKind.String,
  TokenKind.Type,
  TokenKind.Number,
  TokenKind.Comment,
];

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

const brandMeta = getEl<HTMLSpanElement>("brand-meta");
const schemeToggleBtn = getEl<HTMLButtonElement>("scheme-toggle-btn");
const sampleBar = getEl<HTMLElement>("sample-bar");

const langTrigger = getEl<HTMLButtonElement>("lang-trigger");
const autoDot = getEl<HTMLSpanElement>("auto-dot");
const langTriggerLabel = getEl<HTMLSpanElement>("lang-trigger-label");
const langTriggerSep = getEl<HTMLSpanElement>("lang-trigger-sep");
const langTriggerChip = getEl<HTMLSpanElement>("lang-trigger-chip");
const langPopover = getEl<HTMLDivElement>("lang-popover");
const langSearch = getEl<HTMLInputElement>("lang-search");
const langQuick = getEl<HTMLDivElement>("lang-quick");
const langGrid = getEl<HTMLDivElement>("lang-grid");

const themeTrigger = getEl<HTMLButtonElement>("theme-trigger");
const themeTriggerDots = getEl<HTMLSpanElement>("theme-trigger-dots");
const themeTriggerLabel = getEl<HTMLSpanElement>("theme-trigger-label");
const themePopover = getEl<HTMLDivElement>("theme-popover");
const themeSearch = getEl<HTMLInputElement>("theme-search");
const themeList = getEl<HTMLDivElement>("theme-list");

const inspectBtn = getEl<HTMLButtonElement>("inspect-btn");
const copyHtmlBtn = getEl<HTMLButtonElement>("copy-html-btn");
const copyHtmlLabel = getEl<HTMLSpanElement>("copy-html-label");
const clearBtn = getEl<HTMLButtonElement>("clear-btn");

const gutter = getEl<HTMLDivElement>("gutter");
const editorStage = getEl<HTMLDivElement>("editor-stage");
const activeLineEl = getEl<HTMLDivElement>("active-line");
const highlightLayer = getEl<HTMLPreElement>("highlight-layer");
const codeInput = getEl<HTMLTextAreaElement>("code-input");

const inspectorPanel = getEl<HTMLElement>("inspector-panel");
const tabTokens = getEl<HTMLButtonElement>("tab-tokens");
const tabHtml = getEl<HTMLButtonElement>("tab-html");
const panelTokens = getEl<HTMLDivElement>("panel-tokens");
const panelHtml = getEl<HTMLDivElement>("panel-html");
const optPlainWrap = getEl<HTMLLabelElement>("opt-plain-wrap");
const optClassesWrap = getEl<HTMLLabelElement>("opt-classes-wrap");
const showPlainCheck = getEl<HTMLInputElement>("show-plain-check");
const htmlClassesCheck = getEl<HTMLInputElement>("html-classes-check");
const tokenList = getEl<HTMLDivElement>("token-list");
const htmlPreview = getEl<HTMLPreElement>("html-preview");

const themeStyleEl = document.createElement("style");
themeStyleEl.id = "limn-theme-css";
document.head.append(themeStyleEl);

const paletteLegend = getEl<HTMLDivElement>("palette-legend");
const statusTiming = getEl<HTMLDivElement>("status-timing");
const statusCounts = getEl<HTMLDivElement>("status-counts");
const statusCursor = getEl<HTMLSpanElement>("status-cursor");

let selectedLang = "auto";
let activeSampleId: string | null = SAMPLES[0]?.id ?? null;
let committedTheme: Theme = undefinedTheme;
let activeTheme: Theme = undefinedTheme;
let lastDarkThemeName = DEFAULT_DARK_THEME;
let lastLightThemeName = DEFAULT_LIGHT_THEME;
let activeTab: "tokens" | "html" = "tokens";
let lastTokens: readonly Token[] = [];
let lastResolvedLang = "plain";
let lastLineCount = 0;
let activeLineIndex = 0;
let copyResetTimer: number | undefined;

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replaceAll('"', "&quot;");
}

function escapeVisible(s: string): string {
  return s
    .replaceAll("\\", "\\\\")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
}

function formatMs(ms: number): string {
  if (ms < 0.01) return "<0.01 ms";
  if (ms < 10) return `${ms.toFixed(2)} ms`;
  return `${ms.toFixed(1)} ms`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function themeSwatchColors(theme: Theme, kinds: readonly TokenKind[]): string[] {
  return kinds.map((k) => theme.tokens[k] || theme.fg);
}

function applyThemeVisuals(theme: Theme): void {
  activeTheme = theme;
  const root = document.documentElement;
  root.dataset.scheme = theme.scheme;
  root.style.setProperty("--editor-bg", theme.bg);
  root.style.setProperty("--editor-fg", theme.fg);
  root.style.setProperty("--editor-gutter", theme.numbers);
  themeStyleEl.textContent = renderCss(theme);

  themeTriggerLabel.textContent = theme.name;
  themeTriggerDots.innerHTML = themeSwatchColors(theme, SWATCH_KINDS)
    .map((c) => `<span class="swatch-dot" style="background:${c}"></span>`)
    .join("");

  paletteLegend.innerHTML = LEGEND_KINDS.map((k) => {
    const col = theme.tokens[k] || theme.fg;
    const label = `${kindName(k)} ${col}`;
    return `<span class="palette-dot" style="background:${col}" title="${escapeAttr(label)}"></span>`;
  }).join("");
}

function commitTheme(theme: Theme): void {
  committedTheme = theme;
  if (theme.scheme === "dark") {
    lastDarkThemeName = theme.name;
  } else {
    lastLightThemeName = theme.name;
  }
  applyThemeVisuals(theme);
  try {
    localStorage.setItem("limn.playground.theme", theme.name);
  } catch {
    // Ignore restricted storage.
  }
}

function updateGutter(src: string): number {
  let lines = 1;
  for (let i = 0; i < src.length; i++) {
    if (src.charCodeAt(i) === 10) lines++;
  }
  if (lines !== lastLineCount) {
    lastLineCount = lines;
    let html = "";
    for (let i = 1; i <= lines; i++) {
      const cls = i - 1 === activeLineIndex ? "gutter-line is-active" : "gutter-line";
      html += `<div class="${cls}">${i}</div>`;
    }
    gutter.innerHTML = html;
  }
  return lines;
}

function positionActiveLine(): void {
  const lineH = parseFloat(getComputedStyle(codeInput).lineHeight) || 23.8;
  const y = activeLineIndex * lineH - codeInput.scrollTop;
  activeLineEl.style.transform = `translateY(${y}px)`;
}

function syncScroll(): void {
  highlightLayer.scrollTop = codeInput.scrollTop;
  highlightLayer.scrollLeft = codeInput.scrollLeft;
  gutter.scrollTop = codeInput.scrollTop;
  positionActiveLine();
}

function updateCursor(): void {
  const pos = codeInput.selectionStart ?? 0;
  const before = codeInput.value.slice(0, pos);
  const lastNl = before.lastIndexOf("\n");
  let line = 1;
  for (let i = 0; i < before.length; i++) {
    if (before.charCodeAt(i) === 10) line++;
  }
  const col = lastNl < 0 ? pos + 1 : pos - lastNl;
  statusCursor.textContent = `Ln ${line}, Col ${col}`;

  const nextIdx = line - 1;
  if (nextIdx !== activeLineIndex) {
    const prevEl = gutter.children[activeLineIndex];
    if (prevEl) prevEl.classList.remove("is-active");
    activeLineIndex = nextIdx;
    const nextEl = gutter.children[activeLineIndex];
    if (nextEl) nextEl.classList.add("is-active");
  }
  positionActiveLine();
}

function renderInspector(src: string): void {
  if (inspectorPanel.hidden) return;

  if (activeTab === "tokens") {
    const showPlain = showPlainCheck.checked;
    const filtered: Token[] = [];
    for (let i = 0; i < lastTokens.length; i++) {
      const tok = lastTokens[i]!;
      if (showPlain || tok.kind !== TokenKind.Plain) {
        filtered.push(tok);
      }
    }

    if (filtered.length === 0) {
      tokenList.innerHTML = `<div class="token-note">${
        src.length === 0 ? "No input yet." : "No non-plain tokens."
      }</div>`;
      return;
    }

    const limit = Math.min(filtered.length, MAX_INSPECT_TOKENS);
    let html = "";
    for (let i = 0; i < limit; i++) {
      const tok = filtered[i]!;
      const name = kindName(tok.kind);
      const color = activeTheme.tokens[tok.kind] || activeTheme.fg;
      const rawPreview = escapeVisible(src.slice(tok.start, tok.end));
      const preview = escapeHtml(rawPreview);
      const attrPreview = escapeAttr(rawPreview);
      html +=
        `<div class="token-row">` +
        `<span class="token-range">${tok.start}..${tok.end}</span>` +
        `<span class="token-kind" style="color:${color}">${name}</span>` +
        `<span class="token-text" title="${attrPreview}">${preview}</span>` +
        `</div>`;
    }
    if (filtered.length > limit) {
      html += `<div class="token-note">Showing first ${limit} of ${filtered.length} tokens.</div>`;
    }
    tokenList.innerHTML = html;
    return;
  }

  const outHtml = new HtmlRenderer({
    theme: activeTheme,
    classes: htmlClassesCheck.checked,
  }).render(src, lastTokens, lastResolvedLang);
  const htmlToks = tokenize(outHtml, htmlGrammar, reg);
  htmlPreview.innerHTML = bareHtml.render(outHtml, htmlToks);
}

function render(): void {
  const src = codeInput.value;
  const isAuto = selectedLang === "auto";

  let detectMs = 0;
  let resolvedLang = selectedLang;
  if (isAuto) {
    const t0 = performance.now();
    resolvedLang = detectIn(src, reg);
    detectMs = performance.now() - t0;
  }
  lastResolvedLang = resolvedLang;

  const grammar = resolvedLang === "plain" ? undefined : reg.lookup(resolvedLang);
  const t1 = performance.now();
  const tokens = tokenize(src, grammar, reg);
  const tokenizeMs = performance.now() - t1;
  lastTokens = tokens;

  const rendered = bareHtml.render(src, tokens);
  highlightLayer.innerHTML = src.endsWith("\n") ? `${rendered} ` : rendered;
  const lines = updateGutter(src);
  syncScroll();

  if (isAuto) {
    autoDot.hidden = false;
    langTriggerLabel.textContent = "Auto";
    langTriggerLabel.classList.remove("is-manual");
    langTriggerSep.hidden = false;
    langTriggerChip.hidden = false;
    langTriggerChip.textContent = resolvedLang;
    statusTiming.innerHTML = `<span>detect ${formatMs(detectMs)}</span><span>tokenize ${formatMs(tokenizeMs)}</span>`;
  } else {
    autoDot.hidden = true;
    langTriggerLabel.textContent = resolvedLang;
    langTriggerLabel.classList.add("is-manual");
    langTriggerSep.hidden = true;
    langTriggerChip.hidden = true;
    statusTiming.innerHTML = `<span>tokenize ${formatMs(tokenizeMs)}</span>`;
  }

  const bytes = utf8Encoder.encode(src).byteLength;
  statusCounts.innerHTML =
    `<span>${lines} ${lines === 1 ? "line" : "lines"}</span>` +
    `<span>${tokens.length} ${tokens.length === 1 ? "token" : "tokens"}</span>` +
    `<span>${formatBytes(bytes)}</span>`;

  renderInspector(src);
}

/* Sample tabs */
function renderSampleBar(): void {
  sampleBar.innerHTML = "";
  for (const s of SAMPLES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sample-tab";
    btn.dataset.sampleId = s.id;
    btn.setAttribute("aria-pressed", String(activeSampleId === s.id));
    btn.textContent = s.label;
    btn.addEventListener("click", () => {
      loadSample(s.id);
      codeInput.focus();
    });
    sampleBar.append(btn);
  }
}

function updateSampleBarActive(): void {
  for (const child of sampleBar.children) {
    if (child instanceof HTMLButtonElement) {
      child.setAttribute(
        "aria-pressed",
        String(child.dataset.sampleId === activeSampleId),
      );
    }
  }
}

function loadSample(id: string): void {
  const sample = SAMPLES.find((s) => s.id === id);
  if (!sample) return;
  activeSampleId = sample.id;
  updateSampleBarActive();
  codeInput.value = sample.code;
  codeInput.setSelectionRange(0, 0);
  codeInput.scrollTop = 0;
  codeInput.scrollLeft = 0;
  render();
  updateCursor();
}

/* Language popover */
function renderLangPopover(query: string): void {
  const q = query.trim().toLowerCase();

  langQuick.innerHTML = "";
  for (const [val, label] of [
    ["auto", "Auto detect"],
    ["plain", "plain"],
  ] as const) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lang-option";
    btn.role = "option";
    btn.setAttribute("aria-selected", String(selectedLang === val));
    btn.textContent = label;
    btn.addEventListener("click", () => {
      selectedLang = val;
      closePopovers();
      render();
    });
    langQuick.append(btn);
  }

  const matches = q ? allLangs.filter((l) => l.includes(q)) : allLangs;
  langGrid.innerHTML = "";
  if (matches.length === 0) {
    langGrid.innerHTML = `<div class="popover-empty">No languages match "${escapeHtml(query)}"</div>`;
    return;
  }
  for (const name of matches) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lang-option";
    btn.role = "option";
    btn.setAttribute("aria-selected", String(selectedLang === name));
    btn.textContent = name;
    btn.addEventListener("click", () => {
      selectedLang = name;
      closePopovers();
      render();
    });
    langGrid.append(btn);
  }
}

/* Theme popover with live hover preview */
function renderThemePopover(query: string): void {
  const q = query.trim().toLowerCase();
  const matches = q ? allThemes.filter((t) => t.name.includes(q)) : allThemes;
  const darks = matches.filter((t) => t.scheme === "dark");
  const lights = matches.filter((t) => t.scheme === "light");

  themeList.innerHTML = "";
  if (matches.length === 0) {
    themeList.innerHTML = `<div class="popover-empty">No themes match "${escapeHtml(query)}"</div>`;
    return;
  }

  const appendGroup = (title: string, items: Theme[]) => {
    if (items.length === 0) return;
    const hdr = document.createElement("div");
    hdr.className = "theme-group-label";
    hdr.textContent = title;
    themeList.append(hdr);

    for (const t of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "theme-option";
      btn.role = "option";
      btn.setAttribute("aria-selected", String(committedTheme.name === t.name));

      const dots = themeSwatchColors(t, SWATCH_KINDS)
        .map((c) => `<span class="theme-chip-dot" style="background:${c}"></span>`)
        .join("");
      btn.innerHTML =
        `<span class="theme-chip" style="background:${t.bg}">${dots}</span>` +
        `<span class="theme-option-name">${escapeHtml(t.name)}</span>`;

      btn.addEventListener("mouseenter", () => {
        if (activeTheme.name !== t.name) {
          applyThemeVisuals(t);
          renderInspector(codeInput.value);
        }
      });
      btn.addEventListener("focus", () => {
        if (activeTheme.name !== t.name) {
          applyThemeVisuals(t);
          renderInspector(codeInput.value);
        }
      });
      btn.addEventListener("click", () => {
        commitTheme(t);
        closePopovers(false);
        renderInspector(codeInput.value);
      });
      themeList.append(btn);
    }
  };

  appendGroup("Dark", darks);
  appendGroup("Light", lights);
}

function closePopovers(restoreTheme = true): void {
  const wasThemeOpen = !themePopover.hidden;
  langPopover.hidden = true;
  themePopover.hidden = true;
  langTrigger.setAttribute("aria-expanded", "false");
  themeTrigger.setAttribute("aria-expanded", "false");

  if (restoreTheme && wasThemeOpen && activeTheme.name !== committedTheme.name) {
    applyThemeVisuals(committedTheme);
    renderInspector(codeInput.value);
  }
}

function clampPopover(pop: HTMLElement): void {
  if (window.matchMedia("(max-width: 640px)").matches) {
    pop.style.left = "";
    pop.style.right = "";
    return;
  }
  pop.style.left = "0px";
  pop.style.right = "auto";
  const rect = pop.getBoundingClientRect();
  const pad = 12;
  if (rect.right > window.innerWidth - pad) {
    const shift = rect.right - (window.innerWidth - pad);
    const minLeft = -(rect.left - pad);
    pop.style.left = `${Math.max(-shift, minLeft)}px`;
  }
}

function openLangPopover(): void {
  const opening = langPopover.hidden;
  closePopovers();
  if (!opening) return;
  langSearch.value = "";
  renderLangPopover("");
  langPopover.hidden = false;
  clampPopover(langPopover);
  langTrigger.setAttribute("aria-expanded", "true");
  langSearch.focus();
}

function openThemePopover(): void {
  const opening = themePopover.hidden;
  closePopovers();
  if (!opening) return;
  themeSearch.value = "";
  renderThemePopover("");
  themePopover.hidden = false;
  clampPopover(themePopover);
  themeTrigger.setAttribute("aria-expanded", "true");
  themeSearch.focus();
}

/* Events */
langTrigger.addEventListener("click", (e) => {
  e.stopPropagation();
  openLangPopover();
});

themeTrigger.addEventListener("click", (e) => {
  e.stopPropagation();
  openThemePopover();
});

langPopover.addEventListener("click", (e) => e.stopPropagation());
themePopover.addEventListener("click", (e) => e.stopPropagation());

themeList.addEventListener("mouseleave", () => {
  if (!themePopover.hidden && activeTheme.name !== committedTheme.name) {
    applyThemeVisuals(committedTheme);
    renderInspector(codeInput.value);
  }
});

langSearch.addEventListener("input", () => renderLangPopover(langSearch.value));
langSearch.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    closePopovers();
    langTrigger.focus();
  } else if (e.key === "Enter") {
    const first = langGrid.querySelector<HTMLButtonElement>(".lang-option");
    if (first) {
      e.preventDefault();
      first.click();
      langTrigger.focus();
    }
  }
});

themeSearch.addEventListener("input", () => renderThemePopover(themeSearch.value));
themeSearch.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    closePopovers(true);
    themeTrigger.focus();
  } else if (e.key === "Enter") {
    const first = themeList.querySelector<HTMLButtonElement>(".theme-option");
    if (first) {
      e.preventDefault();
      first.click();
      themeTrigger.focus();
    }
  }
});

document.addEventListener("click", () => closePopovers(true));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && (!langPopover.hidden || !themePopover.hidden)) {
    const wasLang = !langPopover.hidden;
    closePopovers(true);
    (wasLang ? langTrigger : themeTrigger).focus();
  }
});

schemeToggleBtn.addEventListener("click", () => {
  const nextName =
    committedTheme.scheme === "dark" ? lastLightThemeName : lastDarkThemeName;
  const fallback =
    committedTheme.scheme === "dark" ? githubLight : undefinedTheme;
  commitTheme(themeByName(nextName) ?? fallback);
  renderInspector(codeInput.value);
});

codeInput.addEventListener("input", () => {
  if (activeSampleId !== null) {
    activeSampleId = null;
    updateSampleBarActive();
  }
  render();
  updateCursor();
});

codeInput.addEventListener("scroll", syncScroll);
codeInput.addEventListener("keyup", updateCursor);
codeInput.addEventListener("click", updateCursor);
codeInput.addEventListener("select", updateCursor);

codeInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    codeInput.blur();
    return;
  }
  if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    const start = codeInput.selectionStart;
    const end = codeInput.selectionEnd;
    if (
      typeof document.execCommand !== "function" ||
      !document.execCommand("insertText", false, "  ")
    ) {
      codeInput.setRangeText("  ", start, end, "end");
      codeInput.dispatchEvent(new Event("input"));
    }
  }
});

function setInspectorTab(tab: "tokens" | "html"): void {
  activeTab = tab;
  const isTokens = tab === "tokens";
  tabTokens.setAttribute("aria-selected", String(isTokens));
  tabHtml.setAttribute("aria-selected", String(!isTokens));
  panelTokens.hidden = !isTokens;
  panelHtml.hidden = isTokens;
  optPlainWrap.hidden = !isTokens;
  optClassesWrap.hidden = isTokens;
  renderInspector(codeInput.value);
}

inspectBtn.addEventListener("click", () => {
  const open = inspectorPanel.hidden;
  inspectorPanel.hidden = !open;
  inspectBtn.setAttribute("aria-pressed", String(open));
  if (open) {
    renderInspector(codeInput.value);
  }
});

tabTokens.addEventListener("click", () => setInspectorTab("tokens"));
tabHtml.addEventListener("click", () => setInspectorTab("html"));
showPlainCheck.addEventListener("change", () => renderInspector(codeInput.value));
htmlClassesCheck.addEventListener("change", () =>
  renderInspector(codeInput.value),
);

copyHtmlBtn.addEventListener("click", async () => {
  const outHtml = new HtmlRenderer({
    theme: activeTheme,
    classes: htmlClassesCheck.checked,
  }).render(codeInput.value, lastTokens, lastResolvedLang);
  try {
    await navigator.clipboard.writeText(outHtml);
    copyHtmlLabel.textContent = "Copied";
  } catch {
    copyHtmlLabel.textContent = "Copy failed";
  }
  window.clearTimeout(copyResetTimer);
  copyResetTimer = window.setTimeout(() => {
    copyHtmlLabel.textContent = "Copy HTML";
  }, 1500);
});

clearBtn.addEventListener("click", () => {
  activeSampleId = null;
  updateSampleBarActive();
  codeInput.value = "";
  codeInput.setSelectionRange(0, 0);
  codeInput.scrollTop = 0;
  codeInput.scrollLeft = 0;
  render();
  updateCursor();
  codeInput.focus();
});

/* Init */
brandMeta.textContent = `${allLangs.length} langs / ${allThemes.length} themes`;

let initTheme = undefinedTheme;
try {
  const saved = localStorage.getItem("limn.playground.theme");
  const found = saved ? themeByName(saved) : undefined;
  if (found) initTheme = found;
} catch {
  // Ignore restricted storage.
}
commitTheme(initTheme);
renderSampleBar();
loadSample(SAMPLES[0]!.id);
editorStage.classList.add("is-ready");
document.fonts?.ready.then(() => {
  positionActiveLine();
});
