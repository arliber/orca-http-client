# orca-http-client

Arik's Orca plugin **HTTP Client** (`http-client`; `arliber.http-client` when installed from
GitHub, `local.http-client` while loaded from this folder). Repo:
[github.com/arliber/orca-http-client](https://github.com/arliber/orca-http-client), **public**.
**Personal project**, tracked on Arik's Trello board "Me", never in Jira.

It gives `.http`/`.rest` files a visual editor (an Orca custom editor) where Arik builds requests
and sends them. It works alongside `stablyai.orca-http`, which only colours the text in Source:
this plugin contributes no syntax.

New to the repo: read [Decisions](#decisions), then [Layout](#layout) and [the development
loop](#the-development-loop).

## Decisions

These came from Arik; don't change them without asking him.

1. **Files open in the form editor by default** (`customEditors[].priority: "default"`). Source
   is one click away in the tab's view toggle and keeps the stablyai highlighting.
2. **Several requests per file**, split by the standard `###` separators. The list adds,
   renames (`# @name x` or `### title`), duplicates, reorders (drag, or Alt+↑/↓ in the list) and
   deletes them, each with its own Send.
3. **Variables live in the file only in v1**: `@name = value` lines, used as `{{name}}` in the
   URL, headers and body. REST Client and JetBrains built-ins work (`$guid`, `$uuid`,
   `$timestamp`, `$isoTimestamp`, `$randomInt`, `$datetime iso8601|rfc1123`, `$random.*`). No
   environment files.
4. **What the editor writes stays standard `.http`** that the stablyai grammar, VS Code REST
   Client and the JetBrains HTTP Client all read. Nothing editor-specific goes in the file.
5. **The file is the only saved state.** Responses live in memory and are lost when the tab
   closes. The UI only remembers its splitter position (frame `localStorage`).
6. **No host capabilities.** Execution is `trusted-worker` (for `main`) and `capabilities` is
   empty. Arik approved exactly that; anything more needs his OK before approving.
7. Plugin id `http-client` (ids starting `orca-` are reserved for the official catalog), no
   `publisher` field, `engines.orca` `>=1.4.257` (host API 1.6 for `editor.readTypography`;
   `orca.document.session` is checked at run time).

## How it works

```
Orca tab ──document──▶ src/editor (isolated frame: no network, no files)
                         │  orca.document.session(): edits out, outside changes in (mergeHttp)
                         │  orca.plugin.request('http.send' | 'http.cancel')
                         ▼
                       src/worker.ts (Node, trusted-worker) ──node:http/https──▶ the server
```

- **The text is the model.** `model/parse.ts` reads the file into requests that point at their
  lines (request line, query continuation lines, each header, body range, `@name` line,
  variables). It never builds the file back from a model. Every edit in `model/edit.ts` parses,
  then splices only the lines it changes: setting a URL rewrites one line (or the request line
  and its `?`/`&` continuation lines, which it keeps spread out), toggling a header comments one
  line, and so on. Everything else stays byte for byte: other requests, comments, unknown lines,
  CRLF, a missing final newline. That is what the round-trip tests check.
- **Parsing rules** (REST Client and JetBrains syntax):
  - A block starts at a line of three or more `#` (`###`); the rest of that line is its title.
    The first block may have no separator.
  - Before the request line: blank lines, comments (`#`, `//`), metadata (`# @name x`,
    `// @no-redirect`, `# @timeout 60`, `# @prompt`) and file variables (`@name = value`). A
    block of only those is not a request (the template's commented-out POST, a variables block).
  - The request line is `[METHOD] URL [HTTP/x.y]`; with no method it is a GET. Lines right after
    it that start with `?` or `&` continue the query. `curl …` blocks are listed, not edited.
  - Headers run to the first blank line. `# Name: value` / `// Name: value` there is a disabled
    header; other comments are kept and ignored.
  - The body is the rest, minus trailing blank and comment lines (a comment before the next
    `###` is not body) and minus a JetBrains tail (`> {% %}`, `> script.js`, `>> file`,
    `<> file`), which is kept as written. `< ./file` lines are noted (`hasFileBody`).
- **Sync.** `editor/sync.ts` starts `orca.document.session({ merge: mergeHttp })`. Orca does the
  debounce, one edit in flight, unsaved state and save; `mergeHttp` (`model/merge.ts`) is a
  three-way merge by block: blocks only one side changed take that side, and a block both sides
  changed differently keeps both (outside first), so an agent's write and Arik's typing never
  lose each other.
- **The view** (`editor/app.ts`) rebuilds a DOM tree with `h()` on every change and patches the
  live one with `morph()` (`editor/dom.ts`). The patch keeps elements by `key`, so the field
  being typed in keeps focus, caret and native undo. Its value is not overwritten while focused,
  except when the file changed outside (`render(true)`). Rows of key/value tables are keyed so
  that the empty "add" row becomes the new row it creates (header rows by line, params and
  variables by ordinal).
- **Code fields** (URL, body) are a transparent `<input>`/`<textarea>` over a `<pre>` with the
  coloured text (`editor/highlight.ts`); `syncOverlay` keeps their scroll and size in step.
- **Undo.** Orca keeps no undo for custom editors. Inside a text field the browser's own undo
  works; elsewhere Cmd/Ctrl+Z steps through the editor's own text history (`historyStep`).
- **Sending.** The frame resolves variables (`model/variables.ts`), then asks the worker. The
  worker (`http/send.ts`) uses `node:http`/`https` rather than fetch, so a GET can carry a body,
  header case is kept, and DNS/connect/TLS/first-byte are timed. It adds `User-Agent`, `Accept`
  and `Accept-Encoding` unless the request sets them, decompresses gzip/deflate/br, follows up
  to 20 redirects (303, and 301/302 after a POST, become GET; `Authorization`, `Cookie` and
  `Host` don't follow to another origin), and stops at the timeout. Failures come back as
  `{ ok: false, kind, title, hint, code }` from `http/errors.ts`, never thrown.
- **Bridge limits.** A request's input is at most 64 KiB (the editor refuses bodies past ~60 KB)
  and an answer at most 1 MiB, so the worker returns at most 512 KiB of body (`BODY_LIMIT`,
  `truncated: true`) while reporting the full size.

## Layout

```
orca-plugin.json            manifest: customEditors (.http/.rest), newFiles, main
src/protocol.ts             editor <-> worker contract (http.send, http.cancel), types only
src/worker.ts               activate(orca): the two handlers, in-flight map for cancel
src/http/send.ts            node:http(s) exchange, redirects, decompression, body cap, timings
src/http/errors.ts          error -> { kind, title, hint } (DNS, refused, TLS, timeout, ...)
src/model/parse.ts          .http text -> requests with line positions (pure)
src/model/edit.ts           line-splicing edits: URL, method, name, headers, body, requests, variables
src/model/url.ts            query string split/join, verbatim (no encoding)
src/model/variables.ts      {{var}} and built-in substitution, resolveRequest, absoluteUrl
src/model/merge.ts          three-way merge by block, for outside changes
src/model/fixtures/         REST Client and JetBrains sample files, CRLF, no final newline
src/editor/main.ts          entry: CSS, editor typography, session, app
src/editor/app.ts           state, views, events
src/editor/dom.ts           h() and morph()
src/editor/highlight.ts     JSON/XML/URL/{{var}} colouring as HTML
src/editor/style.ts         the CSS, from Orca's --orca-* variables; light/dark method and status colours
src/editor/format.ts        sizes, times, JSON formatting, cURL, copy, header and content-type lists
src/editor/sync.ts          orca.document.session with mergeHttp
src/editor/icons.ts         inline SVG icons
templates/new-request.http  the "New HTTP request" file
examples/                   httpbin.http (every feature), syntax-tour.http (syntax kept as written)
assets/icon.png             plugin and tab icon (assets/source/icon.svg, sh assets/render.sh)
docs/                       README screenshot (orca plugin shot … --out docs/screenshot.png)
```

## Setting up on a machine

- **Orca 1.4.257+.** Developed on Orca 1.4.298. The `orca` CLI is in
  `/Applications/Orca.app/Contents/Resources/bin/orca`.
- **Typings.** `orca plugin types .` writes `.orca/types/` (git-ignored); `dev load` refreshes
  them. Run it again after every Orca update.
- **Type-check tools.** `npm install --no-save --no-package-lock typescript@5 @types/node@22`
  (into the git-ignored `node_modules`; there is no `package.json`).
- **Load.** `orca plugin dev load .` exits with code 3 and an `--approve <fingerprint>` command
  the first time. Check it asks for `trusted-worker` and no capabilities, then re-run with
  `--approve`. Later code edits reload without asking.
- **Never have the dev copy and the installed copy enabled together**: both would claim `.http`
  files. Their keys differ (`local.http-client`, `arliber.http-client`), so the dev folder does
  not override the installed plugin. While developing, `orca plugin disable arliber.http-client`
  first; when done, `orca plugin dev unload .` and `orca plugin enable arliber.http-client`.

## The development loop

1. **Edit.** Changes to anything that splices text go in `model/edit.ts`, with a test.
2. **Test.** `orca plugin test .` (node:test, no Orca window). The worker tests start a local
   server; one asks DNS for `no-such-host.invalid`.
3. **Type-check:**
   ```sh
   ./node_modules/.bin/tsc -p . --typeRoots ./.orca/types,./node_modules/@types \
     --types orca,orca-host,orca-frame,orca-worker,orca-services,orca-testing,node
   ```
4. **Check.** `orca plugin validate .` and `orca plugin check .` (it reads every file the
   editor imports).
5. **Load.** `orca plugin dev load .`, or keep `orca plugin dev watch .` running.
6. **Shot.** `orca plugin shot local.http-client --editor examples/httpbin.http --width 1100 --height 720`.
   Read the PNG.
   - `--theme light|dark` and `--act` (clicks and keys, e.g. click Send then shoot the response)
     need Orca's window **hidden or minimized**; ask Arik. Without that a shot is the current
     theme and the untouched editor. With `--act` the shot works on a temporary copy of the file.
   - `orca plugin dev request . http.send --data '{"id":"t","method":"GET","url":"https://httpbin.org/get","headers":[],"body":null,"timeoutMs":30000,"followRedirects":true}'`
     calls the worker as the editor does.
   - `orca plugin logs local.http-client` has the editor's console errors.
7. **Commit** on `main` for small changes; a bigger change goes in a git worktree
   (`orca worktree create --repo path:~/Documents/personal/orca-http-client --name <task> …`).
   End commit messages with the `Co-Authored-By` line. Never commit `.orca/` or `node_modules/`.
8. **Release.** Bump `version` in `orca-plugin.json`, commit, tag `vX.Y.Z`, push the tag.
   `orca plugin update arliber.http-client` installs the newest tag (a new version needs a new
   approval).

## Docs

Orca's plugin reference is in
[stablyai/orca/docs/reference](https://github.com/stablyai/orca/tree/main/docs/reference):
`plugin-authoring.md` (custom editors, `session()`, shots, the worker), `plugin-manifest.md`
(every manifest field and its "Since" release), `plugin-host-api.md` (host methods and the
host-API → Orca version table), `plugin-isolated-frames.md` (what a frame can't do: no network,
no `navigator.clipboard`, `alert` is a no-op) and `plugin-theme-tokens.md` (the `--orca-*`
variables frames get). The generated typings in `.orca/types/` match the installed Orca and win
over the docs. `orca plugin <command> --help` too.

The `.http` format: [REST Client](https://github.com/Huachao/vscode-restclient#usage) and
[JetBrains HTTP Client](https://www.jetbrains.com/help/idea/exploring-http-syntax.html). The
stablyai grammar it must stay readable by is in
`~/Library/Application Support/orca/plugins/stablyai.orca-http/<hash>/syntaxes/http.tmLanguage.json`.

## Known gaps

- **Not supported yet:** environment files, request variables (`{{login.response…}}`),
  `$processEnv`, `$dotenv`, `# @prompt` variables, custom `$datetime` formats, sending `< ./file`
  bodies (the frame never gets a path, so the worker can't resolve one), running response
  handlers, sending cURL blocks, GraphQL/WebSocket methods, a cookie jar, client certificates
  and `rejectUnauthorized: false` for self-signed local servers, proxies (`HTTP_PROXY` is not
  read).
- **Size limits:** request bodies over ~60 KB can't be sent (bridge input 64 KiB); responses
  show the first 512 KiB. Chunking both through extra requests would lift them.
- **Ambiguity kept on purpose:** a comment in the header section shaped like `# Word: text` is
  shown as a disabled header. A body line starting with `###` starts a new request (the editor
  warns). Trailing `#` lines of a text body are treated as comments, not body.
- **Selection** is by index: after an outside change that adds or removes requests above, the
  selected request and kept responses may shift by one.
- **Screen readers:** the request list is a listbox, but the key/value tables are plain inputs
  without row semantics.
