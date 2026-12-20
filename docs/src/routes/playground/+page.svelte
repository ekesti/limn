<script lang="ts">
  import { SeoHead } from "@ekesti/prophecy/ui";
  import { onMount } from "svelte";
  import { mountPlayground } from "$playground/mount.ts";
  import "$playground/style.css";

  let rootEl = $state<HTMLElement | undefined>(undefined);

  onMount(() => {
    if (!rootEl) return;
    return mountPlayground(rootEl);
  });
</script>

<SeoHead
  title="Playground · limn"
  description="Interactive browser playground for limn, a synchronous lexical syntax highlighter with 183 languages, 25 themes, and offline language detection."
  canonical="https://limn.ekesti.dev/playground"
  openGraph={{
    type: "website",
    title: "Playground · limn",
    description:
      "Try limn's built-in languages, themes, and real-time language detection in the browser.",
    url: "https://limn.ekesti.dev/playground",
    siteName: "limn",
  }}
/>

<main id="p-main-content" class="limn-pg" data-scheme="dark" bind:this={rootEl}>
  <section class="workbench" aria-label="Interactive syntax highlighter">
    <div class="frame-header">
      <div class="frame-header-left">
        <div class="picker-wrap">
          <button
            id="lang-trigger"
            class="ghost-btn picker-trigger"
            type="button"
            aria-haspopup="dialog"
            aria-expanded="false"
            aria-controls="lang-popover"
          >
            <span class="live-dot" id="auto-dot" aria-hidden="true"></span>
            <span class="picker-prefix" id="lang-trigger-label">Auto</span>
            <span class="picker-sep" id="lang-trigger-sep" aria-hidden="true">/</span>
            <span class="picker-value" id="lang-trigger-chip">rs</span>
            <svg class="chev" viewBox="0 0 12 12" aria-hidden="true">
              <path
                d="M3 4.5 6 7.5 9 4.5"
                fill="none"
                stroke="currentColor"
                stroke-width="1.35"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>

          <div
            id="lang-popover"
            class="popover lang-popover"
            role="dialog"
            aria-label="Select language"
            hidden
          >
            <div class="popover-search-wrap">
              <input
                id="lang-search"
                class="popover-search"
                type="search"
                placeholder="Search languages..."
                autocomplete="off"
                spellcheck="false"
              />
            </div>
            <div class="lang-quick" id="lang-quick"></div>
            <div class="lang-grid" id="lang-grid" role="listbox" aria-label="Languages"></div>
          </div>
        </div>

        <span class="header-divider" aria-hidden="true"></span>

        <div class="picker-wrap">
          <button
            id="theme-trigger"
            class="ghost-btn picker-trigger"
            type="button"
            aria-haspopup="dialog"
            aria-expanded="false"
            aria-controls="theme-popover"
          >
            <span class="swatch-dots" id="theme-trigger-dots" aria-hidden="true"></span>
            <span class="picker-name" id="theme-trigger-label">undefined-theme</span>
            <svg class="chev" viewBox="0 0 12 12" aria-hidden="true">
              <path
                d="M3 4.5 6 7.5 9 4.5"
                fill="none"
                stroke="currentColor"
                stroke-width="1.35"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>

          <div
            id="theme-popover"
            class="popover theme-popover"
            role="dialog"
            aria-label="Select theme"
            hidden
          >
            <div class="popover-search-wrap">
              <input
                id="theme-search"
                class="popover-search"
                type="search"
                placeholder="Search themes..."
                autocomplete="off"
                spellcheck="false"
              />
            </div>
            <div class="theme-list" id="theme-list" role="listbox" aria-label="Themes"></div>
          </div>
        </div>
      </div>

      <div class="frame-header-right">
        <button
          id="inspect-btn"
          class="ghost-btn"
          type="button"
          aria-pressed="false"
          aria-controls="inspector-panel"
        >
          <svg class="ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect
              x="1.75"
              y="2.5"
              width="12.5"
              height="11"
              rx="2"
              stroke="currentColor"
              stroke-width="1.3"
            />
            <path d="M9.5 2.5v11" stroke="currentColor" stroke-width="1.3" />
          </svg>
          <span>Inspect</span>
        </button>

        <button id="copy-html-btn" class="ghost-btn action-copy" type="button">
          <svg class="ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect
              x="5.25"
              y="5.25"
              width="8"
              height="8"
              rx="1.5"
              stroke="currentColor"
              stroke-width="1.3"
            />
            <path
              d="M10.75 5.25V3.5a1.5 1.5 0 0 0-1.5-1.5H3.5A1.5 1.5 0 0 0 2 3.5v5.75a1.5 1.5 0 0 0 1.5 1.5h1.75"
              stroke="currentColor"
              stroke-width="1.3"
            />
          </svg>
          <span id="copy-html-label">Copy HTML</span>
        </button>

        <span class="header-divider" aria-hidden="true"></span>

        <button id="clear-btn" class="ghost-btn" type="button">Clear</button>
      </div>
    </div>

    <nav class="sample-bar" id="sample-bar" aria-label="Code samples"></nav>

    <div class="workbench-body">
      <div class="editor-pane">
        <div class="gutter" id="gutter" aria-hidden="true">
          <div class="gutter-sizer" id="gutter-sizer">99</div>
          <div class="gutter-content" id="gutter-content"></div>
        </div>
        <div class="editor-stage" id="editor-stage">
          <div class="active-line" id="active-line" aria-hidden="true"></div>
          <div class="token-spot-layer" id="token-spot-layer" aria-hidden="true"></div>
          <div class="token-tooltip" id="token-tooltip" role="tooltip" hidden></div>
          <div class="highlight-layer" id="highlight-layer" aria-hidden="true">
            <div class="highlight-content" id="highlight-content"></div>
          </div>
          <textarea
            id="code-input"
            class="code-input"
            spellcheck="false"
            autocapitalize="off"
            autocomplete="off"
            autocorrect="off"
            wrap="off"
            placeholder="Type or paste code to highlight..."
            aria-label="Source code editor"
          ></textarea>
        </div>
      </div>

      <aside
        id="inspector-panel"
        class="inspector"
        aria-label="Token and HTML inspector"
        hidden
      >
        <div class="inspector-header">
          <div class="tabs" role="tablist" aria-label="Inspector view">
            <button
              id="tab-tokens"
              class="tab"
              type="button"
              role="tab"
              aria-selected="true"
              aria-controls="panel-tokens"
            >
              Tokens
            </button>
            <button
              id="tab-html"
              class="tab"
              type="button"
              role="tab"
              aria-selected="false"
              aria-controls="panel-html"
            >
              HTML
            </button>
          </div>

          <div class="inspector-options">
            <label id="opt-plain-wrap" class="check-label">
              <input id="show-plain-check" type="checkbox" />
              <span>Include Plain</span>
            </label>
            <label id="opt-classes-wrap" class="check-label" hidden>
              <input id="html-classes-check" type="checkbox" />
              <span>Classes</span>
            </label>
          </div>
        </div>

        <div
          id="panel-tokens"
          class="inspector-body"
          role="tabpanel"
          aria-labelledby="tab-tokens"
        >
          <div id="token-list" class="token-list"></div>
        </div>

        <div
          id="panel-html"
          class="inspector-body"
          role="tabpanel"
          aria-labelledby="tab-html"
          hidden
        >
          <pre class="html-preview" id="html-preview"></pre>
        </div>
      </aside>
    </div>

    <footer class="frame-footer" role="status" aria-live="off">
      <div class="footer-group">
        <div class="palette-legend" id="palette-legend" aria-hidden="true"></div>
        <div id="status-timing" class="footer-metrics"></div>
      </div>
      <div class="footer-group">
        <div id="status-counts" class="footer-metrics"></div>
        <span id="status-cursor" class="footer-cursor">Ln 1, Col 1</span>
      </div>
    </footer>
  </section>
</main>
