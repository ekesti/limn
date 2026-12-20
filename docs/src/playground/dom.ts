import { TokenKind } from "$limn-js/index.ts";
import type { Theme } from "$limn-js/theme.ts";

export const SWATCH_KINDS: readonly TokenKind[] = [
  TokenKind.Keyword,
  TokenKind.Func,
  TokenKind.String,
  TokenKind.Type,
];

export const LEGEND_KINDS: readonly TokenKind[] = [
  TokenKind.Keyword,
  TokenKind.Func,
  TokenKind.String,
  TokenKind.Type,
  TokenKind.Number,
  TokenKind.Comment,
];

export function getEl<T extends HTMLElement>(root: ParentNode, id: string): T {
  const el = root.querySelector<T>(`#${CSS.escape(id)}`);
  if (!el) throw new Error(`Missing element #${id}`);
  return el;
}

export function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function escapeAttr(s: string): string {
  return escapeHtml(s).replaceAll('"', "&quot;");
}

export function escapeVisible(s: string): string {
  return s
    .replaceAll("\\", "\\\\")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
}

export function formatMs(ms: number): string {
  if (ms < 0.01) return "<0.01 ms";
  if (ms < 10) return `${ms.toFixed(2)} ms`;
  return `${ms.toFixed(1)} ms`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function themeSwatchColors(theme: Theme, kinds: readonly TokenKind[]): string[] {
  return kinds.map((k) => theme.tokens[k] || theme.fg);
}
