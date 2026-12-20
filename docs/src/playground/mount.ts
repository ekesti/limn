import { detectIn } from "$limn-js/detect.ts";
import { kindName, type Token, tokenize } from "$limn-js/index.ts";
import { all as allGrammars, names as langNames } from "$limn-js/lang.ts";
import { css as renderCss, HtmlRenderer } from "$limn-js/render/index.ts";
import {
  byName as themeByName,
  githubLight,
  names as themeNames,
  type Theme,
  undefinedTheme,
} from "$limn-js/theme.ts";
import {
  escapeAttr,
  formatBytes,
  formatMs,
  getEl,
  LEGEND_KINDS,
} from "./dom.ts";
import { createEditor } from "./editor.ts";
import { createInspector } from "./inspector.ts";
import { createPopovers, type LangEntry } from "./popovers.ts";
import { SAMPLES } from "./samples.ts";

const DEFAULT_DARK_THEME = "undefined-theme";
const DEFAULT_LIGHT_THEME = "github-light";
const MAX_PERSIST_CHARS = 200_000;
const KEY_THEME = "limn.playground.theme";
const KEY_LANG = "limn.playground.lang";
const KEY_SAMPLE = "limn.playground.sample";
const KEY_CODE = "limn.playground.code";

interface SharedData {
  readonly reg: ReturnType<typeof allGrammars>;
  readonly htmlGrammar: ReturnType<ReturnType<typeof allGrammars>["lookup"]>;
  readonly bareHtml: HtmlRenderer;
  readonly allLangs: readonly string[];
  readonly allLangEntries: readonly LangEntry[];
  readonly allThemes: readonly Theme[];
  readonly utf8Encoder: TextEncoder;
}

let cachedData: SharedData | undefined;

function getSharedData(): SharedData {
  if (cachedData) return cachedData;
  const reg = allGrammars();
  const htmlGrammar = reg.lookup("html");
  const bareHtml = new HtmlRenderer({ classes: true, wrapper: "none" });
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
  cachedData = {
    reg,
    htmlGrammar,
    bareHtml,
    allLangs,
    allLangEntries,
    allThemes,
    utf8Encoder: new TextEncoder(),
  };
  return cachedData;
}

function readSiteScheme(): "dark" | "light" {
  const attr = document.documentElement.dataset.theme;
  if (attr === "dark" || attr === "light") return attr;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function mountPlayground(root: HTMLElement): () => void {
  const {
    reg,
    htmlGrammar,
    bareHtml,
    allLangs,
    allLangEntries,
    allThemes,
    utf8Encoder,
  } = getSharedData();

  const sampleBar = getEl<HTMLElement>(root, "sample-bar");
  const copyHtmlBtn = getEl<HTMLButtonElement>(root, "copy-html-btn");
  const copyHtmlLabel = getEl<HTMLSpanElement>(root, "copy-html-label");
  const clearBtn = getEl<HTMLButtonElement>(root, "clear-btn");
  const paletteLegend = getEl<HTMLDivElement>(root, "palette-legend");
  const statusTiming = getEl<HTMLDivElement>(root, "status-timing");
  const statusCounts = getEl<HTMLDivElement>(root, "status-counts");

  const themeStyleEl = document.createElement("style");
  themeStyleEl.id = "limn-pg-theme-css";
  document.head.append(themeStyleEl);

  let selectedLang = "auto";
  let activeSampleId: string | null = SAMPLES[0]?.id ?? null;
  let committedTheme: Theme = undefinedTheme;
  let activeTheme: Theme = undefinedTheme;
  let lastDarkThemeName = DEFAULT_DARK_THEME;
  let lastLightThemeName = DEFAULT_LIGHT_THEME;
  let lastTokens: readonly Token[] = [];
  let lastResolvedLang = "plain";
  let copyResetTimer: number | undefined;
  let persistTimer: number | undefined;
  let disposed = false;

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
        const val = editor.getValue();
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

  const popovers = createPopovers(root, {
    langEntries: allLangEntries,
    totalLangCount: allLangs.length,
    themes: allThemes,
    getSelectedLang: () => selectedLang,
    getCommittedTheme: () => committedTheme,
    getActiveTheme: () => activeTheme,
    onSelectLang(lang) {
      selectedLang = lang;
      persistState();
      render();
    },
    onPreviewTheme(theme) {
      applyThemeVisuals(theme);
      inspector.render();
    },
    onCommitTheme(theme) {
      commitTheme(theme);
      inspector.render();
    },
  });

  const editor = createEditor(root, {
    getTokens: () => lastTokens,
    getTheme: () => activeTheme,
    isInspecting: () => inspector.isOpen(),
    includePlainInHitTest: () => inspector.includePlain(),
    onInput() {
      if (activeSampleId !== null) {
        activeSampleId = null;
        updateSampleBarActive();
      }
      render();
      editor.updateCursor();
      schedulePersist();
    },
    onCursorMove(pos, scrollInspector) {
      inspector.syncCurrentRow(pos, scrollInspector);
    },
    onHoverToken(start, end) {
      inspector.setHoveredRow(start, end);
    },
    onClearHover() {
      inspector.clearHoveredRow();
    },
  });

  const inspector = createInspector(root, {
    reg,
    htmlGrammar,
    bareHtml,
    getCode: () => editor.getValue(),
    getCursorPos: () => editor.getSelectionStart(),
    getTokens: () => lastTokens,
    getResolvedLang: () => lastResolvedLang,
    getTheme: () => activeTheme,
    onHoverRow(start, end, color) {
      editor.paintSpot(start, end, color, false);
    },
    onLeaveList() {
      if (!editor.isEditorHoverActive()) editor.clearSpot();
    },
    onClickRow(start, end, color) {
      editor.revealSpan(start, end);
      editor.paintSpot(start, end, color, false);
    },
    onCloseOrSwitch() {
      editor.clearSpot();
    },
  });

  function applyThemeVisuals(theme: Theme): void {
    activeTheme = theme;
    root.dataset.scheme = theme.scheme;
    root.style.setProperty("--pg-editor-bg", theme.bg);
    root.style.setProperty("--pg-editor-fg", theme.fg);
    root.style.setProperty("--pg-editor-gutter", theme.numbers);
    themeStyleEl.textContent = `.limn-pg {\n${renderCss(theme)}\n}`;
    popovers.updateThemeTrigger(theme);

    paletteLegend.innerHTML = LEGEND_KINDS.map((k) => {
      const col = theme.tokens[k] || theme.fg;
      const label = `${kindName(k)} ${col}`;
      return `<span class="palette-dot" style="background:${col}" title="${escapeAttr(label)}"></span>`;
    }).join("");
  }

  function commitTheme(theme: Theme, save = true): void {
    committedTheme = theme;
    if (theme.scheme === "dark") {
      lastDarkThemeName = theme.name;
    } else {
      lastLightThemeName = theme.name;
    }
    applyThemeVisuals(theme);
    if (save) {
      try {
        localStorage.setItem(KEY_THEME, theme.name);
      } catch {
        // Ignore restricted storage.
      }
    }
  }

  function render(): void {
    editor.clearSpot();
    const src = editor.getValue();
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

    const lines = editor.renderHighlight(src, tokens);
    popovers.updateLangTrigger(isAuto, resolvedLang);

    statusTiming.innerHTML = isAuto
      ? `<span>detect ${formatMs(detectMs)}</span><span>tokenize ${formatMs(tokenizeMs)}</span>`
      : `<span>tokenize ${formatMs(tokenizeMs)}</span>`;

    const bytes = utf8Encoder.encode(src).byteLength;
    statusCounts.innerHTML =
      `<span>${lines} ${lines === 1 ? "line" : "lines"}</span>` +
      `<span>${tokens.length} ${tokens.length === 1 ? "token" : "tokens"}</span>` +
      `<span>${formatBytes(bytes)}</span>`;

    inspector.render();
  }

  function updateSampleBarFade(): void {
    const canLeft = sampleBar.scrollLeft > 2;
    const canRight =
      sampleBar.scrollLeft + sampleBar.clientWidth < sampleBar.scrollWidth - 2;
    sampleBar.classList.toggle("fade-left", canLeft);
    sampleBar.classList.toggle("fade-right", canRight);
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
    editor.setValue(sample.code);
    render();
    editor.updateCursor();
    if (save) persistState();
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
        editor.focus();
      });
      sampleBar.append(btn);
    }
    requestAnimationFrame(() => {
      if (!disposed) updateSampleBarFade();
    });
  }

  sampleBar.addEventListener("scroll", updateSampleBarFade, { passive: true });

  const onResize = () => {
    popovers.reposition();
    updateSampleBarFade();
  };
  const onPageHide = () => {
    if (persistTimer !== undefined) persistState();
  };
  window.addEventListener("resize", onResize);
  window.addEventListener("pagehide", onPageHide);

  const themeObserver = new MutationObserver(() => {
    const siteScheme = readSiteScheme();
    if (committedTheme.scheme === siteScheme) return;
    const nextName = siteScheme === "dark" ? lastDarkThemeName : lastLightThemeName;
    const fallback = siteScheme === "dark" ? undefinedTheme : githubLight;
    commitTheme(themeByName(nextName) ?? fallback);
    inspector.render();
  });
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });

  copyHtmlBtn.addEventListener("click", async () => {
    const outHtml = new HtmlRenderer({
      theme: activeTheme,
      classes: inspector.useClasses(),
    }).render(editor.getValue(), lastTokens, lastResolvedLang);
    try {
      await navigator.clipboard.writeText(outHtml);
      copyHtmlLabel.textContent = "Copied";
    } catch {
      copyHtmlLabel.textContent = "Copy failed";
    }
    window.clearTimeout(copyResetTimer);
    copyResetTimer = window.setTimeout(() => {
      if (!disposed) copyHtmlLabel.textContent = "Copy HTML";
    }, 1500);
  });

  clearBtn.addEventListener("click", () => {
    activeSampleId = null;
    updateSampleBarActive();
    editor.setValue("");
    render();
    editor.updateCursor();
    persistState();
    editor.focus();
  });

  /* Init */
  let initTheme: Theme | undefined;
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

  if (!initTheme) {
    initTheme = readSiteScheme() === "light" ? githubLight : undefinedTheme;
  }

  if (
    savedLang &&
    (savedLang === "auto" || savedLang === "plain" || allLangs.includes(savedLang))
  ) {
    selectedLang = savedLang;
  }

  commitTheme(initTheme, false);
  renderSampleBar();

  if (savedCode && savedCode.length > 0) {
    activeSampleId = null;
    updateSampleBarActive();
    editor.setValue(savedCode);
    render();
    editor.updateCursor();
  } else if (savedSample && SAMPLES.some((s) => s.id === savedSample)) {
    loadSample(savedSample, false);
  } else {
    loadSample(SAMPLES[0]!.id, false);
  }

  editor.markReady();
  document.fonts?.ready.then(() => {
    if (!disposed) editor.refreshMetrics();
  });

  return () => {
    disposed = true;
    if (persistTimer !== undefined) persistState();
    window.clearTimeout(copyResetTimer);
    window.clearTimeout(persistTimer);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("pagehide", onPageHide);
    themeObserver.disconnect();
    popovers.destroy();
    editor.destroy();
    themeStyleEl.remove();
  };
}
