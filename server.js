const express = require("express");
const multer = require("multer");
const QRCode = require("qrcode");
const crypto = require("crypto");
const os = require("os");
const path = require("path");

const PORT = process.env.PORT || 3000;
const MAX_FILE = 20 * 1024 * 1024;       // one file
const MAX_FILES = 50;                    // files in one room
const MAX_TOTAL = 200 * 1024 * 1024;     // everything held in memory
const MAX_ROOMS = 100;
const ROOM_TTL = 60 * 60 * 1000;         // a room is deleted after 1 idle hour

// Rooms live in memory only, so a restart removes every uploaded file.
const rooms = new Map(); // code -> { files: [], clients: Set, touched }
let totalBytes = 0;

const app = express();
app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));
app.get("/vendor/pdf-lib.js", (req, res) =>
  res.sendFile(path.join(__dirname, "node_modules/pdf-lib/dist/pdf-lib.min.js")));

function newCode() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 8 }, () => letters[crypto.randomInt(letters.length)]).join("");
}

// On your own laptop "localhost" means nothing to a phone, so use the Wi-Fi address.
function lanAddress() {
  const all = Object.entries(os.networkInterfaces())
    .flatMap(([name, list]) => list.map(i => ({ name, ...i })))
    .filter(i => i.family === "IPv4" && !i.internal);
  const wifi = all.find(i => /wi-?fi|wlan|^en0/i.test(i.name));
  return (wifi || all[0])?.address;
}

const publicList = room => room.files.map(({ data, ...info }) => info);

// Push the latest list to every device in the room.
function broadcast(room) {
  const message = `data: ${JSON.stringify(publicList(room))}\n\n`;
  room.clients.forEach(res => res.write(message));
}

function findRoom(req, res, next) {
  req.room = rooms.get(req.params.code);
  if (!req.room) return res.status(404).json({ error: "This session has ended. Start a new one." });
  req.room.touched = Date.now();
  next();
}

app.post("/api/rooms", (req, res) => {
  if (rooms.size >= MAX_ROOMS) return res.status(503).json({ error: "Server is busy. Try later." });
  const code = newCode();
  rooms.set(code, { files: [], clients: new Set(), touched: Date.now() });
  res.json({ code });
});

app.get("/api/rooms/:code/invite", findRoom, async (req, res) => {
  let origin = `${req.get("x-forwarded-proto") || req.protocol}://${req.get("host")}`;
  const lan = lanAddress();
  if (/^(localhost|127\.)/.test(req.hostname) && lan) origin = `http://${lan}:${PORT}`;
  const url = `${origin}/#${req.params.code}`;
  res.json({ url, qr: await QRCode.toDataURL(url, { width: 220, margin: 1 }) });
});

// Server-Sent Events: a one-way live connection from server to browser.
app.get("/api/rooms/:code/events", findRoom, (req, res) => {
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  res.flushHeaders();
  req.room.clients.add(res);
  res.write(`data: ${JSON.stringify(publicList(req.room))}\n\n`);
  const ping = setInterval(() => { req.room.touched = Date.now(); res.write(": ping\n\n"); }, 25000);
  req.on("close", () => { clearInterval(ping); req.room.clients.delete(res); });
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE, files: 1 },
  defParamCharset: "utf8",
});

app.post("/api/rooms/:code/files", findRoom, upload.single("file"), (req, res) => {
  const f = req.file;
  if (!f) return res.status(400).json({ error: "No file received." });
  // Check the file's first bytes instead of trusting its name.
  const isPdf = f.buffer.subarray(0, 5).toString() === "%PDF-";
  const isJpg = f.buffer[0] === 0xff && f.buffer[1] === 0xd8;
  if (!isPdf && !isJpg) return res.status(415).json({ error: "Only photos and PDFs are allowed." });
  if (req.room.files.length >= MAX_FILES || totalBytes + f.size > MAX_TOTAL)
    return res.status(413).json({ error: "Storage is full. Remove some files." });

  totalBytes += f.size;
  req.room.files.push({
    id: crypto.randomUUID(),
    name: f.originalname.slice(0, 120),
    kind: isPdf ? "pdf" : "image",
    device: req.body.device === "phone" ? "phone" : "laptop",
    rot: 0,
    data: f.buffer,
  });
  broadcast(req.room);
  res.sendStatus(201);
});

app.get("/api/rooms/:code/files/:id", findRoom, (req, res) => {
  const file = req.room.files.find(f => f.id === req.params.id);
  if (!file) return res.sendStatus(404);
  res.type(file.kind === "pdf" ? "application/pdf" : "image/jpeg");
  res.set("X-Content-Type-Options", "nosniff");
  res.send(file.data);
});

app.put("/api/rooms/:code/order", findRoom, (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
  const position = f => (ids.includes(f.id) ? ids.indexOf(f.id) : ids.length);
  req.room.files.sort((a, b) => position(a) - position(b));
  broadcast(req.room);
  res.sendStatus(204);
});

app.post("/api/rooms/:code/files/:id/rotate", findRoom, (req, res) => {
  const file = req.room.files.find(f => f.id === req.params.id);
  if (!file) return res.sendStatus(404);
  file.rot = (file.rot + 90) % 360;
  broadcast(req.room);
  res.sendStatus(204);
});

app.delete("/api/rooms/:code/files", findRoom, (req, res) => {
  req.room.files.forEach(f => (totalBytes -= f.data.length));
  req.room.files = [];
  broadcast(req.room);
  res.sendStatus(204);
});

app.delete("/api/rooms/:code/files/:id", findRoom, (req, res) => {
  const i = req.room.files.findIndex(f => f.id === req.params.id);
  if (i >= 0) totalBytes -= req.room.files.splice(i, 1)[0].data.length;
  broadcast(req.room);
  res.sendStatus(204);
});

app.use((err, req, res, next) => {
  const tooBig = err.code === "LIMIT_FILE_SIZE";
  res.status(tooBig ? 413 : 400).json({ error: tooBig ? "File is over 20 MB." : "Request failed." });
});

setInterval(() => {
  for (const [code, room] of rooms) {
    if (Date.now() - room.touched < ROOM_TTL) continue;
    room.files.forEach(f => (totalBytes -= f.data.length));
    room.clients.forEach(res => res.end());
    rooms.delete(code);
  }
}, 60000);

app.listen(PORT, () => {
  console.log(`On this computer: http://localhost:${PORT}`);
  if (lanAddress()) console.log(`On your phone (same Wi-Fi): http://${lanAddress()}:${PORT}`);
});
