// The editor's CSS. Colours come from Orca's --orca-* variables, so it follows the app theme; the
// method and status colours have one set for the `light` class and one for `dark`.
export const css = String.raw`
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body {
  font-family: var(--orca-font-sans, system-ui, sans-serif);
  font-size: 12px;
  color: var(--orca-foreground);
  background: var(--orca-background);
  -webkit-font-smoothing: antialiased;
  overflow: hidden;
}
button, input, select, textarea { font: inherit; color: inherit; }
button { cursor: default; }
::selection { background: color-mix(in srgb, var(--orca-primary) 28%, transparent); }
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--orca-muted-foreground) 30%, transparent); border-radius: 10px; border: 3px solid transparent; background-clip: content-box; }
::-webkit-scrollbar-thumb:hover { background-color: color-mix(in srgb, var(--orca-muted-foreground) 50%, transparent); }
::-webkit-scrollbar-corner { background: transparent; }

html.light {
  --m-get: #0f7b3d; --m-post: #b25e09; --m-put: #1d5fd6; --m-patch: #7c3aed; --m-delete: #c92a2a; --m-other: #57606a;
  --s-ok: #13803f; --s-redirect: #1d5fd6; --s-client: #b25e09; --s-server: #c92a2a; --s-info: #57606a;
  --tok-key: #0b5cad; --tok-string: #a3401c; --tok-number: #0d7d5d; --tok-literal: #7c3aed; --tok-var: #0f7b3d; --tok-missing: #c92a2a;
  --tint: 11%;
}
html.dark {
  --m-get: #4cc782; --m-post: #f0a23b; --m-put: #5ea2ff; --m-patch: #b391ff; --m-delete: #ff6b6b; --m-other: #9aa4ae;
  --s-ok: #4cc782; --s-redirect: #5ea2ff; --s-client: #f0a23b; --s-server: #ff6b6b; --s-info: #9aa4ae;
  --tok-key: #7cc0ff; --tok-string: #e9a77e; --tok-number: #8fd6b8; --tok-literal: #c6a6ff; --tok-var: #6fdc9c; --tok-missing: #ff7b7b;
  --tint: 16%;
}

[data-method] { --m: var(--m-other); }
[data-method="GET"] { --m: var(--m-get); }
[data-method="POST"] { --m: var(--m-post); }
[data-method="PUT"] { --m: var(--m-put); }
[data-method="PATCH"] { --m: var(--m-patch); }
[data-method="DELETE"] { --m: var(--m-delete); }

.mono, code, pre, .code, .kv input { font-family: var(--code-font, var(--orca-font-mono, ui-monospace, monospace)); }

/* ---- Layout ---- */
#app { display: grid; grid-template-columns: var(--side-w, 248px) minmax(0, 1fr); height: 100vh; }
.side {
  display: flex; flex-direction: column; min-width: 0; min-height: 0;
  border-right: 1px solid var(--orca-border);
  background: color-mix(in oklab, var(--orca-muted) 45%, var(--orca-background));
}
.main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }

.section-head {
  display: flex; align-items: center; gap: 6px; height: 32px; padding: 0 6px 0 12px; flex: none;
  font-size: 11px; font-weight: 600; letter-spacing: .02em; color: var(--orca-muted-foreground);
}
.section-head .grow { flex: 1; }
.section-head .count { font-weight: 500; opacity: .8; }

.icon-btn {
  display: inline-grid; place-items: center; width: 22px; height: 22px; padding: 0; flex: none;
  border: 0; border-radius: 5px; background: transparent; color: var(--orca-muted-foreground);
}
.icon-btn:hover { background: color-mix(in srgb, var(--orca-foreground) 9%, transparent); color: var(--orca-foreground); }
.icon-btn:disabled { opacity: .35; pointer-events: none; }
.icon-btn.danger:hover { color: var(--m-delete); }
.icon-btn svg { display: block; }

/* ---- Request list ---- */
.list { flex: 1 1 auto; min-height: 60px; overflow-y: auto; padding: 0 6px 6px; outline: none; }
.item {
  position: relative; display: flex; align-items: center; gap: 7px; height: 28px; padding: 0 6px 0 7px;
  border-radius: 6px; white-space: nowrap; user-select: none;
}
.item:hover { background: color-mix(in srgb, var(--orca-foreground) 6%, transparent); }
.item.selected { background: color-mix(in srgb, var(--orca-foreground) 10%, transparent); }
.list:focus-visible .item.selected { box-shadow: inset 0 0 0 1px var(--orca-ring); }
.item.drop-before::before, .item.drop-after::after {
  content: ''; position: absolute; left: 6px; right: 6px; height: 2px; border-radius: 2px; background: var(--orca-primary);
}
.item.drop-before::before { top: -1px; }
.item.drop-after::after { bottom: -1px; }
.item.dragging { opacity: .45; }
.item .method {
  flex: none; width: 40px; font-size: 9.5px; font-weight: 700; letter-spacing: .02em; text-align: right; color: var(--m);
  font-family: var(--orca-font-mono, ui-monospace, monospace);
}
.item .label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: 12.5px; }
.item .label.url { color: var(--orca-muted-foreground); }
.item .dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--s); }
.item .actions { display: none; gap: 1px; flex: none; margin-right: -3px; }
.item:hover .actions { display: flex; }
.item:hover .dot { display: none; }
.item .actions .icon-btn { width: 20px; height: 20px; }

.empty-list { padding: 8px 14px; color: var(--orca-muted-foreground); line-height: 1.5; }

/* ---- Variables ---- */
.vars { flex: 0 1 auto; max-height: 42%; display: flex; flex-direction: column; border-top: 1px solid var(--orca-border); min-height: 0; }
.vars-body { overflow-y: auto; padding: 0 8px 10px; }
.var-row { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 8fr) 20px; align-items: center; gap: 4px; height: 26px; }
.var-row input {
  width: 100%; min-width: 0; height: 22px; padding: 0 6px; border: 1px solid transparent; border-radius: 4px;
  background: transparent; font-size: 11.5px; outline: none; font-family: var(--code-font, var(--orca-font-mono, monospace));
}
.var-row input:hover { border-color: var(--orca-border); }
.var-row input:focus { border-color: var(--orca-ring); background: var(--orca-background); }
.var-row .name { color: var(--tok-var); }
.var-row .icon-btn { visibility: hidden; width: 20px; height: 20px; }
.var-row:hover .icon-btn { visibility: visible; }
.var-row.draft input::placeholder { color: var(--orca-muted-foreground); opacity: .7; }
.var-note { padding: 0 4px 6px; color: var(--orca-muted-foreground); font-size: 11px; line-height: 1.45; }

/* ---- Request header ---- */
.request-head { padding: 10px 14px 0; flex: none; }
.title-input {
  display: block; width: 100%; height: 26px; padding: 0 6px; margin-left: -6px; border: 1px solid transparent; border-radius: 5px;
  background: transparent; font-size: 14px; font-weight: 600; outline: none; text-overflow: ellipsis;
}
.title-input:hover { border-color: var(--orca-border); }
.title-input:focus { border-color: var(--orca-ring); }
.title-input::placeholder { color: var(--orca-muted-foreground); font-weight: 500; }
.url-bar { display: flex; gap: 6px; padding: 8px 0 10px; align-items: stretch; }
.method-select {
  flex: none; height: 30px; padding: 0 22px 0 10px; border: 1px solid var(--orca-input); border-radius: 6px;
  background: var(--orca-background) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='3'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") no-repeat right 7px center;
  appearance: none; -webkit-appearance: none; outline: none;
  font-family: var(--orca-font-mono, ui-monospace, monospace); font-size: 12px; font-weight: 700; color: var(--m);
}
.method-select:focus { border-color: var(--orca-ring); }
.method-select option { color: var(--orca-foreground); background: var(--orca-popover); }
.send-btn {
  flex: none; display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px 0 14px; border: 0; border-radius: 6px;
  background: var(--orca-primary); color: var(--orca-primary-foreground); font-weight: 600; font-size: 12px;
}
.send-btn:hover { filter: brightness(1.08); }
.send-btn:active { filter: brightness(.95); }
.send-btn.cancel { background: color-mix(in srgb, var(--orca-foreground) 12%, transparent); color: var(--orca-foreground); }
.send-btn kbd { font: inherit; font-size: 10.5px; opacity: .7; font-weight: 500; }

/* ---- Code fields: a transparent input over coloured text ---- */
.code { position: relative; font-size: var(--code-size, 12.5px); line-height: var(--code-lh, 1.55); }
.code > pre, .code > textarea, .code > input {
  margin: 0; border: 0; font: inherit; line-height: inherit; letter-spacing: normal; tab-size: 2; white-space: pre;
  font-variant-ligatures: var(--code-ligatures, none);
}
.code > pre { position: absolute; inset: 0; overflow: hidden; pointer-events: none; color: var(--orca-foreground); }
.code > textarea, .code > input {
  position: relative; display: block; width: 100%; background: transparent; color: transparent;
  caret-color: var(--orca-foreground); outline: none; resize: none;
}
.code > textarea::placeholder, .code > input::placeholder { color: var(--orca-muted-foreground); opacity: .8; }
.code > textarea::selection, .code > input::selection { color: transparent; background: color-mix(in srgb, var(--orca-primary) 30%, transparent); }
.url-field {
  flex: 1; min-width: 0; height: 30px; border: 1px solid var(--orca-input); border-radius: 6px; background: var(--orca-background);
  font-size: var(--code-size, 12.5px); line-height: 28px; overflow: hidden;
}
.url-field:focus-within { border-color: var(--orca-ring); }
.url-field > pre, .url-field > input { padding: 0 9px; line-height: 28px; height: 28px; }
.url-field > pre { overflow: hidden; }

/* ---- Tabs ---- */
.tabs { display: flex; align-items: flex-end; gap: 2px; height: 32px; padding: 0 14px; border-bottom: 1px solid var(--orca-border); flex: none; }
.tab {
  position: relative; height: 32px; padding: 0 9px; border: 0; background: transparent; color: var(--orca-muted-foreground);
  font-size: 12px; font-weight: 500;
}
.tab:hover { color: var(--orca-foreground); }
.tab.active { color: var(--orca-foreground); }
.tab.active::after { content: ''; position: absolute; left: 7px; right: 7px; bottom: -1px; height: 2px; border-radius: 2px; background: var(--orca-primary); }
.tab .n { margin-left: 4px; font-size: 10.5px; color: var(--orca-muted-foreground); font-weight: 500; }
.tabs .spacer { flex: 1; }
.tabs .tools { display: flex; align-items: center; gap: 4px; height: 32px; }

/* ---- Request panes ---- */
.request-pane { flex: 1 1 0; min-height: 70px; display: flex; flex-direction: column; overflow: hidden; }
.pane-scroll { flex: 1; overflow: auto; padding: 10px 14px 14px; }
.kv { display: grid; grid-template-columns: 26px minmax(0, 1fr) minmax(0, 2fr) 26px; border: 1px solid var(--orca-border); border-radius: 6px; overflow: hidden; }
.kv.no-toggle { grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) 26px; }
.kv > div { display: flex; align-items: center; min-width: 0; height: 28px; border-bottom: 1px solid var(--orca-border); }
.kv > div:not(.last) { border-right: 1px solid var(--orca-border); }
.kv > .end { border-right: 0; }
.kv > .bottom { border-bottom: 0; }
.kv > .head { height: 24px; padding: 0 8px; font-size: 11px; font-weight: 600; color: var(--orca-muted-foreground); background: color-mix(in oklab, var(--orca-muted) 50%, var(--orca-background)); }
.kv input[type=text] { width: 100%; height: 100%; padding: 0 8px; border: 0; background: transparent; outline: none; font-size: 12px; }
.kv input[type=text]:focus { background: color-mix(in srgb, var(--orca-primary) 6%, transparent); box-shadow: inset 0 0 0 1px var(--orca-ring); }
.kv input[type=text].invalid { box-shadow: inset 0 0 0 1px var(--m-delete); }
.kv input::placeholder { color: var(--orca-muted-foreground); opacity: .7; }
.kv .off input[type=text] { color: var(--orca-muted-foreground); }
.kv input[type=checkbox] { margin: 0 auto; accent-color: var(--orca-primary); }
.kv .icon-btn { margin: 0 auto; visibility: hidden; }
.kv .row-hover .icon-btn, .kv > div:hover .icon-btn { visibility: visible; }
.pane-note { margin: 10px 2px 0; color: var(--orca-muted-foreground); font-size: 11.5px; line-height: 1.5; }
.pane-note code, .error-box .hint code { font-size: 11px; padding: 1px 4px; border-radius: 4px; background: color-mix(in srgb, var(--orca-foreground) 7%, transparent); }

.body-tools { display: flex; align-items: center; gap: 6px; padding: 7px 14px; flex: none; }
.seg { display: inline-flex; padding: 2px; gap: 1px; border-radius: 6px; background: color-mix(in srgb, var(--orca-foreground) 7%, transparent); }
.seg button { height: 22px; padding: 0 8px; border: 0; border-radius: 4px; background: transparent; color: var(--orca-muted-foreground); font-size: 11.5px; font-weight: 500; }
.seg button:hover { color: var(--orca-foreground); }
.seg button.on { background: var(--orca-background); color: var(--orca-foreground); box-shadow: 0 1px 2px rgba(0,0,0,.12); }
.text-btn {
  display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 8px; border: 1px solid var(--orca-border); border-radius: 5px;
  background: transparent; color: var(--orca-foreground); font-size: 11.5px; font-weight: 500;
}
.text-btn:hover { background: color-mix(in srgb, var(--orca-foreground) 6%, transparent); }
.text-btn:disabled { opacity: .45; pointer-events: none; }
.text-btn.ghost { border-color: transparent; color: var(--orca-muted-foreground); }
.text-btn.ghost:hover { color: var(--orca-foreground); }
.body-tools .hint { color: var(--orca-muted-foreground); font-size: 11.5px; margin-left: auto; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.body-tools .hint.warn { color: var(--s-client); }
.body-editor { flex: 1; min-height: 0; margin: 0 14px 12px; border: 1px solid var(--orca-input); border-radius: 6px; overflow: hidden; }
.body-editor:focus-within { border-color: var(--orca-ring); }
.body-editor > pre, .body-editor > textarea { padding: 8px 10px; }
.body-editor > textarea { height: 100%; overflow: auto; }
.body-editor.readonly > textarea { cursor: default; }

/* ---- Splitter ---- */
.splitter { flex: none; height: 7px; margin: -3px 0; position: relative; z-index: 2; cursor: row-resize; }
.splitter::after { content: ''; position: absolute; left: 0; right: 0; top: 3px; height: 1px; background: var(--orca-border); }
.splitter:hover::after, .splitter.active::after { height: 2px; top: 2.5px; background: var(--orca-ring); }

/* ---- Response ---- */
.response { flex: 1 1 0; min-height: 70px; display: flex; flex-direction: column; overflow: hidden; }
.resp-head { display: flex; align-items: center; gap: 10px; height: 36px; padding: 0 10px 0 14px; flex: none; border-bottom: 1px solid var(--orca-border); }
.status {
  display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 5px; white-space: nowrap;
  font-size: 11.5px; font-weight: 700; color: var(--s); background: color-mix(in srgb, var(--s) var(--tint), transparent);
  font-family: var(--orca-font-mono, ui-monospace, monospace);
}
[data-status="ok"] { --s: var(--s-ok); }
[data-status="redirect"] { --s: var(--s-redirect); }
[data-status="client"] { --s: var(--s-client); }
[data-status="server"] { --s: var(--s-server); }
[data-status="info"], [data-status="none"] { --s: var(--s-info); }
.meta { display: flex; gap: 10px; color: var(--orca-muted-foreground); font-size: 11.5px; white-space: nowrap; }
.meta b { color: var(--orca-foreground); font-weight: 500; }
.resp-head .tabs { border: 0; padding: 0; height: 36px; margin-left: 4px; }
.resp-head .tab { height: 36px; }
.resp-head .grow { flex: 1; }
.resp-tools { display: flex; align-items: center; gap: 4px; }
.resp-body { flex: 1; min-height: 0; overflow: auto; }
.resp-body pre { margin: 0; padding: 10px 14px 16px; font-size: var(--code-size, 12.5px); line-height: var(--code-lh, 1.55); white-space: pre; tab-size: 2; }
.resp-body pre.wrap { white-space: pre-wrap; word-break: break-all; }
.resp-body img { display: block; max-width: calc(100% - 28px); margin: 14px; border-radius: 4px; background: repeating-conic-gradient(color-mix(in srgb, var(--orca-foreground) 8%, transparent) 0 25%, transparent 0 50%) 0 0 / 16px 16px; }
.resp-empty { height: 100%; display: grid; place-content: center; justify-items: center; gap: 8px; color: var(--orca-muted-foreground); text-align: center; padding: 20px; }
.resp-empty .big { font-size: 13px; }
kbd.key {
  display: inline-block; min-width: 18px; padding: 1px 5px; border: 1px solid var(--orca-border); border-bottom-width: 2px; border-radius: 4px;
  font: 11px var(--orca-font-sans, system-ui); color: var(--orca-foreground); background: var(--orca-background);
}
.resp-banner { display: flex; gap: 8px; align-items: flex-start; margin: 10px 14px 0; padding: 8px 10px; border-radius: 6px; font-size: 11.5px; line-height: 1.45;
  color: var(--s-client); background: color-mix(in srgb, var(--s-client) var(--tint), transparent); }
.resp-banner svg { flex: none; margin-top: 1px; }
.resp-banner code { font-size: 11px; }
.error-box { margin: 18px 16px; display: grid; grid-template-columns: auto 1fr; column-gap: 10px; row-gap: 4px; align-items: start; }
.error-box .ico { color: var(--s-server); grid-row: span 3; margin-top: 1px; }
.error-box .ico svg { width: 18px; height: 18px; }
.error-box .title { font-size: 13.5px; font-weight: 600; }
.error-box .hint { color: var(--orca-muted-foreground); line-height: 1.5; }
.error-box .detail { margin-top: 6px; font-size: 11px; color: var(--orca-muted-foreground); font-family: var(--code-font, var(--orca-font-mono, monospace)); white-space: pre-wrap; word-break: break-word; }
.error-box.cancelled .ico { color: var(--s-info); }
.sending { display: inline-flex; align-items: center; gap: 8px; color: var(--orca-muted-foreground); }
.spinner { width: 12px; height: 12px; border-radius: 50%; border: 2px solid color-mix(in srgb, var(--orca-foreground) 18%, transparent); border-top-color: var(--orca-primary); animation: spin .7s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

.headers-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.headers-table td { padding: 4px 14px; border-bottom: 1px solid color-mix(in srgb, var(--orca-border) 70%, transparent); vertical-align: top; }
.headers-table td:first-child { width: 32%; color: var(--orca-muted-foreground); font-weight: 500; white-space: nowrap; }
.headers-table td:last-child { font-family: var(--code-font, var(--orca-font-mono, monospace)); word-break: break-all; }
.headers-table tr.group td { padding-top: 12px; font-size: 11px; font-weight: 600; color: var(--orca-muted-foreground); border-bottom: 0; text-transform: none; }

.resolved { padding: 10px 14px 16px; }
.resolved .line { font-size: var(--code-size, 12.5px); line-height: var(--code-lh, 1.55); white-space: pre-wrap; word-break: break-all; }
.resolved .line .method { font-weight: 700; color: var(--m); }
.resolved .hname { color: var(--tok-key); }
.resolved pre { margin: 8px 0 0; padding: 0; font-size: var(--code-size, 12.5px); line-height: var(--code-lh, 1.55); white-space: pre-wrap; word-break: break-all; }
.resolved .sub { margin: 0 0 10px; color: var(--orca-muted-foreground); font-family: var(--orca-font-sans, system-ui); font-size: 11.5px; }

.tok-key { color: var(--tok-key); }
.tok-string { color: var(--tok-string); }
.tok-number { color: var(--tok-number); }
.tok-literal { color: var(--tok-literal); }
.tok-punct { color: var(--orca-muted-foreground); }
.tok-param { color: var(--tok-key); }
.tok-comment { color: var(--orca-muted-foreground); font-style: italic; }
.tok-var { color: var(--tok-var); background: color-mix(in srgb, var(--tok-var) 12%, transparent); border-radius: 3px; }
.tok-missing { color: var(--tok-missing); background: color-mix(in srgb, var(--tok-missing) 12%, transparent); }

/* ---- Whole-editor states ---- */
.blank { grid-column: 1 / -1; display: grid; place-content: center; justify-items: center; gap: 10px; color: var(--orca-muted-foreground); }
.blank .big { font-size: 14px; color: var(--orca-foreground); font-weight: 600; }
.primary-btn { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border: 0; border-radius: 6px; background: var(--orca-primary); color: var(--orca-primary-foreground); font-weight: 600; }
.notice { margin: 0 14px 10px; padding: 8px 10px; border-radius: 6px; font-size: 11.5px; line-height: 1.5; color: var(--orca-muted-foreground); background: color-mix(in srgb, var(--orca-foreground) 5%, transparent); }
.notice code { font-size: 11px; }
.toast { position: fixed; right: 14px; bottom: 14px; padding: 6px 10px; border-radius: 6px; font-size: 11.5px; background: var(--orca-popover); color: var(--orca-popover-foreground); border: 1px solid var(--orca-border); box-shadow: 0 4px 16px rgba(0,0,0,.18); z-index: 10; }

@media (max-width: 620px) {
  #app { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
  .side { border-right: 0; border-bottom: 1px solid var(--orca-border); max-height: 34vh; }
  .vars { display: none; }
  .send-btn kbd { display: none; }
}
`
