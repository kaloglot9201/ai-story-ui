const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");

const PORT = process.env.PORT || 3000;
const HOST = "0.0.0.0";
const DATA = path.join(__dirname, "data");
const SAVE = path.join(DATA, "save.json");
const MODELS = path.join(__dirname, "models");
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(MODELS, { recursive: true });

let L = { key: "", llama: null, model: null, context: null };
let localBusy = false;

async function ensureLocal(p) {
  const key = [p.localModel, p.ctx, p.gpuLayers].join("|");
  if (L.key === key && L.context) return;
  let lib;
  try { lib = await import("node-llama-cpp"); }
  catch (e) { throw new Error("Не установлена библиотека node-llama-cpp. Закрой окно и запусти start.bat заново (нужен интернет)."); }
  const file = path.join(MODELS, path.basename(p.localModel || ""));
  if (!p.localModel || !fs.existsSync(file))
    throw new Error("Файл модели не найден в папке models. Выбери модель в меню (Подключение).");
  if (L.context) { try { await L.context.dispose(); } catch (e) {} }
  if (L.model) { try { await L.model.dispose(); } catch (e) {} }
  L = { key: "", llama: L.llama, model: null, context: null };
  if (!L.llama) L.llama = await lib.getLlama();
  const want = parseInt(p.ctx) || 8192;
  const opts = { modelPath: file, defaultContextFlashAttention: true };
  const g = parseInt(p.gpuLayers);
  opts.gpuLayers = !isNaN(g) ? g : { fitContext: { contextSize: want } };
  L.model = await L.llama.loadModel(opts);

  let size = want, ctx = null, fa = true;
  while (size >= 1024 && !ctx) {
    try { ctx = await L.model.createContext({ contextSize: size, flashAttention: fa }); }
    catch (e) {
      const msg = String((e && e.message) || e);
      const mem = /VRAM|memory/i.test(msg) || (e && e.name === "InsufficientMemoryError");
      if (mem) size = Math.floor((size * 0.8) / 256) * 256;
      else if (fa) fa = false;
      else throw e;
    }
  }
  if (!ctx) throw new Error("Не хватает видеопамяти даже для контекста 1024. Закрой программы, которые используют видеокарту, или впиши в настройках меньшее число слоёв на видеокарте (например 20).");
  L.context = ctx; L.ctxActual = size; L.ctxWanted = want; L.lib = lib; L.key = key;
}

async function generateLocal(p, res, signal) {
  if (localBusy) { res.writeHead(429, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Идёт другая генерация, подожди."); }
  localBusy = true;
  try { return await generateLocalInner(p, res, signal); }
  finally { localBusy = false; }
}

async function generateLocalInner(p, res, signal) {
  await ensureLocal(p);
  const sys = (p.messages[0] && p.messages[0].content) || "";
  const user = p.messages[p.messages.length - 1].content;
  const seq = L.context.getSequence();
  const session = new L.lib.LlamaChatSession({ contextSequence: seq, systemPrompt: sys });
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  res.write("data: " + JSON.stringify({ info: { contextSize: L.ctxActual, requested: L.ctxWanted, gpuLayers: L.model && L.model.gpuLayers } }) + "\n\n");
  try {
    await session.prompt(user, {
      maxTokens: p.max_tokens, temperature: p.temperature,
      ...(p.top_p ? { topP: p.top_p } : {}),
      signal, stopOnAbortSignal: true,
      onTextChunk(chunk) { res.write("data: " + JSON.stringify({ choices: [{ delta: { content: chunk } }] }) + "\n\n"); },
    });
  } finally {
    try { session.dispose && session.dispose(); } catch (e) {}
    try { seq.dispose && seq.dispose(); } catch (e) {}
  }
  res.write("data: [DONE]\n\n"); res.end();
}

const readBody = (req) => new Promise((resolve) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => resolve(b)); });
const clean = (u) => String(u || "").trim().replace(/\/+$/, "");
const headers = (key) => { const h = { "Content-Type": "application/json" }; if (key) h.Authorization = "Bearer " + key; return h; };

const COVERS = path.join(__dirname, "covers");
fs.mkdirSync(COVERS, { recursive: true });
const MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
const SETTINGS = path.join(DATA, "settings.json");
const KINDS = { scenarios: path.join(DATA, "scenarios"), sessions: path.join(DATA, "sessions") };
Object.values(KINDS).forEach((d) => fs.mkdirSync(d, { recursive: true }));
const idOk = (s) => /^[A-Za-z0-9_-]{1,64}$/.test(s || "");
const writeAtomic = (file, text) => { fs.writeFileSync(file + ".tmp", text); fs.renameSync(file + ".tmp", file); };
const readJson = (file, def) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return def; } };

function summarize(kind) {
  const dir = KINDS[kind];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => {
      const d = readJson(path.join(dir, f), null); if (!d) return null;
      const id = f.slice(0, -5);
      if (kind === "sessions") {
        const ents = d.entries || [];
        const lastAi = [...ents].reverse().find((e) => e.t === "ai");
        return { id, name: d.name || "Без названия", scenarioName: d.scenarioName || "", updated: d.updated || 0, cover: d.cover || "", count: ents.length, preview: lastAi ? String(lastAi.text).slice(0, 160) : "" };
      }
      return { id, name: d.name || "Без названия", cover: d.cover || "", desc: d.desc || "", updated: d.updated || 0, cards: (d.cards || []).length };
    }).filter(Boolean).sort((a, b) => b.updated - a.updated);
}

const MODS = path.join(__dirname, "mods");
fs.mkdirSync(MODS, { recursive: true });
const modIdOk = (s) => /^[a-z0-9_-]{1,40}$/.test(s || "");
const modPathOk = (p) => {
  if(typeof p !== "string" || !p.length || p.length > 200) return false;
  if(p.startsWith("/") || p.endsWith("/")) return false;
  const parts = p.split("/");
  if(parts.length > 8) return false;
  for(const seg of parts){
    if(seg === "" || seg === "." || seg === "..") return false;
    if(seg.length > 60) return false;
    if(!/^[\w.-]+$/.test(seg)) return false;
  }
  return true;
};
const modFileOk = (s) => {
  if(!modPathOk(s)) return false;
  const ext = (s.split(".").pop() || "").toLowerCase();
  return ["js","mjs","css","json","svg","txt","md"].includes(ext);
};
const realInside = (modDirReal, targetPath) => {
  try {
    const real = fs.realpathSync(targetPath);
    return real === modDirReal || real.startsWith(modDirReal + path.sep);
  } catch (e) {
    try {
      const parentReal = fs.realpathSync(path.dirname(targetPath));
      return parentReal === modDirReal || parentReal.startsWith(modDirReal + path.sep);
    } catch (e2) { return false; }
  }
};
const MODMIME = { js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", json: "application/json", svg: "image/svg+xml", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8" };

function listMods() {
  return fs.readdirSync(MODS, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith("_") && modIdOk(d.name)).map((d) => {
      const m = readJson(path.join(MODS, d.name, "manifest.json"), null); if (!m) return null;
      return { id: d.name, name: m.name || d.name, version: m.version || "", author: m.author || "", description: m.description || "", permissions: Array.isArray(m.permissions) ? m.permissions : [], js: m.js || "index.js", css: m.css || "", sandbox: !!m.sandbox, net: Array.isArray(m.net) ? m.net : [] };
    }).filter(Boolean);
}

(function migrate() {
  if (!fs.existsSync(SAVE) || fs.existsSync(SETTINGS) || fs.readdirSync(KINDS.sessions).length) return;
  const d = readJson(SAVE, null); if (!d) return;
  writeAtomic(SETTINGS, JSON.stringify({ cfg: d.cfg, ui: d.ui, gen: d.gen }));
  const id = "s" + Date.now().toString(36);
  writeAtomic(path.join(KINDS.sessions, id + ".json"), JSON.stringify({ id, name: "Моя история", scenarioName: "", created: Date.now(), updated: Date.now(), entries: d.entries || [], cards: d.cards || [], sys: d.sys, persona: d.persona, note: d.note, noteDepth: d.noteDepth }));
  fs.renameSync(SAVE, SAVE + ".bak");
  console.log("Старое сохранение перенесено в сессию «Моя история».");
})();

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");

    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(fs.readFileSync(path.join(__dirname, "index.html")));
    }

    const staticMatch = url.pathname.match(/^\/(css|js|assets)\/([\w.-]+)$/);
    if (req.method === "GET" && staticMatch) {
      const filePath = path.join(__dirname, staticMatch[1], staticMatch[2]);
      const ext = path.extname(filePath).slice(1).toLowerCase();
      const mime = { css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", svg: "image/svg+xml", ico: "image/x-icon", woff2: "font/woff2" };
      if (mime[ext] && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        res.writeHead(200, { "Content-Type": mime[ext] });
        return res.end(fs.readFileSync(filePath));
      }
    }

    if (req.method === "GET" && url.pathname === "/api/load") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(fs.existsSync(SAVE) ? fs.readFileSync(SAVE) : "{}");
    }

    if (req.method === "POST" && url.pathname === "/api/save") {
      const body = await readBody(req); JSON.parse(body); fs.writeFileSync(SAVE + ".tmp", body); fs.renameSync(SAVE + ".tmp", SAVE);
      res.writeHead(200); return res.end("ok");
    }

    if (req.method === "GET" && url.pathname === "/api/mods") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(listMods()));
    }

    const mm = url.pathname.match(/^\/mods\/([a-z0-9_-]{1,40})\/([\w.-]+)$/);
    if (req.method === "GET" && mm) {
      const ext = (mm[2].split(".").pop() || "").toLowerCase();
      const file = path.join(MODS, mm[1], mm[2]);
      if (!MODMIME[ext] || !fs.existsSync(file)) { res.writeHead(404); return res.end("not found"); }
      res.writeHead(200, { "Content-Type": MODMIME[ext], "Cache-Control": "no-cache" });
      return res.end(fs.readFileSync(file));
    }

    if (req.method === "POST" && url.pathname === "/api/mods/install") {
      const bad = (msg) => { res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }); return res.end(msg); };
      const { files } = JSON.parse(await readBody(req));
      if (!Array.isArray(files) || !files.length || files.length > 20) return bad("Нужно от 1 до 20 файлов");
      const byName = {};
      for (const f of files) {
        if (!f || !modFileOk(f.name) || typeof f.content !== "string" || f.content.length > 2000000) return bad("Недопустимый файл: " + (f && f.name));
        byName[f.name] = f.content;
      }
      let manifest = null;
      if (byName["manifest.json"]) {
        try { manifest = JSON.parse(byName["manifest.json"]); }
        catch (e) { return bad("manifest.json не парсится: " + e.message); }
      } else {
        const js = files.find((f) => f.name.toLowerCase().endsWith(".js"));
        const m = js && js.content.match(new RegExp("^\\s*\\x2f\\*MOD\\s*([\\s\\S]*?)\\*\\x2f"));
        if (m) { try { manifest = JSON.parse(m[1]); manifest.js = js.name; } catch (e) { return bad("Комментарий MOD не парсится: " + e.message); } }
      }
      if (!manifest || !modIdOk(manifest.id)) return bad("Нужен manifest.json с полем id или комментарий MOD в начале .js файла");
      manifest.js = manifest.js || "index.js";
      if (!byName[manifest.js]) return bad("В наборе нет файла " + manifest.js);
      const dir = path.join(MODS, manifest.id);
      fs.mkdirSync(dir, { recursive: true });
      for (const n in byName) if (n !== "manifest.json") fs.writeFileSync(path.join(dir, n), byName[n]);
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ id: manifest.id, name: manifest.name || manifest.id }));
    }

    // === Файлы мода (чтение/запись/удаление/список в свою папку, с подпапками) ===
    {
      const m = url.pathname.match(/^\/api\/mods\/([a-z0-9_-]{1,40})\/files(?:\/(.*))?$/);
      if (m) {
        const modId = m[1];
        const tail = m[2] || "";
        if (!modIdOk(modId)) { res.writeHead(400); return res.end("bad mod id"); }
        const modDir = path.join(MODS, modId);
        if (!fs.existsSync(modDir)) { res.writeHead(404); return res.end("mod not found"); }
        const modDirResolved = path.resolve(modDir);

        // GET без пути = список файлов/папок
        if (!tail && req.method === "GET") {
          const out = [];
          const walk = (dir, prefix) => {
            let entries;
            try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch(e) { return; }
            for (const de of entries) {
              if (out.length >= 5000) return;
              const rel = prefix ? prefix + "/" + de.name : de.name;
              const full = path.join(dir, de.name);
              if (de.isDirectory()) {
                out.push({ path: rel, type: "dir" });
                walk(full, rel);
              } else {
                let size = 0;
                try { size = fs.statSync(full).size; } catch (e) {}
                out.push({ path: rel, type: "file", size });
              }
            }
          };
          walk(modDirResolved, "");
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ files: out }));
        }

        let fileName = "";
        try { fileName = decodeURIComponent(tail); } catch (e) { res.writeHead(400); return res.end("bad encoding"); }
        if (!modPathOk(fileName)) { res.writeHead(400); return res.end("bad path"); }
        if (fileName.toLowerCase() === "manifest.json") { res.writeHead(403); return res.end("manifest.json is read-only"); }

        const filePath = path.resolve(path.join(modDir, fileName));
        if (!filePath.startsWith(modDirResolved + path.sep)) { res.writeHead(403); return res.end("forbidden"); }
        let modDirReal;
        try { modDirReal = fs.realpathSync(modDirResolved); } catch (e) { modDirReal = modDirResolved; }
        if (!realInside(modDirReal, filePath)) { res.writeHead(403); return res.end("forbidden (symlink)"); }
        
        if (req.method === "GET") {
          if (!modFileOk(fileName)) { res.writeHead(400); return res.end("bad extension"); }
          if (!fs.existsSync(filePath)) { res.writeHead(404); return res.end("not found"); }
          res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
          return res.end(fs.readFileSync(filePath));
        }
        if (req.method === "POST") {
          if (!modFileOk(fileName)) { res.writeHead(400); return res.end("bad extension"); }
          const data = await readBody(req);
          if (data.length > 2000000) { res.writeHead(413); return res.end("too large"); }
          fs.mkdirSync(path.dirname(filePath), { recursive: true });
          fs.writeFileSync(filePath, data);
          res.writeHead(200); return res.end("ok");
        }
        if (req.method === "DELETE") {
          if (!fs.existsSync(filePath)) { res.writeHead(404); return res.end("not found"); }
          fs.rmSync(filePath, { recursive: true, force: true });
          res.writeHead(200); return res.end("ok");
        }
      }
    }

    // === Прокси для сети (защита от SSRF) ===
    if (req.method === "POST" && url.pathname === "/api/proxy") {
      const { url: targetUrl, opts, timeout } = JSON.parse(await readBody(req));
      if (!/^https?:\/\//.test(targetUrl)) { res.writeHead(400); return res.end("bad url"); }
      try {
        const u = new URL(targetUrl);
        const h = u.hostname;
        if (h === "localhost" || h === "127.0.0.1" || h === "0.0.0.0" ||
            h.startsWith("192.168.") || h.startsWith("10.") ||
            h.startsWith("169.254.") || h.endsWith(".local")) {
          res.writeHead(403); return res.end("forbidden (local network)");
        }
      } catch (e) { res.writeHead(400); return res.end("bad url"); }
      const ms = Math.max(1000, Math.min(60000, parseInt(timeout) || 15000));
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), ms);
      try {
        const r = await fetch(targetUrl, {
          method: (opts && opts.method) || "GET",
          headers: (opts && opts.headers) || {},
          body: opts && opts.body ? opts.body : undefined,
          signal: ac.signal
        });
        clearTimeout(timer);
        res.writeHead(r.status, { "Content-Type": r.headers.get("content-type") || "text/plain" });
        return res.end(await r.text());
      } catch (e) {
        clearTimeout(timer);
        if (e.name === "AbortError") { res.writeHead(504); return res.end("timeout"); }
        res.writeHead(502); return res.end("proxy error: " + e.message);
      }
    }

    if (req.method === "DELETE" && url.pathname.startsWith("/api/mods/")) {
      const modId = url.pathname.slice("/api/mods/".length);
      if (modIdOk(modId)) {
        fs.rmSync(path.join(MODS, modId), { recursive: true, force: true });
        res.writeHead(200); return res.end("ok");
      }
    }

    if (req.method === "GET" && url.pathname === "/api/covers") {
      const list = fs.readdirSync(COVERS).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort();
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(list));
    }

    if (req.method === "GET" && url.pathname.startsWith("/covers/")) {
      const coverName = url.pathname.slice("/covers/".length);
      const extMatch = coverName.match(/^[\w.-]+\.(jpe?g|png|webp)$/i);
      if (extMatch) {
        const file = path.join(COVERS, coverName);
        if (!fs.existsSync(file)) { res.writeHead(404); return res.end("not found"); }
        res.writeHead(200, { "Content-Type": MIME[extMatch[1].toLowerCase()], "Cache-Control": "max-age=3600" });
        return res.end(fs.readFileSync(file));
      }
    }

    if (url.pathname === "/api/settings") {
      if (req.method === "GET") { res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify(readJson(SETTINGS, {}))); }
      if (req.method === "POST") { const b = await readBody(req); JSON.parse(b); writeAtomic(SETTINGS, b); res.writeHead(200); return res.end("ok"); }
    }

    if (req.method === "GET" && url.pathname === "/api/store/list") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ scenarios: summarize("scenarios"), sessions: summarize("sessions") }));
    }

    if (url.pathname.startsWith("/api/store/")) {
      const parts = url.pathname.slice("/api/store/".length).split("/");
      if (parts.length === 2 && (parts[0] === "scenarios" || parts[0] === "sessions")) {
        const kind = parts[0], id = parts[1];
        if (!idOk(id)) { res.writeHead(400); return res.end("bad id"); }
        const file = path.join(KINDS[kind], id + ".json");
        if (req.method === "GET") {
          if (!fs.existsSync(file)) { res.writeHead(404); return res.end("not found"); }
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(fs.readFileSync(file));
        }
        if (req.method === "POST") { const b = await readBody(req); JSON.parse(b); writeAtomic(file, b); res.writeHead(200); return res.end("ok"); }
        if (req.method === "DELETE") { if (fs.existsSync(file)) fs.unlinkSync(file); res.writeHead(200); return res.end("ok"); }
      }
    }

    if (req.method === "GET" && url.pathname === "/api/local/models") {
      const list = fs.readdirSync(MODELS).filter((f) => f.toLowerCase().endsWith(".gguf"));
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(list));
    }

    if (req.method === "POST" && url.pathname === "/api/models") {
      const { base, key } = JSON.parse(await readBody(req));
      const r = await fetch(clean(base) + "/models", { headers: headers(key) });
      res.writeHead(r.status, { "Content-Type": "application/json" });
      return res.end(await r.text());
    }

    if (req.method === "POST" && url.pathname === "/api/generate") {
      const p = JSON.parse(await readBody(req));
      if (!Array.isArray(p.messages) || !p.messages.length || !p.messages[p.messages.length - 1].content) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("messages пустой: нужен хотя бы один message с content");
      }
      const ac = new AbortController();
      req.on("close", () => { if (!res.writableEnded) ac.abort(); });
      res.on("close", () => { if (!res.writableEnded) ac.abort(); });

      if (p.mode === "local") {
        try { return await generateLocal(p, res, ac.signal); }
        catch (e) {
          if (!res.headersSent) { res.writeHead(500, { "Content-Type": "text/plain" }); return res.end(String(e && e.message ? e.message : e)); }
          res.write("data: " + JSON.stringify({ choices: [{ delta: { content: "\n[Ошибка] " + e.message } }] }) + "\n\n");
          return res.end();
        }
      }

      const r = await fetch(clean(p.base) + "/chat/completions", {
        method: "POST", headers: headers(p.key), signal: ac.signal,
        body: JSON.stringify({ model: p.model || undefined, messages: p.messages, max_tokens: p.max_tokens, temperature: p.temperature, top_p: p.top_p, stream: true }),
      });

      if (!r.ok) { res.writeHead(r.status, { "Content-Type": "text/plain" }); return res.end(await r.text()); }

      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      for await (const chunk of r.body) res.write(chunk);
      return res.end();
    }

    res.writeHead(404); res.end("not found");
  } catch (e) {
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
    res.end(String(e && e.message ? e.message : e));
  }
}).listen(PORT, HOST, () => {
  console.log("");
  console.log("На этом компьютере:  http://localhost:" + PORT);
  const nets = os.networkInterfaces();
  for (const name in nets) for (const n of nets[name]) if (n.family === "IPv4" && !n.internal) console.log("С телефона (Wi-Fi):  http://" + n.address + ":" + PORT);
  console.log("");
  console.log("Окно не закрывай, пока играешь.");
});