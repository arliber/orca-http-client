# HTTP Client for Orca

A visual editor for `.http` and `.rest` files in [Orca](https://github.com/stablyai/orca). Open a
request file and you get the list of its requests, a form for the one you pick, and a **Send**
button with the response right below it. The file stays plain `.http` text, so VS Code's
REST Client and the JetBrains HTTP Client read it the same way.

![The HTTP Client editor in Orca: a list of thirteen httpbin.org requests and the file variables on the left, the selected GET with its query params on the right](docs/screenshot.png)

## Install

```sh
orca plugin install arliber/orca-http-client
```

Orca shows what the plugin may do and prints the command to approve it. It asks for
`trusted-worker` only: the editor has no network of its own, so a small worker process sends the
requests. It needs Orca 1.4.257 or newer.

`.http` and `.rest` files then open in the HTTP Client. **Source**, in the tab's view toggle, shows
the text. It works alongside the HTTP Request Files plugin (`stablyai.orca-http`), which colours
that text: install both.

## What it does

- **Every request in the file**, split by `###` lines, in a list on the left. Add, rename,
  duplicate, delete and drag to reorder them. A request is named by its `# @name` or its
  `### title`.
- **A form for the request:** method, URL, and tabs for query params, headers and the body. A
  header's checkbox comments its line out (`# Name: value`) and back in. The body editor colours
  JSON and XML, formats JSON, and sets the `Content-Type` for you.
- **Send** with the button or <kbd>Cmd</kbd>/<kbd>Ctrl</kbd>+<kbd>Enter</kbd>; <kbd>Esc</kbd>
  cancels. Redirects are followed and a request gives up after 30 seconds, unless it says
  otherwise with `# @no-redirect` or `# @timeout 60` (seconds).
- **The response:** status, time (hover for DNS, connect, TLS and first byte), size, headers,
  and the body pretty-printed and coloured when it is JSON, raw otherwise; images show as
  images. Copy the body or save it to a file. DNS failures, refused connections, TLS problems and
  timeouts each say what went wrong.
- **File variables:** `@host = https://api.example.com` once, `{{host}}` anywhere. Edit them in
  the Variables section. The built-ins `{{$guid}}`, `{{$timestamp}}`, `{{$randomInt 1 100}}`,
  `{{$datetime iso8601}}` (and the JetBrains `{{$uuid}}`, `{{$isoTimestamp}}`,
  `{{$random.integer(1, 10)}}`) work too. The **Request** tab shows exactly what is sent once
  variables are filled in, and copies it as a cURL command.
- **Your file, untouched.** The editor changes only the lines you edit. Comments, blank lines,
  `< ./file` bodies, `> {% … %}` response handlers and anything else it doesn't understand stay
  exactly as they were. Edits made to the file outside the editor (by you in Source, or by an
  agent) merge with unsaved edits in the form.

New request files: **New HTTP request** in the tab bar's + menu or the command palette.

## The format

```http
@base = https://httpbin.org

### Get with query params
GET {{base}}/get?user=arik
Accept: application/json

### Post JSON
POST {{base}}/post
Content-Type: application/json
# X-Debug: 1

{
  "id": "{{$guid}}"
}
```

See [`examples/`](examples) for more: `httpbin.http` to try every part of the editor, and
`syntax-tour.http` for the syntax it reads and keeps.

## Not yet

Environment files (`http-client.env.json`, REST Client environments), request variables
(`{{login.response.body.token}}`), `{{$processEnv}}` and `{{$dotenv}}`, prompt variables,
sending a body read from a file (`< ./data.json`), running response handlers, cURL blocks,
GraphQL and WebSocket requests, cookies kept between requests, and request bodies larger than
about 60 KB. Responses are shown up to 512 KB and aren't saved.

## Develop

Orca runs the TypeScript directly; there is no build step.

```sh
orca plugin test .        # parser, edits, variables, merge, and the worker against a local server
orca plugin check .       # manifest and editor checks
orca plugin dev load .    # load this folder into Orca
orca plugin shot . --editor examples/httpbin.http
```

[`CLAUDE.md`](CLAUDE.md) has the full development notes.

## License

MIT
