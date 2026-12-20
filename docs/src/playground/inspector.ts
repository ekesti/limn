import {
  type Grammar,
  kindName,
  type Registry,
  type Token,
  TokenKind,
  tokenize,
} from "$limn-js/index.ts";
import { HtmlRenderer } from "$limn-js/render/index.ts";
import type { Theme } from "$limn-js/theme.ts";
import { escapeAttr, escapeHtml, escapeVisible, getEl } from "./dom.ts";

const MAX_INSPECT_TOKENS = 400;

export interface InspectorCallbacks {
  readonly reg: Registry;
  readonly htmlGrammar: Grammar | undefined;
  readonly bareHtml: HtmlRenderer;
  readonly getCode: () => string;
  readonly getCursorPos: () => number;
  readonly getTokens: () => readonly Token[];
  readonly getResolvedLang: () => string;
  readonly getTheme: () => Theme;
  readonly onHoverRow: (start: number, end: number, color: string) => void;
  readonly onLeaveList: () => void;
  readonly onClickRow: (start: number, end: number, color: string) => void;
  readonly onCloseOrSwitch: () => void;
}

export interface InspectorController {
  readonly isOpen: () => boolean;
  readonly includePlain: () => boolean;
  readonly useClasses: () => boolean;
  readonly render: () => void;
  readonly syncCurrentRow: (pos: number, scrollIntoView: boolean) => void;
  readonly setHoveredRow: (start: number, end: number) => void;
  readonly clearHoveredRow: () => void;
}

export function createInspector(root: HTMLElement, cb: InspectorCallbacks): InspectorController {
  const inspectBtn = getEl<HTMLButtonElement>(root, "inspect-btn");
  const inspectorPanel = getEl<HTMLElement>(root, "inspector-panel");
  const tabTokens = getEl<HTMLButtonElement>(root, "tab-tokens");
  const tabHtml = getEl<HTMLButtonElement>(root, "tab-html");
  const panelTokens = getEl<HTMLDivElement>(root, "panel-tokens");
  const panelHtml = getEl<HTMLDivElement>(root, "panel-html");
  const optPlainWrap = getEl<HTMLLabelElement>(root, "opt-plain-wrap");
  const optClassesWrap = getEl<HTMLLabelElement>(root, "opt-classes-wrap");
  const showPlainCheck = getEl<HTMLInputElement>(root, "show-plain-check");
  const htmlClassesCheck = getEl<HTMLInputElement>(root, "html-classes-check");
  const tokenList = getEl<HTMLDivElement>(root, "token-list");
  const htmlPreview = getEl<HTMLPreElement>(root, "html-preview");

  let activeTab: "tokens" | "html" = "tokens";
  let hoveredTokenRow: HTMLElement | null = null;
  let currentTokenRow: HTMLElement | null = null;

  function clearHoveredRow(): void {
    if (hoveredTokenRow) {
      hoveredTokenRow.classList.remove("is-hovered");
      hoveredTokenRow = null;
    }
  }

  function setHoveredRow(start: number, end: number): void {
    clearHoveredRow();
    if (inspectorPanel.hidden || activeTab !== "tokens") return;
    const row = tokenList.querySelector<HTMLElement>(
      `.token-row[data-start="${start}"][data-end="${end}"]`,
    );
    if (row) {
      hoveredTokenRow = row;
      hoveredTokenRow.classList.add("is-hovered");
    }
  }

  function syncCurrentRow(pos: number, scrollIntoView: boolean): void {
    if (inspectorPanel.hidden || activeTab !== "tokens") return;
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

  function render(): void {
    if (inspectorPanel.hidden) return;
    const src = cb.getCode();
    const tokens = cb.getTokens();
    const theme = cb.getTheme();

    if (activeTab === "tokens") {
      const showPlain = showPlainCheck.checked;
      const filtered: Token[] = [];
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i]!;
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
        const color = theme.tokens[tok.kind] || theme.fg;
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
      syncCurrentRow(cb.getCursorPos(), false);
      return;
    }

    const outHtml = new HtmlRenderer({
      theme,
      classes: htmlClassesCheck.checked,
    }).render(src, tokens, cb.getResolvedLang());
    const htmlToks = tokenize(outHtml, cb.htmlGrammar, cb.reg);
    htmlPreview.innerHTML = cb.bareHtml.render(outHtml, htmlToks);
  }

  function setTab(tab: "tokens" | "html"): void {
    activeTab = tab;
    const isTokens = tab === "tokens";
    tabTokens.setAttribute("aria-selected", String(isTokens));
    tabHtml.setAttribute("aria-selected", String(!isTokens));
    panelTokens.hidden = !isTokens;
    panelHtml.hidden = isTokens;
    optPlainWrap.hidden = !isTokens;
    optClassesWrap.hidden = isTokens;
    render();
  }

  inspectBtn.addEventListener("click", () => {
    const open = inspectorPanel.hidden;
    inspectorPanel.hidden = !open;
    inspectBtn.setAttribute("aria-pressed", String(open));
    if (open) {
      render();
    } else {
      cb.onCloseOrSwitch();
    }
  });

  tabTokens.addEventListener("click", () => setTab("tokens"));
  tabHtml.addEventListener("click", () => {
    cb.onCloseOrSwitch();
    setTab("html");
  });
  showPlainCheck.addEventListener("change", render);
  htmlClassesCheck.addEventListener("change", render);

  tokenList.addEventListener("mouseover", (e) => {
    const row = (e.target as HTMLElement | null)?.closest<HTMLElement>(".token-row");
    if (!row) return;
    const start = Number(row.dataset.start);
    const end = Number(row.dataset.end);
    const color = row.dataset.color || cb.getTheme().fg;
    if (Number.isNaN(start) || Number.isNaN(end)) return;
    clearHoveredRow();
    cb.onHoverRow(start, end, color);
  });

  tokenList.addEventListener("mouseleave", () => cb.onLeaveList());

  tokenList.addEventListener("click", (e) => {
    const row = (e.target as HTMLElement | null)?.closest<HTMLElement>(".token-row");
    if (!row) return;
    const start = Number(row.dataset.start);
    const end = Number(row.dataset.end);
    const color = row.dataset.color || cb.getTheme().fg;
    if (Number.isNaN(start) || Number.isNaN(end)) return;
    cb.onClickRow(start, end, color);
    currentTokenRow?.classList.remove("is-current");
    currentTokenRow = row;
    currentTokenRow.classList.add("is-current");
  });

  return {
    isOpen: () => !inspectorPanel.hidden,
    includePlain: () => showPlainCheck.checked,
    useClasses: () => htmlClassesCheck.checked,
    render,
    syncCurrentRow,
    setHoveredRow,
    clearHoveredRow,
  };
}
