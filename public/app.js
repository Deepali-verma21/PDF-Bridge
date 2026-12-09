const $ = id => document.getElementById(id);
const DEVICE = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? "phone" : "laptop";
let room, items = [], busy = false, dragging = false;

const say = (text, bad) => { $("status").textContent = text; $("status").className = bad ? "bad" : ""; };
const fileUrl = id => `/api/rooms/${room}/files/${id}`;

async function api(path, options) {
  const res = await fetch("/api/rooms/" + room + path, options);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Request failed.");
  return res;
}
const change = (path, options) => api(path, options).catch(e => say(e.message, true));

// The room code sits after # in the address. A visit without one starts a new room.
async function start() {
  room = location.hash.slice(1).replace(/[^A-Z0-9]/g, "");
  try {
    let invite = room && await fetch(`/api/rooms/${room}/invite`);
    if (!invite || !invite.ok) {
      const res = await fetch("/api/rooms", { method: "POST" });
      if (!res.ok) throw new Error();
      room = (await res.json()).code;
      history.replaceState(null, "", "#" + room);
      invite = await fetch(`/api/rooms/${room}/invite`);
    } else {
      $("connect").open = DEVICE === "laptop";
    }
    const { url, qr } = await invite.json();
    $("link").textContent = url;
    $("qr").src = qr;
  } catch {
    return say("Can't reach the server. Check that it is running, then reload.", true);
  }

  const events = new EventSource(`/api/rooms/${room}/events`);
  events.onopen = () => say("Ready. This is your " + DEVICE + ".");
  events.onmessage = e => { items = JSON.parse(e.data); render(); };
  events.onerror = () => say("Connection lost. Reload if it doesn't come back.", true);
}
addEventListener("hashchange", () => location.reload());

function button(text, label, onclick, disabled) {
  const b = document.createElement("button");
  b.textContent = text; b.title = label; b.setAttribute("aria-label", label);
  b.disabled = !!disabled; b.onclick = onclick;
  return b;
}
function element(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className; el.textContent = text || "";
  return el;
}

function render() {
  if (dragging) return; // redrawn when the drag ends
  $("list").replaceChildren(...items.map((it, i) => {
    const li = element("li", ""), grip = element("span", "grip", "≡");
    grip.title = "Drag to reorder";
    grip.onpointerdown = e => startDrag(e, li);
    li.dataset.id = it.id;

    const thumb = element("div", "thumb", it.kind === "pdf" ? "PDF" : "");
    if (it.kind === "image") {
      const img = element("img", "");
      img.src = fileUrl(it.id); img.alt = "";
      img.style.transform = `rotate(${it.rot}deg)`;
      img.onclick = () => preview(img.src, it.rot || 0);
      thumb.append(img);
    }
    const info = element("div", "info");
    info.append(element("div", "", it.name), element("small", "", "From " + it.device));

    const acts = element("div", "acts");
    acts.append(
      button("↑", "Move up", () => move(i, i - 1), i === 0),
      button("↓", "Move down", () => move(i, i + 1), i === items.length - 1));
    if (it.kind === "image")
      acts.append(button("⟳", "Rotate", () => change(`/files/${it.id}/rotate`, { method: "POST" })));
    acts.append(button("✕", "Remove", () => change(`/files/${it.id}`, { method: "DELETE" })));

    li.append(grip, thumb, info, acts);
    return li;
  }));
  $("count").textContent = items.length ? `Your pages (${items.length})` : "Your pages";
  $("empty").hidden = items.length > 0;
  $("clear").hidden = !items.length;
  $("make").disabled = !items.length || busy;
  $("file").disabled = $("camera").disabled = busy;
}

function move(from, to) {
  const ids = items.map(i => i.id);
  ids.splice(to, 0, ids.splice(from, 1)[0]);
  reorder(ids);
}
function reorder(ids) {
  items.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  render();
  change("/order", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
}

// Works with mouse and touch. The dragged row follows the pointer; its neighbours slide out of the way.
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const motion = ms => ({duration: calm.matches ? 0 : ms, easing: "cubic-bezier(.2,.8,.2,1)"});
function slide(row, moveIt) {
  const before = row.getBoundingClientRect().top;
  moveIt();
  row.getAnimations().forEach(a => a.cancel());
  const gap = before - row.getBoundingClientRect().top;
  row.animate([{transform: `translateY(${gap}px)`}, {transform: "none"}], motion(180));
}
function startDrag(e, li) {
  if (busy || dragging || e.button !== 0) return;
  e.preventDefault();
  dragging = true;
  li.getAnimations().forEach(a => a.cancel());
  li.classList.add("dragging");
  const list = $("list"), pointer = e.pointerId;
  const inList = y => y - list.getBoundingClientRect().top;
  const grabbed = inList(e.clientY) - li.offsetTop; // where on the row it was picked up
  let y = e.clientY, frame;
  const place = () => {
    const at = inList(y);
    let p;
    // offsetTop ignores running animations, so rows don't flicker back and forth
    while ((p = li.previousElementSibling) && at < p.offsetTop + p.offsetHeight / 2) slide(p, () => li.after(p));
    while ((p = li.nextElementSibling) && at > p.offsetTop + p.offsetHeight / 2) slide(p, () => li.before(p));
    li.style.transform = `translateY(${at - grabbed - li.offsetTop}px) scale(1.03)`;
  };
  const scroll = () => { // keep scrolling while the finger rests near an edge
    const step = y < 70 ? -9 : y > innerHeight - 70 ? 9 : 0;
    if (step) { scrollBy(0, step); place(); }
    frame = requestAnimationFrame(scroll);
  };
  const move = ev => { if (ev.pointerId === pointer) { y = ev.clientY; place(); } };
  const end = ev => {
    if (ev.pointerId !== pointer) return;
    removeEventListener("pointermove", move); removeEventListener("pointerup", end); removeEventListener("pointercancel", end);
    cancelAnimationFrame(frame);
    const ids = [...list.children].map(x => x.dataset.id);
    const from = li.style.transform || "none";
    li.style.transform = "";
    const drop = li.animate([{transform: from}, {transform: "none"}], motion(200));
    const done = () => {
      dragging = false; li.classList.remove("dragging");
      if (ev.type === "pointerup") reorder(ids);
      else render();
    };
    drop.finished.then(done, done);
  };
  addEventListener("pointermove", move); addEventListener("pointerup", end); addEventListener("pointercancel", end);
  place();
  frame = requestAnimationFrame(scroll);
}
// Photos become upright JPEGs, at most 2200px, so uploads and the PDF stay small.
async function toJpeg(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = new Image(); im.src = url; await im.decode();
    const k = Math.min(1, 2200 / Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(im, 0, 0, c.width, c.height);
    return await new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(), "image/jpeg", .85));
  } finally { URL.revokeObjectURL(url); }
}

async function add(files) {
  if (busy || !files.length) return;
  busy = true; render();
  const failed = [];
  for (const [i, f] of files.entries()) {
    say(`Adding ${i + 1} of ${files.length}: ${f.name}`);
    try {
      const pdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
      let blob = f;
      if (pdf) {
        try { await PDFLib.PDFDocument.load(await f.arrayBuffer()); }
        catch { throw new Error("This PDF is locked or damaged."); }
      } else {
        try { blob = await toJpeg(f); }
        catch { throw new Error("This type can't be read. Use JPG, PNG or PDF."); }
      }
      const form = new FormData();
      form.append("device", DEVICE);
      form.append("file", blob, f.name);
      await api("/files", { method: "POST", body: form });
    } catch (e) {
      failed.push(`${f.name}: ${e.message}`);
    }
  }
  busy = false; render();
  say(failed.length ? failed.join(" ") : "Files added.", failed.length > 0);
}

// Re-encode a photo smaller when a lighter PDF is wanted.
async function shrink(bytes, maxSide, quality) {
  const bitmap = await createImageBitmap(new Blob([bytes], {type: "image/jpeg"}));
  const k = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bitmap.width * k); c.height = Math.round(bitmap.height * k);
  c.getContext("2d").drawImage(bitmap, 0, 0, c.width, c.height);
  const blob = await new Promise(ok => c.toBlob(ok, "image/jpeg", quality));
  return blob.size < bytes.byteLength ? blob.arrayBuffer() : bytes;
}
async function numberPages(doc) {
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  const pages = doc.getPages();
  pages.forEach((page, i) => {
    const text = `${i + 1} / ${pages.length}`, half = font.widthOfTextAtSize(text, 10) / 2;
    const {x, y, width: w, height: h} = page.getCropBox();
    const turn = ((page.getRotation().angle % 360) + 360) % 360; // some PDFs store sideways pages
    const [px, py] = {0: [w / 2 - half, 10], 90: [w - 10, h / 2 - half], 180: [w / 2 + half, h - 10], 270: [10, h / 2 + half]}[turn] || [w / 2 - half, 10];
    page.drawText(text, {x: x + px, y: y + py, size: 10, font, color: PDFLib.rgb(.25, .25, .25), rotate: PDFLib.degrees(turn)});
  });
}
function preview(src, rot) {
  $("big").src = src;
  $("big").style.transform = `rotate(${rot}deg)`;
  $("big").className = rot % 180 ? "side" : "";
  $("viewer").hidden = false;
  $("close").focus();
}
$("viewer").onclick = () => { $("viewer").hidden = true; };
addEventListener("keydown", e => { if (e.key === "Escape") $("viewer").hidden = true; });
$("camlabel").hidden = DEVICE !== "phone";
$("camera").onchange = e => { const f = [...e.target.files]; e.target.value = ""; add(f); };

async function build(list, fit) {
  const {PDFDocument, degrees} = PDFLib;
  const out = await PDFDocument.create();
  for (const it of list) {
    const res = await fetch(fileUrl(it.id));
    if (!res.ok) throw new Error("Couldn't open " + it.name);
    let bytes = await res.arrayBuffer();
    const level = {medium: [1600, .7], low: [1100, .55]}[$("quality").value];
    if (it.kind === "image" && level) bytes = await shrink(bytes, ...level);
    if (it.kind === "pdf") {
      const src = await PDFDocument.load(bytes);
      (await out.copyPages(src, src.getPageIndices())).forEach(p => out.addPage(p));
      continue;
    }
    const img = await out.embedJpg(bytes), r = it.rot || 0, side = r % 180 !== 0;
    const w = side ? img.height : img.width, h = side ? img.width : img.height; // size as seen
    let W, H, m = 0;
    if (fit) { const k = 842 / Math.max(w, h); W = w * k; H = h * k; }
    else { [W, H] = w > h ? [841.89, 595.28] : [595.28, 841.89]; m = 24; }
    if ($("numbers").checked) m = 24; // keep numbers off the photo
    const k = Math.min((W - 2 * m) / w, (H - 2 * m) / h);
    const bw = w * k, bh = h * k, x = (W - bw) / 2, y = (H - bh) / 2;
    // pdf-lib rotates counter-clockwise about the image's corner; shift the corner to match
    const at = {0: [x, y], 90: [x, y + bh], 180: [x + bw, y + bh], 270: [x + bw, y]}[r];
    out.addPage([W, H]).drawImage(img, {x: at[0], y: at[1], width: img.width * k, height: img.height * k, rotate: degrees(-r)});
  }
  if ($("numbers").checked) await numberPages(out);
  return out.save();
}

$("make").onclick = async () => {
  busy = true; render(); say("Building your PDF…");
  try {
    const bytes = await build(items.slice(), $("size").value === "fit");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    link.download = ($("name").value.trim().replace(/[\\/:*?"<>|]/g, " ") || "My documents") + ".pdf";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    say(`PDF created (${(bytes.length / 1048576).toFixed(2)} MB). Check your downloads.`);
  } catch (e) {
    say("Couldn't create the PDF. " + e.message, true);
  }
  busy = false; render();
};

$("clear").onclick = () => { $("confirm").hidden = false; };
$("no").onclick = () => { $("confirm").hidden = true; };
$("yes").onclick = async () => {
  $("confirm").hidden = true;
  try { await api("/files", { method: "DELETE" }); say("All files removed."); }
  catch (e) { say(e.message, true); }
};

$("file").onchange = e => { const files = [...e.target.files]; e.target.value = ""; add(files); };
const drop = $("drop");
drop.ondragover = e => { e.preventDefault(); drop.classList.add("over"); };
drop.ondragleave = () => drop.classList.remove("over");
drop.ondrop = e => { e.preventDefault(); drop.classList.remove("over"); add([...e.dataTransfer.files]); };

start();
