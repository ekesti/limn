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
interface LangEntry {
  readonly name: string;
  readonly aliases: readonly string[];
}

const allLangs = langNames();
const allLangEntries: readonly LangEntry[] = allLangs
  .filter((name) => name !== "plain")
  .map((name) => {
    const seen = new Set<string>([name]);
    const aliases: string[] = [];
    for (const a of reg.lookup(name)?.aliases ?? []) {
      const low = a.toLowerCase();
      if (low && !seen.has(low)) {
        seen.add(low);
        aliases.push(low);
      }
    }
    return { name, aliases };
  });
const allThemes = themeNames()
  .map((n) => themeByName(n))
  .filter((t): t is Theme => t !== undefined);
const utf8Encoder = new TextEncoder();

const DEFAULT_DARK_THEME = "undefined-theme";
const DEFAULT_LIGHT_THEME = "github-light";
const MAX_INSPECT_TOKENS = 400;
const MAX_PERSIST_CHARS = 200_000;
const KEY_THEME = "limn.playground.theme";
const KEY_LANG = "limn.playground.lang";
const KEY_SAMPLE = "limn.playground.sample";
const KEY_CODE = "limn.playground.code";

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
const tokenSpotLayer = getEl<HTMLDivElement>("token-spot-layer");
const tokenTooltip = getEl<HTMLDivElement>("token-tooltip");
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
let hoveredToken: { start: number; end: number; color: string } | null = null;
let hoveredEditorTokIdx = -1;
let hoveredTokenRow: HTMLElement | null = null;
let currentTokenRow: HTMLElement | null = null;
let lineStarts: number[] = [0];
let copyResetTimer: number | undefined;
let persistTimer: number | undefined;

function persistState(): void {
  window.clearTimeout(persistTimer);
  persistTimer = undefined;
  try {
    localStorage.setItem(KEY_LANG, selectedLang);
    if (activeSampleId !== null) {
      localStorage.setItem(KEY_SAMPLE, activeSampleId);
      localStorage.removeItem(KEY_CODE);
    } else {
      localStorage.removeItem(KEY_SAMPLE);
      const val = codeInput.value;
      if (val.length > 0 && val.length <= MAX_PERSIST_CHARS) {
        localStorage.setItem(KEY_CODE, val);
      } else {
        localStorage.removeItem(KEY_CODE);
      }
    }
  } catch {
    // Ignore quota or restricted storage errors.
  }
}

function schedulePersist(): void {
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(persistState, 200);
}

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
    localStorage.setItem(KEY_THEME, theme.name);
  } catch {
    // Ignore restricted storage.
  }
}

function updateGutter(src: string): number {
  const starts: number[] = [0];
  for (let i = 0; i < src.length; i++) {
    if (src.charCodeAt(i) === 10) starts.push(i + 1);
  }
  lineStarts = starts;
  const lines = starts.length;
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

function clearTokenSpot(): void {
  hoveredToken = null;
  hoveredEditorTokIdx = -1;
  tokenSpotLayer.innerHTML = "";
  tokenTooltip.hidden = true;
  if (hoveredTokenRow) {
    hoveredTokenRow.classList.remove("is-hovered");
    hoveredTokenRow = null;
  }
}

function getTokenClientRects(start: number, end: number): DOMRectList | null {
  if (end <= start) return null;

  const walker = document.createTreeWalker(highlightLayer, NodeFilter.SHOW_TEXT);
  let pos = 0;
  let startNode: Text | null = null;
  let startOff = 0;
  let endNode: Text | null = null;
  let endOff = 0;

  let node = walker.nextNode() as Text | null;
  while (node) {
    const len = node.data.length;
    const nextPos = pos + len;
    if (startNode === null && nextPos > start) {
      startNode = node;
      startOff = start - pos;
    }
    if (nextPos >= end) {
      endNode = node;
      endOff = end - pos;
      break;
    }
    pos = nextPos;
    node = walker.nextNode() as Text | null;
  }

  if (!startNode || !endNode) return null;
  const range = document.createRange();
  range.setStart(startNode, startOff);
  range.setEnd(endNode, endOff);
  return range.getClientRects();
}

function paintTokenSpot(start: number, end: number, color: string): DOMRect | null {
  tokenSpotLayer.innerHTML = "";
  const rects = getTokenClientRects(start, end);
  if (!rects || rects.length === 0) return null;

  const stageRect = editorStage.getBoundingClientRect();
  let html = "";
  let firstRect: DOMRect | null = null;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]!;
    if (r.width < 0.5 && r.height < 0.5) continue;
    if (!firstRect) firstRect = r;
    const left = r.left - stageRect.left - 2;
    const top = r.top - stageRect.top - 1;
    const width = Math.max(r.width + 4, 6);
    const height = r.height + 2;
    html +=
      `<div class="token-spot" style="` +
      `left:${left}px;top:${top}px;width:${width}px;height:${height}px;` +
      `--spot-bg:color-mix(in srgb,${color} 22%,transparent);` +
      `--spot-border:color-mix(in srgb,${color} 62%,transparent)"></div>`;
  }
  tokenSpotLayer.innerHTML = html;
  return firstRect;
}

function showTokenTooltip(tok: Token, anchorRect: DOMRect): void {
  const name = kindName(tok.kind);
  const color = activeTheme.tokens[tok.kind] || activeTheme.fg;
  const hex = activeTheme.tokens[tok.kind] || "";
  tokenTooltip.innerHTML =
    `<span class="token-tooltip-dot" style="background:${color}"></span>` +
    `<span class="token-tooltip-kind" style="color:${color}">${name}</span>` +
    `<span class="token-tooltip-meta">${tok.start}..${tok.end}</span>` +
    (hex ? `<span class="token-tooltip-meta">${hex}</span>` : "");
  tokenTooltip.hidden = false;

  const stageRect = editorStage.getBoundingClientRect();
  const tipRect = tokenTooltip.getBoundingClientRect();
  const pad = 8;
  let left = anchorRect.left - stageRect.left;
  left = Math.max(pad, Math.min(left, stageRect.width - tipRect.width - pad));

  let top = anchorRect.top - stageRect.top - tipRect.height - 6;
  if (top < pad) {
    top = anchorRect.bottom - stageRect.top + 6;
  }
  tokenTooltip.style.left = `${left}px`;
  tokenTooltip.style.top = `${top}px`;
}

function setHoveredTokenRow(start: number, end: number): void {
  if (hoveredTokenRow) {
    hoveredTokenRow.classList.remove("is-hovered");
    hoveredTokenRow = null;
  }
  if (inspectorPanel.hidden || activeTab !== "tokens") return;
  const row = tokenList.querySelector<HTMLElement>(
    `.token-row[data-start="${start}"][data-end="${end}"]`,
  );
  if (row) {
    hoveredTokenRow = row;
    hoveredTokenRow.classList.add("is-hovered");
  }
}

function hitTestEditorToken(clientX: number, clientY: number): { idx: number; rect: DOMRect } | null {
  if (lastTokens.length === 0) return null;
  const stageRect = editorStage.getBoundingClientRect();
  const cs = getComputedStyle(codeInput);
  const padY = parseFloat(cs.paddingTop) || 20;
  const lineH = parseFloat(cs.lineHeight) || 25.8;

  const relY = clientY - stageRect.top + codeInput.scrollTop - padY;
  const lineIdx = Math.floor(relY / lineH);
  if (lineIdx < 0 || lineIdx >= lineStarts.length) return null;

  const lineStart = lineStarts[lineIdx]!;
  const lineEnd =
    lineIdx + 1 < lineStarts.length
      ? lineStarts[lineIdx + 1]! - 1
      : codeInput.value.length;
  if (lineEnd <= lineStart) return null;

  // Binary search first token ending after lineStart.
  let lo = 0;
  let hi = lastTokens.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (lastTokens[mid]!.end <= lineStart) lo = mid + 1;
    else hi = mid;
  }

  const includePlain = showPlainCheck.checked;
  for (let i = lo; i < lastTokens.length; i++) {
    const tok = lastTokens[i]!;
    if (tok.start >= lineEnd) break;
    if (!includePlain && tok.kind === TokenKind.Plain) continue;
    const rects = getTokenClientRects(tok.start, tok.end);
    if (!rects) continue;
    for (let j = 0; j < rects.length; j++) {
      const r = rects[j]!;
      if (
        clientX >= r.left - 1 &&
        clientX <= r.right + 1 &&
        clientY >= r.top - 1 &&
        clientY <= r.bottom + 1
      ) {
        return { idx: i, rect: r };
      }
    }
  }
  return null;
}

function syncCurrentTokenRow(scrollIntoView: boolean): void {
  if (inspectorPanel.hidden || activeTab !== "tokens") return;
  const pos = codeInput.selectionStart ?? 0;
  const rows = tokenList.children;
  let match: HTMLElement | null = null;

  for (let i = 0; i < rows.length; i++) {
    const el = rows[i];
    if (!(el instanceof HTMLElement)) continue;
    const s = Number(el.dataset.start);
    const e = Number(el.dataset.end);
    if (Number.isNaN(s) || Number.isNaN(e)) continue;
    if (s <= pos && pos < e) {
      match = el;
      break;
    }
    if (pos > 0 && s < pos && pos <= e) {
      match = el;
    }
  }

  if (currentTokenRow !== match) {
    currentTokenRow?.classList.remove("is-current");
    currentTokenRow = match;
    currentTokenRow?.classList.add("is-current");
    if (scrollIntoView && currentTokenRow) {
      currentTokenRow.scrollIntoView({ block: "nearest" });
    }
  }
}

function syncScroll(): void {
  highlightLayer.scrollTop = codeInput.scrollTop;
  highlightLayer.scrollLeft = codeInput.scrollLeft;
  gutter.scrollTop = codeInput.scrollTop;
  positionActiveLine();
  tokenTooltip.hidden = true;
  if (hoveredToken) {
    paintTokenSpot(hoveredToken.start, hoveredToken.end, hoveredToken.color);
  }
}

function updateCursor(scrollInspector = true): void {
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
  syncCurrentTokenRow(scrollInspector);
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
        `<div class="token-row" data-start="${tok.start}" data-end="${tok.end}" data-color="${escapeAttr(color)}">` +
        `<span class="token-range">${tok.start}..${tok.end}</span>` +
        `<span class="token-kind" style="color:${color}">${name}</span>` +
        `<span class="token-text" title="${attrPreview}">${preview}</span>` +
        `</div>`;
    }
    if (filtered.length > limit) {
      html += `<div class="token-note">Showing first ${limit} of ${filtered.length} tokens.</div>`;
    }
    currentTokenRow = null;
    tokenList.innerHTML = html;
    syncCurrentTokenRow(false);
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
  clearTokenSpot();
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
function updateSampleBarFade(): void {
  const canLeft = sampleBar.scrollLeft > 2;
  const canRight =
    sampleBar.scrollLeft + sampleBar.clientWidth < sampleBar.scrollWidth - 2;
  sampleBar.classList.toggle("fade-left", canLeft);
  sampleBar.classList.toggle("fade-right", canRight);
}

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
  requestAnimationFrame(updateSampleBarFade);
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

function loadSample(id: string, save = true): void {
  const sample = SAMPLES.find((s) => s.id === id);
  if (!sample) return;
  if (save && selectedLang !== "auto" && selectedLang !== sample.lang) {
    selectedLang = "auto";
  }
  activeSampleId = sample.id;
  updateSampleBarActive();
  codeInput.value = sample.code;
  codeInput.setSelectionRange(0, 0);
  codeInput.scrollTop = 0;
  codeInput.scrollLeft = 0;
  render();
  updateCursor();
  if (save) persistState();
}

/* Language popover */
function matchLangEntry(
  entry: LangEntry,
  q: string,
): { rank: number; matchedAlias?: string } | null {
  if (entry.name === q) return { rank: 0 };
  if (entry.aliases.includes(q)) return { rank: 1, matchedAlias: q };
  if (entry.name.startsWith(q)) return { rank: 2 };
  const prefixAlias = entry.aliases.find((a) => a.startsWith(q));
  if (prefixAlias) return { rank: 3, matchedAlias: prefixAlias };
  if (entry.name.includes(q)) return { rank: 4 };
  const subAlias = entry.aliases.find((a) => a.includes(q));
  if (subAlias) return { rank: 5, matchedAlias: subAlias };
  return null;
}

function renderLangPopover(query: string): void {
  const q = query.trim().toLowerCase();

  const quickItems: readonly { val: string; label: string; keys: readonly string[] }[] = [
    { val: "auto", label: "Auto detect", keys: ["auto", "detect"] },
    { val: "plain", label: "plain", keys: ["plain", "text", "txt", "plaintext"] },
  ];
  const visibleQuick = q
    ? quickItems.filter((item) => item.keys.some((k) => k.includes(q)))
    : quickItems;

  langQuick.innerHTML = "";
  langQuick.hidden = visibleQuick.length === 0;
  for (const item of visibleQuick) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lang-option";
    btn.role = "option";
    btn.setAttribute("aria-selected", String(selectedLang === item.val));
    btn.textContent = item.label;
    btn.addEventListener("click", () => {
      selectedLang = item.val;
      persistState();
      closePopovers();
      render();
    });
    langQuick.append(btn);
  }

  const matches = q
    ? allLangEntries
        .map((entry) => {
          const hit = matchLangEntry(entry, q);
          return hit ? { entry, ...hit } : null;
        })
        .filter((x): x is { entry: LangEntry; rank: number; matchedAlias?: string } => x !== null)
        .sort((a, b) => a.rank - b.rank || a.entry.name.localeCompare(b.entry.name))
    : allLangEntries.map((entry) => ({ entry, rank: 0, matchedAlias: undefined }));

  langGrid.classList.toggle("is-searching", q.length > 0);
  langGrid.innerHTML = "";
  if (matches.length === 0 && visibleQuick.length === 0) {
    langGrid.innerHTML = `<div class="popover-empty">No languages match "${escapeHtml(query)}"</div>`;
    return;
  }
  for (const { entry, matchedAlias } of matches) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lang-option";
    btn.role = "option";
    btn.setAttribute("aria-selected", String(selectedLang === entry.name));
    if (entry.aliases.length > 0) {
      btn.title = `${entry.name} (${entry.aliases.join(", ")})`;
    }
    if (matchedAlias) {
      btn.innerHTML =
        `<span class="lang-option-name">${escapeHtml(entry.name)}</span>` +
        `<span class="lang-option-alias">${escapeHtml(matchedAlias)}</span>`;
    } else {
      btn.textContent = entry.name;
    }
    btn.addEventListener("click", () => {
      selectedLang = entry.name;
      persistState();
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

function clampPopover(pop: HTMLElement, trigger: HTMLElement): void {
  if (window.matchMedia("(max-width: 640px)").matches) {
    const tr = trigger.getBoundingClientRect();
    const top = Math.max(8, Math.round(tr.bottom + 6));
    pop.style.left = "";
    pop.style.right = "";
    pop.style.top = `${top}px`;
    pop.style.maxHeight = `${Math.max(180, Math.round(window.innerHeight - top - 12))}px`;
    return;
  }
  pop.style.top = "";
  pop.style.maxHeight = "";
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

function isCoarsePointer(): boolean {
  return window.matchMedia("(pointer: coarse)").matches;
}

function openLangPopover(): void {
  const opening = langPopover.hidden;
  closePopovers();
  if (!opening) return;
  langSearch.value = "";
  renderLangPopover("");
  langPopover.hidden = false;
  clampPopover(langPopover, langTrigger);
  langTrigger.setAttribute("aria-expanded", "true");
  if (!isCoarsePointer()) langSearch.focus();
}

function openThemePopover(): void {
  const opening = themePopover.hidden;
  closePopovers();
  if (!opening) return;
  themeSearch.value = "";
  renderThemePopover("");
  themePopover.hidden = false;
  clampPopover(themePopover, themeTrigger);
  themeTrigger.setAttribute("aria-expanded", "true");
  if (!isCoarsePointer()) themeSearch.focus();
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

function wirePopoverArrows(
  popover: HTMLElement,
  search: HTMLInputElement,
  selector: string,
): void {
  popover.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const opts = Array.from(popover.querySelectorAll<HTMLButtonElement>(selector));
    if (opts.length === 0) return;
    e.preventDefault();
    const active = document.activeElement;
    const idx = active instanceof HTMLButtonElement ? opts.indexOf(active) : -1;
    if (e.key === "ArrowDown") {
      opts[(idx + 1) % opts.length]!.focus();
    } else if (idx <= 0) {
      search.focus();
    } else {
      opts[idx - 1]!.focus();
    }
  });
}

wirePopoverArrows(langPopover, langSearch, ".lang-option");
wirePopoverArrows(themePopover, themeSearch, ".theme-option");

langSearch.addEventListener("input", () => renderLangPopover(langSearch.value));
langSearch.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    closePopovers();
    langTrigger.focus();
  } else if (e.key === "Enter") {
    const first =
      langGrid.querySelector<HTMLButtonElement>(".lang-option") ??
      langQuick.querySelector<HTMLButtonElement>(".lang-option");
    if (first) {
      e.preventDefault();
      e.stopPropagation();
      first.click();
      requestAnimationFrame(() => langTrigger.focus());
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
      e.stopPropagation();
      first.click();
      requestAnimationFrame(() => themeTrigger.focus());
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
  schedulePersist();
});

sampleBar.addEventListener("scroll", updateSampleBarFade, { passive: true });

window.addEventListener("resize", () => {
  if (!langPopover.hidden) clampPopover(langPopover, langTrigger);
  if (!themePopover.hidden) clampPopover(themePopover, themeTrigger);
  updateSampleBarFade();
});

window.addEventListener("pagehide", () => {
  if (persistTimer !== undefined) persistState();
});

codeInput.addEventListener("scroll", syncScroll);
codeInput.addEventListener("keyup", () => updateCursor(true));
codeInput.addEventListener("click", () => updateCursor(true));
codeInput.addEventListener("select", () => updateCursor(true));

codeInput.addEventListener("mousemove", (e) => {
  if (inspectorPanel.hidden || e.buttons !== 0) {
    if (hoveredEditorTokIdx !== -1) clearTokenSpot();
    return;
  }
  const hit = hitTestEditorToken(e.clientX, e.clientY);
  if (!hit) {
    if (hoveredEditorTokIdx !== -1) clearTokenSpot();
    return;
  }
  if (hit.idx === hoveredEditorTokIdx) return;
  hoveredEditorTokIdx = hit.idx;
  const tok = lastTokens[hit.idx]!;
  const color = activeTheme.tokens[tok.kind] || activeTheme.fg;
  hoveredToken = { start: tok.start, end: tok.end, color };
  paintTokenSpot(tok.start, tok.end, color);
  showTokenTooltip(tok, hit.rect);
  setHoveredTokenRow(tok.start, tok.end);
});

codeInput.addEventListener("mouseleave", () => {
  if (hoveredEditorTokIdx !== -1) clearTokenSpot();
});

function revealSpanInEditor(start: number, end: number): void {
  const rects = getTokenClientRects(start, end);
  const stageRect = editorStage.getBoundingClientRect();
  const padY = 28;
  const padX = 32;

  let nextTop = codeInput.scrollTop;
  let nextLeft = codeInput.scrollLeft;

  if (rects && rects.length > 0) {
    const r = rects[0]!;
    if (r.top < stageRect.top + padY || r.bottom > stageRect.bottom - padY) {
      const targetY = stageRect.top + stageRect.height * 0.32;
      nextTop = Math.max(0, codeInput.scrollTop + (r.top - targetY));
    }
    if (r.left < stageRect.left + padX) {
      nextLeft = Math.max(0, codeInput.scrollLeft - (stageRect.left + padX + 24 - r.left));
    } else if (r.right > stageRect.right - padX) {
      nextLeft = codeInput.scrollLeft + (r.right - (stageRect.right - padX - 24));
    }
  }

  codeInput.focus({ preventScroll: true });
  codeInput.setSelectionRange(start, end);

  if (nextTop !== codeInput.scrollTop || nextLeft !== codeInput.scrollLeft) {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    codeInput.scrollTo({
      top: nextTop,
      left: nextLeft,
      behavior: reduced ? "auto" : "smooth",
    });
  }
  syncScroll();
  updateCursor(false);
}

tokenList.addEventListener("mouseover", (e) => {
  const row = (e.target as HTMLElement | null)?.closest<HTMLElement>(".token-row");
  if (!row) return;
  const start = Number(row.dataset.start);
  const end = Number(row.dataset.end);
  const color = row.dataset.color || activeTheme.fg;
  if (Number.isNaN(start) || Number.isNaN(end)) return;
  if (hoveredToken && hoveredToken.start === start && hoveredToken.end === end && hoveredEditorTokIdx === -1) {
    return;
  }
  hoveredEditorTokIdx = -1;
  tokenTooltip.hidden = true;
  if (hoveredTokenRow) {
    hoveredTokenRow.classList.remove("is-hovered");
    hoveredTokenRow = null;
  }
  hoveredToken = { start, end, color };
  paintTokenSpot(start, end, color);
});

tokenList.addEventListener("mouseleave", () => {
  if (hoveredEditorTokIdx === -1) clearTokenSpot();
});

tokenList.addEventListener("click", (e) => {
  const row = (e.target as HTMLElement | null)?.closest<HTMLElement>(".token-row");
  if (!row) return;
  const start = Number(row.dataset.start);
  const end = Number(row.dataset.end);
  const color = row.dataset.color || activeTheme.fg;
  if (Number.isNaN(start) || Number.isNaN(end)) return;
  revealSpanInEditor(start, end);
  hoveredEditorTokIdx = -1;
  tokenTooltip.hidden = true;
  hoveredToken = { start, end, color };
  paintTokenSpot(start, end, color);
  currentTokenRow?.classList.remove("is-current");
  currentTokenRow = row;
  currentTokenRow.classList.add("is-current");
});

function replaceEditorRange(
  start: number,
  end: number,
  replacement: string,
  selStart: number,
  selEnd: number,
): void {
  codeInput.setSelectionRange(start, end);
  if (
    typeof document.execCommand !== "function" ||
    !document.execCommand("insertText", false, replacement)
  ) {
    codeInput.setRangeText(replacement, start, end, "end");
    codeInput.dispatchEvent(new Event("input"));
  }
  codeInput.setSelectionRange(selStart, selEnd);
  updateCursor();
}

codeInput.addEventListener("keydown", (e) => {
  if (hoveredEditorTokIdx !== -1) clearTokenSpot();
  if (e.key === "Escape") {
    e.preventDefault();
    codeInput.blur();
    return;
  }
  if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    const val = codeInput.value;
    const start = codeInput.selectionStart;
    const end = codeInput.selectionEnd;

    if (!e.shiftKey && (start === end || !val.slice(start, end).includes("\n"))) {
      replaceEditorRange(start, end, "  ", start + 2, start + 2);
      return;
    }

    const lineStart = val.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
    const blockEnd = end > start && val.charCodeAt(end - 1) === 10 ? end - 1 : end;
    const nextNl = val.indexOf("\n", blockEnd);
    const lineEnd = nextNl < 0 ? val.length : nextNl;
    const lines = val.slice(lineStart, lineEnd).split("\n");

    let firstDelta = 0;
    let totalDelta = 0;
    const updated = lines.map((line, idx) => {
      if (!e.shiftKey) {
        if (idx === 0) firstDelta = 2;
        totalDelta += 2;
        return "  " + line;
      }
      let cut = 0;
      if (line.startsWith("\t")) cut = 1;
      else if (line.startsWith("  ")) cut = 2;
      else if (line.startsWith(" ")) cut = 1;
      if (idx === 0) firstDelta = -cut;
      totalDelta -= cut;
      return line.slice(cut);
    });

    const nextText = updated.join("\n");
    if (nextText === val.slice(lineStart, lineEnd)) return;
    const nextSelStart = Math.max(lineStart, start + firstDelta);
    const nextSelEnd = Math.max(nextSelStart, end + totalDelta);
    replaceEditorRange(lineStart, lineEnd, nextText, nextSelStart, nextSelEnd);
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
  } else {
    clearTokenSpot();
  }
});

tabTokens.addEventListener("click", () => setInspectorTab("tokens"));
tabHtml.addEventListener("click", () => {
  clearTokenSpot();
  setInspectorTab("html");
});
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
  persistState();
  codeInput.focus();
});

/* Init */
brandMeta.textContent = `${allLangs.length} langs / ${allThemes.length} themes`;
langSearch.placeholder = `Search ${allLangs.length} languages...`;
themeSearch.placeholder = `Search ${allThemes.length} themes...`;

let initTheme = undefinedTheme;
let savedLang: string | null = null;
let savedSample: string | null = null;
let savedCode: string | null = null;
try {
  const saved = localStorage.getItem(KEY_THEME);
  const found = saved ? themeByName(saved) : undefined;
  if (found) initTheme = found;
  savedLang = localStorage.getItem(KEY_LANG);
  savedSample = localStorage.getItem(KEY_SAMPLE);
  savedCode = localStorage.getItem(KEY_CODE);
} catch {
  // Ignore restricted storage.
}
if (
  savedLang &&
  (savedLang === "auto" || savedLang === "plain" || allLangs.includes(savedLang))
) {
  selectedLang = savedLang;
}
commitTheme(initTheme);
renderSampleBar();

if (savedCode && savedCode.length > 0) {
  activeSampleId = null;
  updateSampleBarActive();
  codeInput.value = savedCode;
  codeInput.setSelectionRange(0, 0);
  render();
  updateCursor();
} else if (savedSample && SAMPLES.some((s) => s.id === savedSample)) {
  loadSample(savedSample, false);
} else {
  loadSample(SAMPLES[0]!.id, false);
}
editorStage.classList.add("is-ready");
document.fonts?.ready.then(() => {
  positionActiveLine();
});
