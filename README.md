# Droplink

[![CI](https://github.com/kritagya20/Droplink/actions/workflows/ci.yml/badge.svg)](https://github.com/kritagya20/Droplink/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

Hand someone a file, straight from your browser to theirs. No account, no app to install, and no copy of the file on a server.

![Droplink after choosing a video: two tin cans on a string, a link to copy, a QR code and a short code to read aloud](.github/images/invite.jpg)

## Why

Moving one file from a laptop to a phone often means emailing it to yourself, signing in to a chat app, or uploading it to a stranger's server. Droplink connects the two browsers and sends the file directly between them. When both pages are closed, there is nothing left online to delete.

- **Direct.** Files travel over an encrypted WebRTC connection between the two devices.
- **Three ways to connect.** Share a link, scan a QR code, or read out an 8-character code.
- **Nobody joins unseen.** Both screens show a 3-digit number, and you let the other person in only if it matches.
- **Nothing arrives unasked.** The receiver sees the name, the real file type and the size before accepting.
- **Checked on arrival.** A SHA-256 hash confirms that the file received is the file sent.

## Status

Droplink is in active development. Pairing and direct transfer work. Know these limits before you rely on it:

- One file at a time, up to 50 MB.
- Both people keep the page open until the transfer finishes. An interrupted transfer starts again from the beginning.
- Some mobile and office networks block direct connections. There is no relay to fall back on yet, so those transfers cannot start.
- The two devices see each other's IP address, as in any direct connection.
- Testing so far has been in Chromium. Safari, Firefox and real phones still need a full pass.

Next up: an encrypted relay for blocked networks, and resuming interrupted transfers.

## How it works

The server only introduces the two browsers. The file never passes through it.

```mermaid
sequenceDiagram
    participant A as Sender's browser
    participant S as Pairing server
    participant B as Receiver's browser

    A->>S: Create a room
    S-->>A: Short code
    Note over A: Shows a link, QR code and code
    A-->>B: Link shared by chat, camera or voice
    B->>S: Ask to join
    S-->>A: Someone is asking, number 042
    S-->>B: Your number is 042
    A->>S: Numbers match, let them in
    A->>S: Connection details
    S->>B: Connection details
    B->>S: Connection details
    S->>A: Connection details
    A->>B: Direct encrypted connection
    A->>B: Offer: name, size, hash
    B->>A: Accept
    A->>B: The file
    B->>A: Hash matches
```

Either person can send once connected; the diagram shows the most common order.

| Part | Built with | Job |
| --- | --- | --- |
| [`server/`](server) | Go, one dependency ([coder/websocket](https://github.com/coder/websocket)) | Rooms, codes, approval and limits, all in memory. There is no database |
| [`web/`](web) | React, TypeScript, Vite | The app: connecting, transferring and every screen |

## Security and privacy

**Who sees what**

| | Your file, its name and size | IP addresses |
| --- | --- | --- |
| The other person | Yes, the file only after accepting it | Yes |
| The pairing server | No | Yes. Logs hold only a keyed hash, and the key changes daily |
| Cloudflare (hosts the page, STUN) | No | Yes |

**Protection against someone in the middle.** Links and QR codes carry a 128-bit secret after the `#`, a part that browsers never send to a server. Both devices use it to prove that they see the same encryption keys, so even a dishonest pairing server cannot slip in between. A typed code is too short to carry the secret, and the app says that such a connection is not checked. As with any web app, you still trust whoever serves the page.

**Hostile input.** Everything from the other browser is treated as untrusted. Messages are checked field by field, file names are cleaned, received files are never opened or previewed, and a sender that goes over the agreed size is cut off.

**What Droplink cannot do:** tell you whether a file is safe to open. Accept files only from people you know.

Found a vulnerability? Please do not post the details in a public issue. Open an issue that only asks for a private contact.

## Run it locally

You need [Go](https://go.dev/dl/) 1.26.2 or newer and [Node.js](https://nodejs.org/) 24.

```bash
git clone https://github.com/kritagya20/Droplink.git
cd Droplink
```

Start the server in one terminal:

```bash
cd server
ALLOWED_ORIGINS=http://localhost:5173 go run ./cmd/server
```

Start the website in a second one, also from the `Droplink` folder:

```bash
cd web
npm ci
VITE_SERVER_URL=http://localhost:8080 npm run dev
```

Open <http://localhost:5173> in two tabs, and send yourself a file. To try it between two devices, deploy it first: browsers allow the cryptography it needs only on HTTPS or `localhost`.

If the page cannot reach the server, check that its address in the browser is exactly the one in `ALLOWED_ORIGINS`, port included.

## Configuration

| Variable | Used by | Meaning |
| --- | --- | --- |
| `ALLOWED_ORIGINS` | Server, required | Website addresses that may connect, separated by commas, such as `https://example.com`. Wildcards are refused |
| `PORT` | Server | Defaults to `8080` |
| `NEW_ROOMS_ENABLED` | Server | `false` stops new connections in an emergency |
| `LIMIT_*` | Server | Overrides for the built-in limits |
| `VITE_SERVER_URL` | Website build, required | Address of the server. It ends up in the public page, so never put a secret in a `VITE_*` variable |

[`.env.example`](.env.example) lists every name, including a few reserved for the relay. It is a reference: neither part loads a root `.env` file by itself. Default limits are in [`server/internal/config/limits.go`](server/internal/config/limits.go) and [`server/internal/room/limits.go`](server/internal/room/limits.go).

## Tests

```bash
# In server/
go vet ./...
go test -race ./...

# In web/
npm run typecheck
npm test
```

CI runs these on every pull request, along with formatting, dependency checks and a Docker build.

Two more suites run by hand:

- **Real WebRTC connections.** With the website running, open <http://localhost:5173/browser-tests/>. It sends files up to 50 MB and plays a cheating sender.
- **Abuse limits.** [`server/cmd/attack`](server/cmd/attack/main.go) floods a server on your own computer and checks that every limit holds.

## Deploy

**Server.** [`render.yaml`](render.yaml) describes a free [Render](https://render.com/) web service, and [`server/Dockerfile`](server/Dockerfile) builds the image. Set `ALLOWED_ORIGINS` to your website's address. Run a single instance, because rooms live in its memory. Outside local development the server needs the `CF-Connecting-IP` header, which Cloudflare sets in front of Render. On a host without it, every connection is refused; see [`clientip.go`](server/internal/ws/clientip.go).

**Website.** [`web/wrangler.jsonc`](web/wrangler.jsonc) serves the build as static files on Cloudflare Workers:

```bash
cd web
VITE_SERVER_URL=https://your-server.example.com npm run build
npx wrangler deploy
```

The build also writes a `_headers` file with a strict Content Security Policy that allows connections only to your server.

## Project layout

```text
server/
  cmd/server/         Entry point
  cmd/attack/         Load and abuse test for a local server
  internal/config/    Settings and limits
  internal/room/      Rooms, codes and expiry
  internal/limit/     Rate limits
  internal/ws/        WebSocket messages and pairing steps
web/
  src/protocol/       Message formats and strict parsing
  src/connection/     Invitations and the session from start to end
  src/webrtc/         Direct connection and key check
  src/transfer/       Sending, receiving and checking files
  src/qr/             QR code generator
  src/screens/        User interface
  browser-tests/      Tests with real connections
```

## Contributing

Bug reports are welcome; include the browser, the device and the kind of network. For anything larger than a small fix, please open an issue first so that we can agree on the approach.

Commits follow `type(scope): short message`, for example `fix(transfer): handle an empty file`.

## License

[Apache License 2.0](LICENSE)
