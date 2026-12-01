import { kindName, type Token, TokenKind } from "../js/src/index.ts";
import type { Theme } from "../js/src/theme.ts";
import { getEl } from "./dom.ts";

export interface EditorCallbacks {
  readonly getTokens: () => readonly Token[];
  readonly getTheme: () => Theme;
  readonly isInspecting: () => boolean;
  readonly includePlainInHitTest: () => boolean;
  readonly onInput: () => void;
  readonly onCursorMove: (pos: number, scrollInspector: boolean) => void;
  readonly onHoverToken: (start: number, end: number) => void;
  readonly onClearHover: () => void;
}

export interface EditorController {
  readonly getValue: () => string;
  readonly getSelectionStart: () => number;
  readonly setValue: (code: string) => void;
  readonly renderHighlight: (src: string, renderedHtml: string) => number;
  readonly updateCursor: (scrollInspector?: boolean) => void;
  readonly positionActiveLine: () => void;
  readonly clearSpot: () => void;
  readonly paintSpot: (start: number, end: number, color: string, fromEditor?: boolean) => void;
  readonly revealSpan: (start: number, end: number) => void;
  readonly isEditorHoverActive: () => boolean;
  readonly focus: () => void;
  readonly markReady: () => void;
}

export function createEditor(cb: EditorCallbacks): EditorController {
  const gutter = getEl<HTMLDivElement>("gutter");
  const editorStage = getEl<HTMLDivElement>("editor-stage");
  const activeLineEl = getEl<HTMLDivElement>("active-line");
  const tokenSpotLayer = getEl<HTMLDivElement>("token-spot-layer");
  const tokenTooltip = getEl<HTMLDivElement>("token-tooltip");
  const highlightLayer = getEl<HTMLPreElement>("highlight-layer");
  const codeInput = getEl<HTMLTextAreaElement>("code-input");
  const statusCursor = getEl<HTMLSpanElement>("status-cursor");

  let lastLineCount = 0;
  let activeLineIndex = 0;
  let hoveredToken: { start: number; end: number; color: string } | null = null;
  let hoveredEditorTokIdx = -1;
  let lineStarts: number[] = [0];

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
    const lineH = parseFloat(getComputedStyle(codeInput).lineHeight) || 25.8;
    const y = activeLineIndex * lineH - codeInput.scrollTop;
    activeLineEl.style.transform = `translateY(${y}px)`;
  }

  function clearSpot(): void {
    hoveredToken = null;
    hoveredEditorTokIdx = -1;
    tokenSpotLayer.innerHTML = "";
    tokenTooltip.hidden = true;
    cb.onClearHover();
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

  function paintTokenRects(start: number, end: number, color: string): DOMRect | null {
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
    const theme = cb.getTheme();
    const name = kindName(tok.kind);
    const color = theme.tokens[tok.kind] || theme.fg;
    const hex = theme.tokens[tok.kind] || "";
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

  function hitTestEditorToken(
    clientX: number,
    clientY: number,
  ): { idx: number; rect: DOMRect } | null {
    const tokens = cb.getTokens();
    if (tokens.length === 0) return null;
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

    let lo = 0;
    let hi = tokens.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (tokens[mid]!.end <= lineStart) lo = mid + 1;
      else hi = mid;
    }

    const includePlain = cb.includePlainInHitTest();
    for (let i = lo; i < tokens.length; i++) {
      const tok = tokens[i]!;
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

  function syncScroll(): void {
    highlightLayer.scrollTop = codeInput.scrollTop;
    highlightLayer.scrollLeft = codeInput.scrollLeft;
    gutter.scrollTop = codeInput.scrollTop;
    positionActiveLine();
    tokenTooltip.hidden = true;
    if (hoveredToken) {
      paintTokenRects(hoveredToken.start, hoveredToken.end, hoveredToken.color);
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
    cb.onCursorMove(pos, scrollInspector);
  }

  function revealSpan(start: number, end: number): void {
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

  codeInput.addEventListener("input", () => cb.onInput());
  codeInput.addEventListener("scroll", syncScroll);
  codeInput.addEventListener("keyup", () => updateCursor(true));
  codeInput.addEventListener("click", () => updateCursor(true));
  codeInput.addEventListener("select", () => updateCursor(true));

  codeInput.addEventListener("mousemove", (e) => {
    if (!cb.isInspecting() || e.buttons !== 0) {
      if (hoveredEditorTokIdx !== -1) clearSpot();
      return;
    }
    const hit = hitTestEditorToken(e.clientX, e.clientY);
    if (!hit) {
      if (hoveredEditorTokIdx !== -1) clearSpot();
      return;
    }
    if (hit.idx === hoveredEditorTokIdx) return;
    hoveredEditorTokIdx = hit.idx;
    const tok = cb.getTokens()[hit.idx]!;
    const theme = cb.getTheme();
    const color = theme.tokens[tok.kind] || theme.fg;
    hoveredToken = { start: tok.start, end: tok.end, color };
    paintTokenRects(tok.start, tok.end, color);
    showTokenTooltip(tok, hit.rect);
    cb.onHoverToken(tok.start, tok.end);
  });

  codeInput.addEventListener("mouseleave", () => {
    if (hoveredEditorTokIdx !== -1) clearSpot();
  });

  codeInput.addEventListener("keydown", (e) => {
    if (hoveredEditorTokIdx !== -1) clearSpot();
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

  return {
    getValue: () => codeInput.value,
    getSelectionStart: () => codeInput.selectionStart ?? 0,
    setValue(code: string) {
      codeInput.value = code;
      codeInput.setSelectionRange(0, 0);
      codeInput.scrollTop = 0;
      codeInput.scrollLeft = 0;
    },
    renderHighlight(src: string, renderedHtml: string): number {
      highlightLayer.innerHTML = src.endsWith("\n") ? `${renderedHtml} ` : renderedHtml;
      const lines = updateGutter(src);
      syncScroll();
      return lines;
    },
    updateCursor,
    positionActiveLine,
    clearSpot,
    paintSpot(start: number, end: number, color: string, fromEditor = false) {
      if (!fromEditor) {
        if (
          hoveredToken &&
          hoveredToken.start === start &&
          hoveredToken.end === end &&
          hoveredEditorTokIdx === -1
        ) {
          return;
        }
        hoveredEditorTokIdx = -1;
        tokenTooltip.hidden = true;
      }
      hoveredToken = { start, end, color };
      paintTokenRects(start, end, color);
    },
    revealSpan,
    isEditorHoverActive: () => hoveredEditorTokIdx !== -1,
    focus: () => codeInput.focus(),
    markReady: () => editorStage.classList.add("is-ready"),
  };
}
