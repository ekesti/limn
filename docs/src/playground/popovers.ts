import type { Theme } from "$limn-js/theme.ts";
import { escapeHtml, getEl, SWATCH_KINDS, themeSwatchColors } from "./dom.ts";

export interface LangEntry {
  readonly name: string;
  readonly aliases: readonly string[];
}

export interface PopoverCallbacks {
  readonly langEntries: readonly LangEntry[];
  readonly totalLangCount: number;
  readonly themes: readonly Theme[];
  readonly getSelectedLang: () => string;
  readonly getCommittedTheme: () => Theme;
  readonly getActiveTheme: () => Theme;
  readonly onSelectLang: (lang: string) => void;
  readonly onPreviewTheme: (theme: Theme) => void;
  readonly onCommitTheme: (theme: Theme) => void;
}

export interface PopoversController {
  readonly close: (restoreTheme?: boolean) => void;
  readonly updateLangTrigger: (isAuto: boolean, resolvedLang: string) => void;
  readonly updateThemeTrigger: (theme: Theme) => void;
  readonly reposition: () => void;
  readonly destroy: () => void;
}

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

export function createPopovers(root: HTMLElement, cb: PopoverCallbacks): PopoversController {
  const langTrigger = getEl<HTMLButtonElement>(root, "lang-trigger");
  const autoDot = getEl<HTMLSpanElement>(root, "auto-dot");
  const langTriggerLabel = getEl<HTMLSpanElement>(root, "lang-trigger-label");
  const langTriggerSep = getEl<HTMLSpanElement>(root, "lang-trigger-sep");
  const langTriggerChip = getEl<HTMLSpanElement>(root, "lang-trigger-chip");
  const langPopover = getEl<HTMLDivElement>(root, "lang-popover");
  const langSearch = getEl<HTMLInputElement>(root, "lang-search");
  const langQuick = getEl<HTMLDivElement>(root, "lang-quick");
  const langGrid = getEl<HTMLDivElement>(root, "lang-grid");

  const themeTrigger = getEl<HTMLButtonElement>(root, "theme-trigger");
  const themeTriggerDots = getEl<HTMLSpanElement>(root, "theme-trigger-dots");
  const themeTriggerLabel = getEl<HTMLSpanElement>(root, "theme-trigger-label");
  const themePopover = getEl<HTMLDivElement>(root, "theme-popover");
  const themeSearch = getEl<HTMLInputElement>(root, "theme-search");
  const themeList = getEl<HTMLDivElement>(root, "theme-list");

  langSearch.placeholder = `Search ${cb.totalLangCount} languages...`;
  themeSearch.placeholder = `Search ${cb.themes.length} themes...`;

  function close(restoreTheme = true): void {
    const wasThemeOpen = !themePopover.hidden;
    langPopover.hidden = true;
    themePopover.hidden = true;
    langTrigger.setAttribute("aria-expanded", "false");
    themeTrigger.setAttribute("aria-expanded", "false");

    if (
      restoreTheme &&
      wasThemeOpen &&
      cb.getActiveTheme().name !== cb.getCommittedTheme().name
    ) {
      cb.onPreviewTheme(cb.getCommittedTheme());
    }
  }

  function renderLangPopover(query: string): void {
    const q = query.trim().toLowerCase();
    const selectedLang = cb.getSelectedLang();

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
        close();
        cb.onSelectLang(item.val);
      });
      langQuick.append(btn);
    }

    const matches = q
      ? cb.langEntries
          .map((entry) => {
            const hit = matchLangEntry(entry, q);
            return hit ? { entry, ...hit } : null;
          })
          .filter(
            (x): x is { entry: LangEntry; rank: number; matchedAlias?: string } => x !== null,
          )
          .sort((a, b) => a.rank - b.rank || a.entry.name.localeCompare(b.entry.name))
      : cb.langEntries.map((entry) => ({ entry, rank: 0, matchedAlias: undefined }));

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
        close();
        cb.onSelectLang(entry.name);
      });
      langGrid.append(btn);
    }
  }

  function renderThemePopover(query: string): void {
    const q = query.trim().toLowerCase();
    const matches = q ? cb.themes.filter((t) => t.name.includes(q)) : cb.themes;
    const darks = matches.filter((t) => t.scheme === "dark");
    const lights = matches.filter((t) => t.scheme === "light");
    const committed = cb.getCommittedTheme();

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
        btn.setAttribute("aria-selected", String(committed.name === t.name));

        const dots = themeSwatchColors(t, SWATCH_KINDS)
          .map((c) => `<span class="theme-chip-dot" style="background:${c}"></span>`)
          .join("");
        btn.innerHTML =
          `<span class="theme-chip" style="background:${t.bg}">${dots}</span>` +
          `<span class="theme-option-name">${escapeHtml(t.name)}</span>`;

        const preview = () => {
          if (cb.getActiveTheme().name !== t.name) {
            cb.onPreviewTheme(t);
          }
        };
        btn.addEventListener("mouseenter", preview);
        btn.addEventListener("focus", preview);
        btn.addEventListener("click", () => {
          close(false);
          cb.onCommitTheme(t);
        });
        themeList.append(btn);
      }
    };

    appendGroup("Dark", darks);
    appendGroup("Light", lights);
  }

  function openLangPopover(): void {
    const opening = langPopover.hidden;
    close();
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
    close();
    if (!opening) return;
    themeSearch.value = "";
    renderThemePopover("");
    themePopover.hidden = false;
    clampPopover(themePopover, themeTrigger);
    themeTrigger.setAttribute("aria-expanded", "true");
    if (!isCoarsePointer()) themeSearch.focus();
  }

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
    if (!themePopover.hidden && cb.getActiveTheme().name !== cb.getCommittedTheme().name) {
      cb.onPreviewTheme(cb.getCommittedTheme());
    }
  });

  wirePopoverArrows(langPopover, langSearch, ".lang-option");
  wirePopoverArrows(themePopover, themeSearch, ".theme-option");

  langSearch.addEventListener("input", () => renderLangPopover(langSearch.value));
  langSearch.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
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
      close(true);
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

  const onDocClick = () => close(true);
  const onDocKeydown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && (!langPopover.hidden || !themePopover.hidden)) {
      const wasLang = !langPopover.hidden;
      close(true);
      (wasLang ? langTrigger : themeTrigger).focus();
    }
  };

  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onDocKeydown);

  return {
    close,
    updateLangTrigger(isAuto: boolean, resolvedLang: string) {
      if (isAuto) {
        autoDot.hidden = false;
        langTriggerLabel.textContent = "Auto";
        langTriggerLabel.classList.remove("is-manual");
        langTriggerSep.hidden = false;
        langTriggerChip.hidden = false;
        langTriggerChip.textContent = resolvedLang;
      } else {
        autoDot.hidden = true;
        langTriggerLabel.textContent = resolvedLang;
        langTriggerLabel.classList.add("is-manual");
        langTriggerSep.hidden = true;
        langTriggerChip.hidden = true;
      }
    },
    updateThemeTrigger(theme: Theme) {
      themeTriggerLabel.textContent = theme.name;
      themeTriggerDots.innerHTML = themeSwatchColors(theme, SWATCH_KINDS)
        .map((c) => `<span class="swatch-dot" style="background:${c}"></span>`)
        .join("");
    },
    reposition() {
      if (!langPopover.hidden) clampPopover(langPopover, langTrigger);
      if (!themePopover.hidden) clampPopover(themePopover, themeTrigger);
    },
    destroy() {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onDocKeydown);
    },
  };
}
