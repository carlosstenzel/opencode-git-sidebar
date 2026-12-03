export const css = `
.gs-root {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px;
  min-height: 0;
  height: 100%;
}
.gs-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
  background: color-mix(in srgb, currentColor 4%, transparent);
}
.gs-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.gs-repo {
  font-weight: 650;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gs-branch {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 12%, transparent);
  border: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  font-size: 11px;
  white-space: nowrap;
}
.gs-chips {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.gs-chip {
  padding: 1px 6px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
  font-size: 11px;
  opacity: 0.85;
  white-space: nowrap;
}
.gs-tabs {
  display: flex;
  gap: 4px;
  min-width: 0;
  flex-wrap: nowrap;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, currentColor 28%, transparent) transparent;
}
.gs-tabs::-webkit-scrollbar {
  height: 4px;
}
.gs-tabs::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 22%, transparent);
}
.gs-tabs::-webkit-scrollbar-track {
  background: transparent;
}
.gs-tab {
  flex-shrink: 0;
  white-space: nowrap;
}
.gs-toolbar {
  display: flex;
  align-items: center;
  gap: 3px 4px;
  flex-wrap: wrap;
}
.gs-branchbar {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.gs-branchfilter {
  flex: 1;
  min-width: 0;
}
.gs-graph {
  /* Lane hues picked to clear 3:1 against both a white and a near-black row
     background; hosts can retune them with these custom properties. */
  --gs-lane-0: #2563eb;
  --gs-lane-1: #0d9488;
  --gs-lane-2: #8b5cf6;
  --gs-lane-3: #c2410c;
  --gs-lane-4: #db2777;
}
/* One canvas for the whole list: absolutely positioned and inert, it can never
   change a row's height (which would feed the ResizeObserver back into layout). */
.gs-graph {
  position: absolute;
  top: 0;
  left: 8px;
  pointer-events: none;
  z-index: 0;
}
.gs-graph svg {
  display: block;
  overflow: visible;
}
/* Rows reserve the graph column through their left padding and paint above it. */
.gs-graphrow {
  position: relative;
  z-index: 1;
}
.gs-ref {
  font-size: 11px;
  padding: 0 4px;
  border: 1px dashed color-mix(in srgb, currentColor 35%, transparent);
  border-radius: 999px;
  max-width: 90px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gs-viewtoggle {
  display: inline-flex;
  border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
  border-radius: 999px;
  overflow: hidden;
}
.gs-viewtoggle button {
  appearance: none;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 11px;
  padding: 3px 9px;
  cursor: pointer;
}
.gs-viewtoggle button[aria-selected="true"] {
  background: color-mix(in srgb, currentColor 14%, transparent);
}
.gs-viewtoggle button:disabled {
  cursor: default;
  opacity: 0.5;
}
.gs-viewtoggle button:focus-visible {
  outline: 1px solid currentColor;
  outline-offset: -1px;
}
.gs-scroll {
  /* Absolute GraphCanvas children (and row offsetTop) anchor here. */
  position: relative;
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  gap: 4px;
  overflow: auto;
}
.gs-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 8px;
  border-radius: 7px;
  border: 1px solid transparent;
  cursor: pointer;
}
.gs-row:hover {
  border-color: color-mix(in srgb, currentColor 14%, transparent);
  background: color-mix(in srgb, currentColor 6%, transparent);
}
.gs-row-static,
.gs-row-static:hover {
  cursor: default;
  border-color: transparent;
  background: transparent;
}
.gs-row:focus-visible {
  outline: 1px solid currentColor;
  outline-offset: -1px;
  border-color: color-mix(in srgb, currentColor 24%, transparent);
}
.gs-row-main {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}
.gs-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 12px;
}
.gs-sub {
  font-size: 11px;
  opacity: 0.68;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gs-mono {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  opacity: 0.8;
}
.gs-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  opacity: 0.35;
  transition: opacity 120ms ease;
}
.gs-row:hover .gs-actions,
.gs-actions:focus-within,
.gs-row:focus-within .gs-actions {
  opacity: 1;
}
@media (hover: none) {
  .gs-actions {
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .gs-actions {
    transition: none;
  }
}
.gs-empty {
  padding: 18px 8px;
  text-align: center;
  font-size: 12px;
  opacity: 0.65;
}
.gs-error {
  padding: 8px;
  border-radius: 7px;
  border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
  font-size: 12px;
}
.gs-files {
  margin: 2px 0 6px 22px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.gs-file {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  opacity: 0.75;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gs-detail {
  display: flex;
  gap: 6px;
  font-size: 11px;
  opacity: 0.7;
}

/* ---- Semantic hues, blended with the theme's text color so they keep contrast in light and dark themes. ---- */
.gs-fpane,
.gs-diff {
  --gs-add: color-mix(in srgb, #2da44e 76%, currentColor);
  --gs-del: color-mix(in srgb, #e5534b 76%, currentColor);
  --gs-mod: color-mix(in srgb, #d4a72c 76%, currentColor);
  --gs-new: color-mix(in srgb, #2aa198 76%, currentColor);
  --gs-ren: color-mix(in srgb, #539bf5 76%, currentColor);
  --gs-con: color-mix(in srgb, #b083f0 76%, currentColor);
  --gs-line: color-mix(in srgb, currentColor 12%, transparent);
  --gs-tone: currentColor;
}
.gs-tone-modified { --gs-tone: var(--gs-mod); }
.gs-tone-added { --gs-tone: var(--gs-add); }
.gs-tone-deleted { --gs-tone: var(--gs-del); }
.gs-tone-untracked { --gs-tone: var(--gs-new); }
.gs-tone-renamed { --gs-tone: var(--gs-ren); }
.gs-tone-conflict { --gs-tone: var(--gs-con); }

/* ---- Files tab ---- */
.gs-fpane {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  border: 1px solid var(--gs-line);
  border-radius: 8px;
  overflow: hidden;
}
.gs-fbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px 8px;
  flex-wrap: wrap;
  padding: 6px 6px 6px 10px;
  border-bottom: 1px solid var(--gs-line);
  background: color-mix(in srgb, currentColor 4%, transparent);
}
.gs-fbar-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.gs-fbar-title {
  font-size: 12px;
  font-weight: 650;
  white-space: nowrap;
}
.gs-fbar-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}
.gs-flist {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 2px 4px 8px;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, currentColor 28%, transparent) transparent;
}
.gs-fempty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 28px 12px;
  font-size: 12px;
  text-align: center;
  opacity: 0.65;
}
.gs-group + .gs-group {
  margin-top: 2px;
}
.gs-ghead {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 4px 2px 0;
}
.gs-gtoggle {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  padding: 3px 6px 3px 2px;
  border-radius: 5px;
  cursor: pointer;
  user-select: none;
}
.gs-gtoggle:hover {
  background: color-mix(in srgb, currentColor 6%, transparent);
}
.gs-gtoggle:focus-visible {
  outline: 1px solid currentColor;
  outline-offset: 1px;
}
.gs-gchevron {
  flex-shrink: 0;
  opacity: 0.6;
}
.gs-gdot {
  width: 7px;
  height: 7px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--gs-tone);
}
.gs-gtitle {
  font-size: 10.5px;
  font-weight: 650;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: 0.8;
}
.gs-gcount {
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 10%, transparent);
  font-family: var(--font-mono, monospace);
  font-size: 10px;
  line-height: 16px;
  font-variant-numeric: tabular-nums;
}
.gs-gcount-on {
  background: color-mix(in srgb, currentColor 22%, transparent);
  font-weight: 650;
}
.gs-gbody {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.gs-frow {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 30px;
  padding: 2px 4px 2px 8px;
  border-radius: 6px;
  box-shadow: inset 2px 0 0 transparent;
  transition: background 0.12s ease, box-shadow 0.12s ease;
}
.gs-frow:hover {
  background: color-mix(in srgb, currentColor 6%, transparent);
}
.gs-frow-on {
  background: color-mix(in srgb, currentColor 9%, transparent);
  box-shadow: inset 2px 0 0 color-mix(in srgb, currentColor 70%, transparent);
}
.gs-frow-on:hover {
  background: color-mix(in srgb, currentColor 12%, transparent);
}
.gs-fswitch {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
}
.gs-badge {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 4px;
  border: 1px solid color-mix(in srgb, var(--gs-tone) 38%, transparent);
  background: color-mix(in srgb, var(--gs-tone) 15%, transparent);
  color: var(--gs-tone);
  font-family: var(--font-mono, monospace);
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  cursor: default;
}
.gs-fmain {
  display: flex;
  align-items: baseline;
  gap: 6px;
  flex: 1;
  min-width: 0;
  cursor: pointer;
}
.gs-fname {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gs-fmain:hover .gs-fname {
  text-decoration: underline;
  text-underline-offset: 2px;
}
.gs-fdir {
  flex: 1 1 0;
  min-width: 0;
  font-size: 11px;
  opacity: 0.55;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.gs-frow-deleted .gs-fname {
  text-decoration: line-through;
  opacity: 0.7;
}
.gs-stat {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 5px;
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.gs-stat-add {
  color: var(--gs-add);
}
.gs-stat-del {
  color: var(--gs-del);
}
.gs-stat-muted {
  opacity: 0.55;
}
.gs-blocks {
  display: inline-flex;
  gap: 1px;
  margin-left: 1px;
}
.gs-block {
  width: 7px;
  height: 7px;
  border-radius: 1.5px;
  background: color-mix(in srgb, currentColor 16%, transparent);
}
.gs-block-add {
  background: var(--gs-add);
}
.gs-block-del {
  background: var(--gs-del);
}
.gs-commitbar {
  border-top: 1px solid var(--gs-line);
  background: color-mix(in srgb, currentColor 4%, transparent);
  transition: background 0.15s ease;
}
.gs-commitbar-on {
  background: color-mix(in srgb, currentColor 8%, transparent);
}
.gs-progress {
  height: 2px;
  background: color-mix(in srgb, currentColor 8%, transparent);
}
.gs-progress-fill {
  height: 100%;
  background: color-mix(in srgb, currentColor 70%, transparent);
  transition: width 0.18s ease;
}
.gs-commitbar-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
  flex-wrap: wrap;
  padding: 8px 8px 8px 10px;
}
.gs-commitbar-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.gs-commitbar-count {
  font-size: 12px;
  white-space: nowrap;
  opacity: 0.6;
}
.gs-commitbar-on .gs-commitbar-count {
  font-weight: 650;
  opacity: 1;
}
.gs-commitbar-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

/* ---- Diff viewer (inside the host dialog) ---- */
.gs-diff {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  height: clamp(240px, calc(100vh - 280px), 440px);
}
.gs-diff-head {
  display: flex;
  align-items: center;
  gap: 8px 10px;
  flex-wrap: wrap;
  min-width: 0;
}
.gs-diff-path {
  display: flex;
  align-items: baseline;
  flex: 1 1 160px;
  min-width: 0;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  white-space: nowrap;
}
.gs-diff-dir {
  flex: 0 1000 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: 0.55;
}
.gs-diff-name {
  flex: 0 1 auto;
  min-width: 4ch;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 650;
}
.gs-diff-tools {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}
.gs-diff-nav {
  display: flex;
  align-items: center;
  gap: 2px;
  margin: 0 4px 0 8px;
  padding: 0 2px;
  border-radius: 7px;
  border: 1px solid var(--gs-line);
}
.gs-diff-pos {
  min-width: 5ch;
  padding: 0 2px;
  text-align: center;
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  opacity: 0.75;
}
.gs-diff-view {
  --gs-num: calc(var(--gs-digits, 2) * 1ch + 14px);
  flex: 1;
  min-height: 0;
  overflow: auto;
  border-radius: 8px;
  border: 1px solid var(--gs-line);
  background: color-mix(in srgb, currentColor 3%, transparent);
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  line-height: 1.6;
  tab-size: 4;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, currentColor 28%, transparent) transparent;
}
.gs-diff-view:focus-visible {
  outline: 1px solid color-mix(in srgb, currentColor 40%, transparent);
  outline-offset: 1px;
}
.gs-diff-rows {
  width: max-content;
  min-width: 100%;
  padding: 4px 0;
}
.gs-diff-wrap .gs-diff-rows {
  width: auto;
}
.gs-dl {
  min-height: 1.6em;
}
.gs-dl-line {
  display: grid;
  grid-template-columns: var(--gs-num) var(--gs-num) 20px auto;
}
.gs-diff-wrap .gs-dl-line {
  grid-template-columns: var(--gs-num) var(--gs-num) 20px minmax(0, 1fr);
}
.gs-dl-num {
  padding: 0 7px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: color-mix(in srgb, currentColor 45%, transparent);
  background: color-mix(in srgb, currentColor 3%, transparent);
  user-select: none;
}
.gs-dl-num + .gs-dl-num {
  border-right: 1px solid color-mix(in srgb, currentColor 8%, transparent);
}
.gs-dl-sign {
  text-align: center;
  font-weight: 700;
  user-select: none;
}
.gs-dl-code {
  padding-right: 14px;
  white-space: pre;
}
.gs-diff-wrap .gs-dl-code {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.gs-dl-add {
  background: color-mix(in srgb, var(--gs-add) 13%, transparent);
}
.gs-dl-add .gs-dl-num {
  background: color-mix(in srgb, var(--gs-add) 12%, transparent);
  color: color-mix(in srgb, currentColor 70%, transparent);
}
.gs-dl-add .gs-dl-sign {
  color: var(--gs-add);
}
.gs-dl-del {
  background: color-mix(in srgb, var(--gs-del) 13%, transparent);
}
.gs-dl-del .gs-dl-num {
  background: color-mix(in srgb, var(--gs-del) 12%, transparent);
  color: color-mix(in srgb, currentColor 70%, transparent);
}
.gs-dl-del .gs-dl-sign {
  color: var(--gs-del);
}
.gs-dl-emph {
  border-radius: 2px;
  color: inherit;
  background: color-mix(in srgb, var(--gs-add) 34%, transparent);
}
.gs-dl-del .gs-dl-emph {
  background: color-mix(in srgb, var(--gs-del) 34%, transparent);
}
.gs-dl-hunk {
  display: flex;
  gap: 10px;
  margin: 4px 0;
  padding: 2px 12px;
  border-top: 1px solid color-mix(in srgb, currentColor 8%, transparent);
  border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent);
  background: color-mix(in srgb, var(--gs-ren) 9%, transparent);
  font-size: 11px;
  white-space: pre;
  user-select: none;
}
.gs-diff-rows > .gs-dl-hunk:first-child {
  margin-top: 0;
}
.gs-dl-range {
  color: var(--gs-ren);
}
.gs-dl-scope {
  opacity: 0.65;
}
.gs-dl-meta {
  padding: 1px 12px;
  font-size: 11px;
  font-style: italic;
  white-space: pre-wrap;
  opacity: 0.6;
}
.gs-dl-file {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  padding: 5px 12px;
  border-top: 1px solid var(--gs-line);
  border-bottom: 1px solid var(--gs-line);
  background: color-mix(in srgb, currentColor 7%, transparent);
  font-weight: 650;
  white-space: pre;
}
.gs-diff-rows > .gs-dl-file:first-child {
  margin-top: -4px;
  border-top: 0;
}
.gs-diff-note {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 28px 16px;
  font-family: inherit;
  font-size: 12px;
  text-align: center;
  opacity: 0.7;
}
.gs-diff-more {
  display: flex;
  justify-content: center;
  padding: 10px;
  border-top: 1px solid var(--gs-line);
}
`
