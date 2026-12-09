# PDF Bridge

Collect documents from your phone and laptop in one list, arrange them, and download a single PDF.

## Features
- Pair devices by scanning a QR code (no login)
- Live sync between devices
- Drag to reorder, rotate photos, remove files
- Merges photos and PDFs in the browser

## Run it
Needs [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000 on your laptop, then scan the QR code with your phone.
Both devices must be on the same Wi-Fi. If the phone can't connect:
- Allow Node.js through your firewall (Windows asks the first time).
- College and public Wi-Fi often block this. Use your phone's hotspot for the laptop instead.

## Deploy it
Push to GitHub, then create a Node web service on a host such as Render.
Build command `npm install`, start command `npm start`. Run a single instance,
because sessions are kept in that server's memory.

## How it works
| Part | Tech |
|---|---|
| Server and uploads | Node.js, Express, Multer |
| Live sync | Server-Sent Events |
| Pairing | Random 8-character room code in a QR code |
| PDF creation | pdf-lib, in the browser |

## Limits
- 20 MB per file, 50 files per session, 200 MB across the server
- Files are held in memory and deleted after an idle hour or a restart
- Anyone with the session link can see its files, so don't share the link
- There is no rate limiting. Add it before opening the site to many users.
- Use HTTPS when deployed (Render provides it). On local Wi-Fi, traffic is unencrypted.

## Use it without internet
1. Once, while online: run `npm install` (or double-click `start.bat` on Windows).
2. Later, turn on your phone's hotspot and connect the laptop to it. No internet is needed.
3. Double-click `start.bat` (or run `npm start`), then scan the QR code.
