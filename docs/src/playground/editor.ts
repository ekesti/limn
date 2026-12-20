import { KIND_COUNT, kindName, type Token, TokenKind } from "$limn-js/index.ts";
import type { Theme } from "$limn-js/theme.ts";
import { escapeHtml, getEl } from "./dom.ts";

const OVERSCAN = 30;
const REUSE_MARGIN = 10;

const OPEN_TAGS: readonly string[] = Array.from({ length: KIND_COUNT }, (_, k) =>
  k === TokenKind.Plain ? "" : `<span class="limn-${kindName(k as TokenKind)}">`,
);

function renderTokenSlice(
  src: string,
  tokens: readonly Token[],
  sliceStart: number,
  sliceEnd: number,
  trailingSpace: boolean,
): string {
  if (sliceEnd <= sliceStart) return trailingSpace ? " " : "";

  let lo = 0;
  let hi = tokens.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (tokens[mid]!.end <= sliceStart) lo = mid + 1;
    else hi = mid;
  }

  let out = "";
  let cursor = sliceStart;
  for (let i = lo; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok.start >= sliceEnd) break;
    const s = tok.start < sliceStart ? sliceStart : tok.start;
    const e = tok.end > sliceEnd ? sliceEnd : tok.end;
    if (s > cursor) out += escapeHtml(src.slice(cursor, s));
    if (e > s) {
      const open = OPEN_TAGS[tok.kind]!;
      const text = escapeHtml(src.slice(s, e));
      out += open === "" ? text : open + text + "</span>";
      cursor = e;
    }
  }
  if (cursor < sliceEnd) out += escapeHtml(src.slice(cursor, sliceEnd));
  if (trailingSpace) out += " ";
  return out;
}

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
  readonly renderHighlight: (src: string, tokens: readonly Token[]) => number;
  readonly updateCursor: (scrollInspector?: boolean) => void;
  readonly refreshMetrics: () => void;
  readonly clearSpot: () => void;
  readonly paintSpot: (start: number, end: number, color: string, fromEditor?: boolean) => void;
  readonly revealSpan: (start: number, end: number) => void;
  readonly isEditorHoverActive: () => boolean;
  readonly focus: () => void;
  readonly markReady: () => void;
  readonly destroy: () => void;
}

export function createEditor(root: HTMLElement, cb: EditorCallbacks): EditorController {
  const gutterSizer = getEl<HTMLDivElement>(root, "gutter-sizer");
  const gutterContent = getEl<HTMLDivElement>(root, "gutter-content");
  const editorStage = getEl<HTMLDivElement>(root, "editor-stage");
  const activeLineEl = getEl<HTMLDivElement>(root, "active-line");
  const tokenSpotLayer = getEl<HTMLDivElement>(root, "token-spot-layer");
  const tokenTooltip = getEl<HTMLDivElement>(root, "token-tooltip");
  const highlightContent = getEl<HTMLDivElement>(root, "highlight-content");
  const codeInput = getEl<HTMLTextAreaElement>(root, "code-input");
  const statusCursor = getEl<HTMLSpanElement>(root, "status-cursor");

  let currentSrc = "";
  let currentTokens: readonly Token[] = [];
  let lineStarts: number[] = [0];
  let lastGutterDigits = 2;

  let lineH = 26;
  let padTop = 20;
  let stageHeight = 600;

  let renderedStartLine = 0;
  let renderedEndLine = 0;
  let renderedSliceStart = 0;
  let renderedSliceEnd = 0;

  let activeLineIndex = 0;
  let lastCursorPos = -1;
  let lastCursorText = "";
  let lastScrollTop = -1;
  let lastScrollLeft = -1;

  let hoveredToken: { start: number; end: number; color: string } | null = null;
  let hoveredEditorTokIdx = -1;

  function lineIndexAt(pos: number): number {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (lineStarts[mid]! <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  function getGutterLineEl(lineIdx: number): Element | undefined {
    const rel = lineIdx - renderedStartLine;
    return rel >= 0 && rel < gutterContent.children.length
      ? gutterContent.children[rel]
      : undefined;
  }

  function computeLineStarts(src: string): number {
    const starts: number[] = [0];
    for (let i = 0; i < src.length; i++) {
      if (src.charCodeAt(i) === 10) starts.push(i + 1);
    }
    lineStarts = starts;
    const digits = Math.max(2, String(starts.length).length);
    if (digits !== lastGutterDigits) {
      lastGutterDigits = digits;
      gutterSizer.textContent = "9".repeat(digits);
    }
    return starts.length;
  }

  function applyTransforms(scrollTop: number, scrollLeft: number): void {
    const contentY = renderedStartLine * lineH - scrollTop;
    highlightContent.style.transform = `translate3d(${-scrollLeft}px, ${contentY}px, 0)`;
    gutterContent.style.transform = `translate3d(0, ${contentY}px, 0)`;
    activeLineEl.style.transform = `translate3d(0, ${activeLineIndex * lineH - scrollTop}px, 0)`;
    lastScrollTop = scrollTop;
    lastScrollLeft = scrollLeft;
  }

  function syncViewport(forceContent: boolean): void {
    const scrollTop = codeInput.scrollTop;
    const scrollLeft = codeInput.scrollLeft;
    const totalLines = lineStarts.length;

    const visFirst = Math.max(0, Math.floor((scrollTop - padTop) / lineH));
    const visLast = Math.min(
      totalLines,
      Math.ceil((scrollTop - padTop + stageHeight) / lineH) + 1,
    );

    const needReslice =
      forceContent ||
      renderedEndLine === 0 ||
      (visFirst < renderedStartLine + REUSE_MARGIN && renderedStartLine > 0) ||
      (visLast > renderedEndLine - REUSE_MARGIN && renderedEndLine < totalLines);

    if (needReslice) {
      const nextStart = Math.max(0, visFirst - OVERSCAN);
      const nextEnd = Math.min(totalLines, visLast + OVERSCAN);
      const sliceStart = lineStarts[nextStart] ?? 0;
      const sliceEnd = nextEnd < totalLines ? lineStarts[nextEnd]! - 1 : currentSrc.length;
      const trailingSpace = nextEnd === totalLines && currentSrc.endsWith("\n");

      highlightContent.innerHTML = renderTokenSlice(
        currentSrc,
        currentTokens,
        sliceStart,
        sliceEnd,
        trailingSpace,
      );

      let gHtml = "";
      for (let i = nextStart; i < nextEnd; i++) {
        const cls = i === activeLineIndex ? "gutter-line is-active" : "gutter-line";
        gHtml += `<div class="${cls}">${i + 1}</div>`;
      }
      gutterContent.innerHTML = gHtml;

      renderedStartLine = nextStart;
      renderedEndLine = nextEnd;
      renderedSliceStart = sliceStart;
      renderedSliceEnd = sliceEnd;
    }

    applyTransforms(scrollTop, scrollLeft);
  }

  function refreshMetrics(): void {
    const cs = getComputedStyle(codeInput);
    const nextLineH = parseFloat(cs.lineHeight) || 26;
    const nextPadTop = parseFloat(cs.paddingTop) || 20;
    const nextStageH = editorStage.clientHeight || 600;
    const changed =
      nextLineH !== lineH || nextPadTop !== padTop || nextStageH !== stageHeight;
    lineH = nextLineH;
    padTop = nextPadTop;
    stageHeight = nextStageH;
    if (changed || renderedEndLine > 0) {
      syncViewport(false);
    }
  }

  function clearSpot(): void {
    if (!hoveredToken && hoveredEditorTokIdx === -1 && tokenTooltip.hidden) return;
    hoveredToken = null;
    hoveredEditorTokIdx = -1;
    tokenSpotLayer.innerHTML = "";
    tokenTooltip.hidden = true;
    cb.onClearHover();
  }

  function getTokenClientRects(start: number, end: number): DOMRectList | null {
    if (end <= start || end <= renderedSliceStart || start >= renderedSliceEnd) return null;

    const relStart = Math.max(0, start - renderedSliceStart);
    const relEnd = Math.min(renderedSliceEnd - renderedSliceStart, end - renderedSliceStart);
    if (relEnd <= relStart) return null;

    const walker = document.createTreeWalker(highlightContent, NodeFilter.SHOW_TEXT);
    let pos = 0;
    let startNode: Text | null = null;
    let startOff = 0;
    let endNode: Text | null = null;
    let endOff = 0;

    let node = walker.nextNode() as Text | null;
    while (node) {
      const len = node.data.length;
      const nextPos = pos + len;
      if (startNode === null && nextPos > relStart) {
        startNode = node;
        startOff = relStart - pos;
      }
      if (nextPos >= relEnd) {
        endNode = node;
        endOff = relEnd - pos;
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

    const relY = clientY - stageRect.top + codeInput.scrollTop - padTop;
    const lineIdx = Math.floor(relY / lineH);
    if (lineIdx < renderedStartLine || lineIdx >= renderedEndLine) return null;

    const lineStart = lineStarts[lineIdx]!;
    const lineEnd =
      lineIdx + 1 < lineStarts.length ? lineStarts[lineIdx + 1]! - 1 : currentSrc.length;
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
    syncViewport(false);
    if (!tokenTooltip.hidden) tokenTooltip.hidden = true;
    if (hoveredToken) {
      paintTokenRects(hoveredToken.start, hoveredToken.end, hoveredToken.color);
    }
  }

  function updateCursor(scrollInspector = true): void {
    const pos = codeInput.selectionStart ?? 0;
    const scrollTop = codeInput.scrollTop;
    const scrollLeft = codeInput.scrollLeft;

    if (pos === lastCursorPos && scrollTop === lastScrollTop && scrollLeft === lastScrollLeft) {
      return;
    }
    lastCursorPos = pos;

    const nextIdx = lineIndexAt(pos);
    const col = pos - lineStarts[nextIdx]! + 1;
    const cursorText = `Ln ${nextIdx + 1}, Col ${col}`;
    if (cursorText !== lastCursorText) {
      lastCursorText = cursorText;
      statusCursor.textContent = cursorText;
    }

    if (nextIdx !== activeLineIndex) {
      getGutterLineEl(activeLineIndex)?.classList.remove("is-active");
      activeLineIndex = nextIdx;
      getGutterLineEl(activeLineIndex)?.classList.add("is-active");
    }

    if (scrollTop !== lastScrollTop || scrollLeft !== lastScrollLeft) {
      syncViewport(false);
    } else {
      activeLineEl.style.transform = `translate3d(0, ${activeLineIndex * lineH - scrollTop}px, 0)`;
    }

    cb.onCursorMove(pos, scrollInspector);
  }

  function revealSpan(start: number, end: number): void {
    const targetLine = lineIndexAt(start);
    const lineTop = padTop + targetLine * lineH;
    const padY = 28;
    const padX = 32;

    let nextTop = codeInput.scrollTop;
    if (lineTop < nextTop + padY || lineTop + lineH > nextTop + stageHeight - padY) {
      nextTop = Math.max(0, lineTop - stageHeight * 0.32);
      codeInput.scrollTop = nextTop;
    }

    syncViewport(false);

    const rects = getTokenClientRects(start, end);
    if (rects && rects.length > 0) {
      const stageRect = editorStage.getBoundingClientRect();
      const r = rects[0]!;
      let nextLeft = codeInput.scrollLeft;
      if (r.left < stageRect.left + padX) {
        nextLeft = Math.max(0, nextLeft - (stageRect.left + padX + 24 - r.left));
      } else if (r.right > stageRect.right - padX) {
        nextLeft = nextLeft + (r.right - (stageRect.right - padX - 24));
      }
      if (nextLeft !== codeInput.scrollLeft) {
        codeInput.scrollLeft = nextLeft;
        syncViewport(false);
      }
    }

    codeInput.focus({ preventScroll: true });
    codeInput.setSelectionRange(start, end);
    lastCursorPos = -1;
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
    lastCursorPos = -1;
    updateCursor();
  }

  const resizeObserver = new ResizeObserver(() => refreshMetrics());
  resizeObserver.observe(editorStage);

  const onSelectionChange = () => {
    if (document.activeElement === codeInput) updateCursor(true);
  };

  codeInput.addEventListener("input", () => cb.onInput());
  codeInput.addEventListener("scroll", syncScroll, { passive: true });
  codeInput.addEventListener("mousedown", () => queueMicrotask(() => updateCursor(true)));
  codeInput.addEventListener("keyup", () => updateCursor(true));
  codeInput.addEventListener("click", () => updateCursor(true));
  codeInput.addEventListener("select", () => updateCursor(true));
  document.addEventListener("selectionchange", onSelectionChange);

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

  refreshMetrics();

  return {
    getValue: () => codeInput.value,
    getSelectionStart: () => codeInput.selectionStart ?? 0,
    setValue(code: string) {
      codeInput.value = code;
      codeInput.setSelectionRange(0, 0);
      codeInput.scrollTop = 0;
      codeInput.scrollLeft = 0;
      activeLineIndex = 0;
      lastCursorPos = -1;
    },
    renderHighlight(src: string, tokens: readonly Token[]): number {
      currentSrc = src;
      currentTokens = tokens;
      const lines = computeLineStarts(src);
      if (activeLineIndex >= lines) activeLineIndex = lines - 1;
      lastCursorPos = -1;
      syncViewport(true);
      return lines;
    },
    updateCursor,
    refreshMetrics,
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
    destroy() {
      resizeObserver.disconnect();
      document.removeEventListener("selectionchange", onSelectionChange);
    },
  };
}
