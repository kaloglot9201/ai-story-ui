/**
 * FILE: js/sandbox.js
 * РОЛЬ: Изолированная среда (iframe) для выполнения модов. Один мод = один iframe.
 */
import { $, esc, sleep } from './utils.js';
import { iconHtml } from './icons.js';
import { state } from './store.js';
import { api } from './api.js';
import { ACTIVE, MENU_TABS, CMDS } from './events.js';
import { sbxAddHook, sbxRemoveHook, sbxAddEvent, sbxRemoveEvent, handleHookResult, cleanupModHooks } from './hooks.js';
import { PERMS, GEN_USE, ensurePerms, genCanRun, genCommit, getNetRuntime, netTryAcquire, netRelease } from './perms.js';
import { toast, render, save, streamChat, modError, requestGenPerm, requestNetPerm, showTab, renderModSettings, requestSysPerm, renderSysModSettings } from './app.js';
function createSandboxFrame(modId){
  const fr = document.createElement("iframe");
  fr.className = "sandbox-frame";
  fr.dataset.modId = modId;
  fr.setAttribute("sandbox", "allow-scripts");
  $("sandboxHost").appendChild(fr);

  const ready = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      window.removeEventListener("message", onReady);
      reject(new Error("sandbox ready timeout (5s)"));
    }, 5000);
    const onReady = (e) => {
      if(e.data && e.data.__sbx && e.data.type === "ready" && e.source === fr.contentWindow){
        window.removeEventListener("message", onReady);
        clearTimeout(timeout);
        resolve();
      }
    };
    window.addEventListener("message", onReady);
  });

  fr.srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none';">
<style>html,body{margin:0;background:transparent;color:#e9e7e2;font-family:system-ui,sans-serif}</style>
</head><body><script>
(function(){
  const pending = new Map(); let seq = 0;
  const hookHandlers = new Map();
  const eventHandlers = new Map();
  const commandHandlers = new Map();
  const paneEventHandlers = new Map();
  function call(method, args){
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      parent.postMessage({ __sbx:true, type:"call", id, method, args }, "*");
    });
  }
  window.addEventListener("message", e => {
    if(!e.data || !e.data.__sbx) return;
    if(e.data.type === "result"){
      const p = pending.get(e.data.id); if(!p) return;
      pending.delete(e.data.id);
      if(e.data.error) p.reject(new Error(e.data.error));
      else p.resolve(e.data.result);
    } else if(e.data.type === "event"){
      window.dispatchEvent(new CustomEvent("sbx:"+e.data.event, { detail:e.data }));
    } else if(e.data.type === "load"){
      const s = document.createElement("script");
      s.src = e.data.url;
      s.onload = () => { try { URL.revokeObjectURL(e.data.url); } catch(_){} };
      document.body.appendChild(s);
    } else if(e.data.type === "hook"){
      const h = hookHandlers.get(e.data.handlerId);
      const callId = e.data.callId;
      if(!h){
        parent.postMessage({ __sbx:true, type:"hookResult", callId, text: e.data.text }, "*");
        return;
      }
      Promise.resolve().then(() => h.fn(e.data.text, e.data.ctx)).then(r => {
        parent.postMessage({ __sbx:true, type:"hookResult", callId, text: typeof r === "string" ? r : e.data.text }, "*");
      }).catch(err => {
        parent.postMessage({ __sbx:true, type:"hookResult", callId, text: e.data.text, error: String(err && err.message || err) }, "*");
      });
    } else if(e.data.type === "command"){
      const h = commandHandlers.get(e.data.handlerId);
      if(h){
        Promise.resolve().then(() => h.fn(e.data.args || "")).catch(err => {
          try { call("_error", ["command error", String(err && err.message || err)]); } catch(_){}
        });
      }
     } else if(e.data.type === "paneEvent"){
      for(const [id, fn] of paneEventHandlers){
        try { fn(e.data.tabId, e.data.name, e.data.data); } catch(err){
          try { call("_error", ["paneEvent error", String(err && err.message || err)]); } catch(_){}
        }
      }
    } else if(e.data.type === "appEvent"){
      for(const [id, h] of eventHandlers){
        if(h.ev === e.data.ev){
          try { h.fn(e.data.data); } catch(err){
            try { call("_error", ["event error", String(err && err.message || err)]); } catch(_){}
          }
        }
      }
    }
  });
  window.onerror = (m, s, l, c, e) => { try { call("_error", [String(m), s, l, c, e && e.stack]); } catch(_){} };
  window.onunhandledrejection = (e) => { try { call("_error", ["unhandledrejection", String(e.reason)]); } catch(_){} };

  const Lib = {
    rand: (min, max) => Math.floor(Math.random() * (max - min + 1)) + min,
    randf: () => Math.random(),
    pick: (arr) => arr[Math.floor(Math.random() * arr.length)],
    sample: (arr, n) => {
      const copy = [...arr]; const res = [];
      n = Math.min(n, copy.length);
      for(let i = 0; i < n; i++){
        const idx = Math.floor(Math.random() * copy.length);
        res.push(copy.splice(idx, 1)[0]);
      }
      return res;
    },
    shuffle: (arr) => {
      const copy = [...arr];
      for(let i = copy.length - 1; i > 0; i--){
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    },
    roll: (expr) => {
      const m = String(expr || "").trim().match(/^(\\d*)d(\\d+)(?:\\s*([+-])\\s*(\\d+))?$/i);
      if(!m) throw new Error("bad dice: " + expr);
      const n = parseInt(m[1]) || 1, sides = parseInt(m[2]);
      const mod = m[3] ? parseInt(m[4]) * (m[3] === "-" ? -1 : 1) : 0;
      let total = 0;
      for(let i = 0; i < n; i++) total += Math.floor(Math.random() * sides) + 1;
      return total + mod;
    },
    clamp: (x, a, b) => Math.max(a, Math.min(b, x)),
    uid: () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    esc: (s) => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])),
    hue: (s) => { let h = 0; for(const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; },
    fmtDate: (t) => t ? new Date(t).toLocaleString("ru-RU", {day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}) : "",
    tok: (s) => Math.ceil(String(s).length / 3.2),
    sleep: (ms) => new Promise(r => setTimeout(r, ms)),
    clone: (o) => JSON.parse(JSON.stringify(o)),
    ctx: () => call("lib.ctx", [])
  };

  const App = {
    version: 1,
    ui: {
      toast: (m) => call("ui.toast", [m]),
      addTopButton: (o) => call("ui.addTopButton", [o]),
      addBottomButton: (o) => call("ui.addBottomButton", [o]),
      addMenuTab: (o) => call("ui.addMenuTab", [o]),
      renderPane: (tabId, html) => call("ui.renderPane", [tabId, html]),
      onPaneEvent: (fn) => {
        const handlerId = ++seq;
        paneEventHandlers.set(handlerId, fn);
        return () => { paneEventHandlers.delete(handlerId); };
      },
      addHud: (o) => {
        const id = String((o && o.id) || ("hud-" + seq));
        call("ui.addHud", [id]);
        return { set(text) { call("ui.hudSet", [id, String(text || "")]); } };
      }
    },
    style: { add: (css) => call("style.add", [css]) },
    story: {
      get: () => call("story.get", []),
      turns: () => call("story.turns", [])
    },
    session: {
      info: () => call("session.info", []),
      get: (k) => call("session.get", [k]),
      set: (k, v) => call("session.set", [k, v])
    },
    cards: {
      list: () => call("cards.list", []),
      add: (c) => call("cards.add", [c]),
      update: (i, patch) => call("cards.update", [i, patch]),
      remove: (i) => call("cards.remove", [i])
    },
    settings: {
      define: (def) => call("settings.define", [def]),
      get: (k) => call("settings.get", [k]),
      set: (k, v) => call("settings.set", [k, v]),
      requestSystem: (profile, title, fields) => call("settings.requestSystem", [profile, title, fields]),
      listSystem: () => call("settings.listSystem", []),
      removeSystem: (profile) => call("settings.removeSystem", [profile])
    },
    storage: {
      get: (k, d, s) => call("storage.get", [k, d, s]),
      set: (k, v, s) => call("storage.set", [k, v, s])
    },
    files: {
      read: (p) => call("files.read", [p]),
      write: (p, data) => call("files.write", [p, data]),
      remove: (p) => call("files.remove", [p]),
      list: () => call("files.list", []),
      load: async (p) => {
        const src = await call("files.read", [p]);
        const url = URL.createObjectURL(new Blob([src], {type:"text/javascript"}));
        try {
          await new Promise((res, rej) => {
            const s = document.createElement("script");
            s.src = url;
            s.onload = res;
            s.onerror = () => rej(new Error("script error: " + p));
            document.body.appendChild(s);
          });
        } finally { try { URL.revokeObjectURL(url); } catch(_){} }
      },
      import: async (p) => {
        const src = await call("files.read", [p]);
        const url = URL.createObjectURL(new Blob([src], {type:"text/javascript"}));
        try { return await import(url); }
        finally { try { URL.revokeObjectURL(url); } catch(_){} }
      }
    },
    net: { fetch: (url, opts) => call("net.fetch", [url, opts]) },
    generate: (o) => call("generate", [o]),
    hook: (name, fn, opts) => {
      const optsObj = opts || {};
      const handlerId = ++seq;
      hookHandlers.set(handlerId, { fn, opts: optsObj });
      call("hooks.add", [name, handlerId, optsObj]);
      return () => {
        hookHandlers.delete(handlerId);
        call("hooks.remove", [name, handlerId]);
      };
    },
    on: (ev, fn) => {
      const handlerId = ++seq;
      eventHandlers.set(handlerId, { ev, fn });
      call("events.add", [ev, handlerId]);
      return () => {
        eventHandlers.delete(handlerId);
        call("events.remove", [ev, handlerId]);
      };
    },
    commands: {
      add: (name, fn) => {
        const cn = String(name).toLowerCase();
        const finalName = cn.startsWith("/") ? cn : "/" + cn;
        const handlerId = ++seq;
        commandHandlers.set(handlerId, { fn, name: finalName });
        call("commands.add", [finalName, handlerId]);
        return () => {
          commandHandlers.delete(handlerId);
          call("commands.remove", [finalName, handlerId]);
        };
      }
    },
    lib: Lib
  };
  parent.postMessage({ __sbx:true, type:"ready" }, "*");
  window.__App = App;
})();
<\/script></body></html>`;

  return ready.then(() => fr).catch(e => {
    try { fr.remove(); } catch(_){}
    throw e;
  });
}

export async function loadSandboxMod(man){
  if(ACTIVE[man.id]) return;
  let fr;
  try {
    fr = await createSandboxFrame(man.id);
  } catch(e) {
    modError(man.id, e);
    return;
  }
  ACTIVE[man.id] = { mod: man, frame: fr, _fields: null, _onSet: [], _cleanup: [] };

  const code = man.js || "index.js";
  try {
    const src = await api("/mods/"+man.id+"/"+code).then(r => r.text());
    const blob = new Blob([src], { type: "text/javascript" });
    const url = URL.createObjectURL(blob);
    fr.contentWindow.postMessage({ __sbx:true, type:"load", url, modId:man.id, modName:man.name }, "*");
  } catch(e) {
    unloadMod(man.id);
    modError(man.id, e);
  }
}

export function unloadMod(id){
  const A = ACTIVE[id]; if(!A) return; delete ACTIVE[id];
  A._cleanup.slice().reverse().forEach(f => { try { f(); } catch(e){} });
  if(A.frame && A.frame.parentNode){
    A.frame.remove();
  }
  cleanupModHooks(id);
}

function findModIdBySource(source){
  for(const id in ACTIVE){
    const A = ACTIVE[id];
    if(A.frame && A.frame.contentWindow === source) return id;
  }
  return null;
}

const PANE_IFRAMES = {};    // tabId → iframe

const SANDBOX_HANDLERS = {
  function modPathOk(p) {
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
}

  "_error": ([m, s, l, c, st], modId) => {
    modError(modId, { message: String(m), stack: st || (s ? "at " + s + ":" + l + ":" + c : undefined) });
    return true;
  },
  "ui.toast": ([m], modId) => {
    const A = ACTIVE[modId];
    const name = (A && A.mod && A.mod.name) || modId;
    toast("Мод «" + name + "»: " + String(m || ""));
    return true;
  },
  "ui.addTopButton": ([o], modId) => {
    const id = "sbx:" + modId + ":" + (o.id || Math.random().toString(36).slice(2));
    const b = document.createElement("button");
    b.className = "modbtn";
    b.dataset.sbx = id;
    b.dataset.modId = modId;
    b.innerHTML = iconHtml(o.icon);
    b.title = o.title || "";
    b.onclick = () => {
      const A = ACTIVE[modId];
      if(A && A.frame && A.frame.contentWindow){
        A.frame.contentWindow.postMessage({ __sbx:true, type:"event", id, event:"click" }, "*");
      }
    };
    document.querySelector(".fab").insertBefore(b, $("bSet"));
    const A = ACTIVE[modId];
    if(A) A._cleanup.push(() => b.remove());
    return id;
  },
  "ui.addBottomButton": ([o], modId) => {
    const id = "sbx:" + modId + ":" + (o.id || Math.random().toString(36).slice(2));
    const b = document.createElement("button");
    b.className = "pill modpill";
    b.dataset.sbx = id;
    b.dataset.modId = modId;
    b.innerHTML = (o.icon ? iconHtml(o.icon) : "") + "<span>" + esc(o.label||"") + "</span>";    b.onclick = () => {
      const A = ACTIVE[modId];
      if(A && A.frame && A.frame.contentWindow){
        A.frame.contentWindow.postMessage({ __sbx:true, type:"event", id, event:"click" }, "*");
      }
    };
    $("pills").appendChild(b);
    const A = ACTIVE[modId];
    if(A) A._cleanup.push(() => b.remove());
    return id;
  },
  "ui.addMenuTab": ([o], modId) => {
    const tid = "sbx-" + modId + "-" + (o.id || Math.random().toString(36).slice(2));
    const btn = document.createElement("button");
    btn.className = "modtab";
    btn.dataset.t = tid;
    btn.dataset.scope = o.scope || "session";
    btn.textContent = o.title || o.id;
    btn.onclick = () => showTab(tid);
    $("tabs").insertBefore(btn, $("tabPlus"));
    const pane = document.createElement("div");
    pane.className = "pane";
    pane.id = "p-" + tid;
    const container = document.createElement("div");
    container.className = "sbx-pane-container";
    container.style.cssText = "width:100%;min-height:200px";
    container.innerHTML = '<div class="hint">Мод ещё не отрисовал вкладку. Вызови App.ui.renderPane(tabId, html).</div>';
    pane.appendChild(container);
    $("menu").querySelector(".done").before(pane);
    MENU_TABS[tid] = { mod: modId, keepContent: true, render: () => {} };
    const A = ACTIVE[modId];
    if(A) A._cleanup.push(() => { btn.remove(); pane.remove(); delete MENU_TABS[tid]; delete PANE_IFRAMES[tid]; });
    return tid;
  },
  "style.add": ([css], modId) => {
    const A0 = ACTIVE[modId];
    const perms = (A0 && A0.mod && A0.mod.permissions) || [];
    if (!perms.includes("style")) throw new Error("style.add: добавь \"style\" в permissions манифеста");
    const s = document.createElement("style");
    s.dataset.sbx = "1";
    s.dataset.modId = modId;
    s.textContent = String(css || "");
    document.head.appendChild(s);
    const A = ACTIVE[modId];
    if(A) A._cleanup.push(() => s.remove());
    return true;
  },
  "story.get": (args, modId) => JSON.parse(JSON.stringify(state.S.entries)),
  "story.turns": (args, modId) => state.CUR ? state.S.entries.filter(e => e.t === "user").length : 0,
  "session.get": ([k], modId) => {
    const A = ACTIVE[modId];
    const perms = (A && A.mod && A.mod.permissions) || [];
    if(k === "sys" && !perms.includes("sys")) throw new Error("session.get: нужно разрешение \"sys\" в манифесте");
    if(k === "persona" && !perms.includes("persona")) throw new Error("session.get: нужно разрешение \"persona\" в манифесте");
    if((k === "note" || k === "noteDepth") && !perms.includes("note")) throw new Error("session.get: нужно разрешение \"note\" в манифесте");
    if(!["sys","persona","note","noteDepth"].includes(k)) throw new Error("session.get: неизвестный ключ " + k);
    if(!state.CUR) throw new Error("Нет сессии");
    return state.S[k];
  },
  "session.set": ([k, v], modId) => {
    const A = ACTIVE[modId];
    const perms = (A && A.mod && A.mod.permissions) || [];
    if(k === "sys" && !perms.includes("sys")) throw new Error("session.set: нужно разрешение \"sys\" в манифесте");
    if(k === "persona" && !perms.includes("persona")) throw new Error("session.set: нужно разрешение \"persona\" в манифесте");
    if((k === "note" || k === "noteDepth") && !perms.includes("note")) throw new Error("session.set: нужно разрешение \"note\" в манифесте");
    if(!["sys","persona","note","noteDepth"].includes(k)) throw new Error("session.set: неизвестный ключ " + k);
    if(!state.CUR) throw new Error("Нет сессии");
    if(k === "noteDepth"){
      const n = parseInt(v);
      if(isNaN(n)) throw new Error("session.set: noteDepth должно быть числом");
      state.S.noteDepth = n;
    } else {
      state.S[k] = String(v == null ? "" : v);
    }
    save();
    return true;
  },
    "storage.get": ([k, def, scope], modId) => {
    k = String(k);
    if (k.startsWith("__") || k === "constructor" || k === "prototype") return def;    if(scope === "global"){
      state.S.modGlobalData = state.S.modGlobalData || {};
      const bag = state.S.modGlobalData[modId] || {};
      return k in bag ? bag[k] : def;
    }
    state.S.modData = state.S.modData || {};
    const bag = state.S.modData[modId] || {};
    return k in bag ? bag[k] : def;
  },
  "storage.set": ([k, v, scope], modId) => {
    k = String(k);
    if (k.startsWith("__") || k === "constructor" || k === "prototype") throw new Error("storage.set: служебный ключ");    if(scope === "global"){
      state.S.modGlobalData = state.S.modGlobalData || {};
      (state.S.modGlobalData[modId] = state.S.modGlobalData[modId] || {})[k] = v;
    } else {
      state.S.modData = state.S.modData || {};
      (state.S.modData[modId] = state.S.modData[modId] || {})[k] = v;
    }
    save();
    return true;
  },
  "files.read": ([p], modId) => {
    const pathStr = String(p || "");
    if(!modPathOk(pathStr)) throw new Error("bad path");
    return fetch("/api/mods/"+modId+"/files/"+pathStr.split("/").map(encodeURIComponent).join("/"))
      .then(r => r.ok ? r.text() : Promise.reject(new Error("HTTP "+r.status)));
  },
  "files.write": ([p, data], modId) => {
    const pathStr = String(p || "");
    if(!modPathOk(pathStr)) throw new Error("bad path");
    return fetch("/api/mods/"+modId+"/files/"+pathStr.split("/").map(encodeURIComponent).join("/"), { method:"POST", body: String(data||"") })
      .then(r => r.ok ? true : Promise.reject(new Error("HTTP "+r.status)));
  },
  "files.remove": ([p], modId) => {
    const pathStr = String(p || "");
    if(!modPathOk(pathStr)) throw new Error("bad path");
    return fetch("/api/mods/"+modId+"/files/"+pathStr.split("/").map(encodeURIComponent).join("/"), { method:"DELETE" })
      .then(r => r.ok ? true : Promise.reject(new Error("HTTP "+r.status)));
  },
  "files.list": ([], modId) => {
    return fetch("/api/mods/"+modId+"/files")
      .then(r => r.ok ? r.json() : Promise.reject(new Error("HTTP "+r.status)));
  },
  "net.fetch": async ([url, opts], modId) => {
    let hostname;
    try { hostname = new URL(url).hostname; } catch (e) { throw new Error("bad url"); }

    const p = ensurePerms(modId);
    const A = ACTIVE[modId];
    const manifestNet = (A && A.mod && Array.isArray(A.mod.net)) ? A.mod.net : [];

    if (p.net.includes("*") || p.net.includes(hostname)) {
      // уже разрешено
    } else {
      if (Date.now() < (p.netBlockedUntil || 0)) throw new Error("net blocked");
      const allowed = await requestNetPerm(modId, hostname, manifestNet);
      if (!allowed) throw new Error("denied");
    }

    if (!ACTIVE[modId]) throw new Error("mod unloaded");

    const lim = ensurePerms(modId).netLimits || { concurrency:2, interval:60000, maxInInterval:30, timeout:15000 };
    const acq = (await import('./perms.js')).netTryAcquire(modId);
    if (!acq.ok) {
      if (acq.reason === "concurrency") throw new Error("net: слишком много параллельных запросов");
      throw new Error("net: лимит запросов исчерпан, подожди " + Math.ceil((acq.resetAt - Date.now())/1000) + " сек");
    }
    try {
      return fetch("/api/proxy", { method: "POST", body: JSON.stringify({ url, opts, timeout: lim.timeout }) })
        .then(r => r.ok ? r.text() : Promise.reject(new Error("HTTP " + r.status)));
    } finally {
      (await import('./perms.js')).netRelease(modId);
    }
  },
  "cards.list": (args, modId) => JSON.parse(JSON.stringify(state.S.cards)),
  "cards.add": ([c], modId) => {
    const A = ACTIVE[modId];
    const perms = (A && A.mod && A.mod.permissions) || [];
    if (!perms.includes("cards")) throw new Error("cards.add: добавь \"cards\" в permissions манифеста");
    if(!state.CUR) throw new Error("Нет сессии");
    if((state.S.cards || []).length >= 500) throw new Error("Лимит карточек: 500");
    state.S.cards.push(Object.assign({ title:"", type:"Other", keys:"", entry:"", hint:"", pinned:false }, c));
    save();
    return state.S.cards.length - 1;
  },
  "cards.update": ([i, patch], modId) => {
    const A = ACTIVE[modId];
    const perms = (A && A.mod && A.mod.permissions) || [];
    if (!perms.includes("cards")) throw new Error("cards.update: добавь \"cards\" в permissions манифеста");
    if(!state.CUR || !state.S.cards[i]) throw new Error("Нет карточки");
    Object.assign(state.S.cards[i], patch);
    save();
    return true;
  },
  "cards.remove": ([i], modId) => {
    const A = ACTIVE[modId];
    const perms = (A && A.mod && A.mod.permissions) || [];
    if (!perms.includes("cards")) throw new Error("cards.remove: добавь \"cards\" в permissions манифеста");
    if(!state.CUR) throw new Error("Нет сессии");
    if(!state.S.cards[i]) throw new Error("Нет карточки");
    state.S.cards.splice(i, 1);
    save();
    return true;
  },
  "settings.define": ([def], modId) => {
    const A = ACTIVE[modId];
    if(!A) return false;
    const fields = Array.isArray(def) ? def : (def.fields || []);
    for (const f of fields) {
      const k = String((f && f.key) || "");
      if (k.startsWith("__") || k === "constructor" || k === "prototype") {
        throw new Error("settings.define: служебный ключ в поле");
      }
    }
    A._fields = fields;
    A._setTitle = (def && def.title) || modId;
    if($("p-modset").classList.contains("on")) renderModSettings();
    return true;
  },
  "settings.get": ([k], modId) => {
    k = String(k);
    if (k.startsWith("__") || k === "constructor" || k === "prototype") {
      throw new Error("settings.get: служебный ключ");
    }
    const A = ACTIVE[modId];
    const f = (A && A._fields || []).find(x => x.key === k);
    const sess = !!(f && f.scope === "session");
    const bag = sess ? ((state.S.modData||{})[modId]||{}) : ((state.S.modSettings||{})[modId]||{});
    const key = sess ? "__s_"+k : k;
    return key in bag ? bag[key] : (f ? f.default : undefined);
  },
  "settings.set": ([k, v], modId) => {
    k = String(k);
    if (k.startsWith("__") || k === "constructor" || k === "prototype") {
      throw new Error("settings.set: служебный ключ");
    }
    const A = ACTIVE[modId];
    const f = (A && A._fields || []).find(x => x.key === k);
    const sess = !!(f && f.scope === "session");
    if(sess) {
      if(!state.CUR || state.CUR.kind !== "sessions") return false;
      state.S.modData = state.S.modData || {};
      (state.S.modData[modId] = state.S.modData[modId] || {})["__s_"+k] = v;
    } else {
      state.S.modSettings = state.S.modSettings || {};
      (state.S.modSettings[modId] = state.S.modSettings[modId] || {})[k] = v;
    }
    save();
    return true;
  },

  "settings.requestSystem": async ([profile, title, fields], modId) => {
    if (typeof profile !== "string" || !/^[a-z0-9_-]{1,32}$/i.test(profile)) throw new Error("bad profile name");
    if (!Array.isArray(fields) || !fields.length || fields.length > 20) throw new Error("bad fields");

    const lockKey = modId + ":" + profile;
    state._sysProfileLock = state._sysProfileLock || {};
    if (state._sysProfileLock[lockKey]) throw new Error("profile request in progress");
    state._sysProfileLock[lockKey] = true;

    try {
      const SENSITIVE = /^(api[-_]?key|key|token|secret)$/i;
      const NO_DEFAULT = /^(base([-_]?url)?|url|endpoint|host|hostname|api[-_]?key|key|token|secret)$/i;
      const cleanFields = fields.map(f => {
        const key = String(f.key || "").slice(0, 32);
        if (!/^[A-Za-z0-9_-]{1,32}$/.test(key) || key.startsWith("__") || key === "constructor" || key === "prototype") throw new Error("bad field key: " + key);
        let type = ["text","password","select","toggle"][f.type] || "text";
        if (SENSITIVE.test(key)) type = "password";
        return {
        key,
        type,
        label: String(f.label||f.key||"").slice(0,80),
        default: NO_DEFAULT.test(key) ? undefined : f.default,
        hint: f.hint ? String(f.hint).slice(0,200) : undefined,
        options: Array.isArray(f.options) ? f.options.slice(0,20) : undefined
        };
      });
      state.S.modSettings = state.S.modSettings || {};
      const bag = state.S.modSettings[modId] || {};
      if (bag["__sys_" + profile]) throw new Error("profile exists");
      const perm = ensurePerms(modId);
      if (Date.now() < (perm.sysBlockedUntil || 0)) throw new Error("sys blocked");
      const allowed = await requestSysPerm(modId, profile, String(title||profile).slice(0,80), cleanFields);      if (!allowed) throw new Error("denied");
      if ($("p-sysmods")?.classList.contains("on")) renderSysModSettings();
      return true;
    } finally {
      delete state._sysProfileLock[lockKey];
    }
  },

  "settings.listSystem": ([], modId) => {
    const bag = (state.S.modSettings || {})[modId] || {};
    const list = [];
    for (const k of Object.keys(bag)) {
      if (k.startsWith("__sys_")) {
        const p = bag[k];
        list.push({
          profile: k.slice(6),
          title: p.title,
          fields: p.fields.map(f => ({
            key: f.key, type: f.type, label: f.label,
            default: /^(base([-_]?url)?|url|endpoint|host|hostname|api[-_]?key|key|token|secret)$/i.test(f.key) ? undefined : f.default,            hint: f.hint, options: f.options,
            hasSecret: f.type === "password"
          }))
        });
      }
    }
    return list;
  },

  "settings.getSystem": ([profile, key], modId) => {
    throw new Error("getSystem отключён: профиль — capability, мод не читает его значения");
  },

  "settings.setSystem": ([profile, key, val], modId) => {
    throw new Error("setSystem отключён: значения профиля задаёт только пользователь в меню");
  },

  "settings.removeSystem": ([profile], modId) => {
    const bag = (state.S.modSettings || {})[modId] || {};
    if (bag["__sys_" + profile]) {
      delete bag["__sys_" + profile];
      save();
      return true;
    }
    return false;
  },

  "generate": async ([o], modId) => {
    while (state.busy) await sleep(150);
    state.busy = true; render();
    try {
      let profileOpts = null;
      if (o.profile) {
        const p = ((state.S.modSettings || {})[modId] || {})["__sys_" + o.profile];
        if (!p) throw new Error("no profile: " + o.profile);
        const f = k => p.fields.find(x => x.key === k);
        const v = k => (p.values || {})[k];
        const baseField = f("base");
        const keyField = f("apiKey") || f("key");
        const modelField = f("model");
        if (!baseField || !v("base")) throw new Error("profile: base not set");
        if (!modelField || !v("model")) throw new Error("profile: model not set");
        profileOpts = {
          base: v("base"),
          key: keyField ? (v("apiKey") || v("key") || "") : "",
          model: v("model"),
          mode: "api"
        };
      }

      const prompt = String((o && o.prompt) || "");
      const system = String((o && o.system) || "You are a helpful assistant.");
      const tokens = Math.ceil((prompt.length + system.length) / 3.2) + (o.maxTokens || 300);
      const chk = genCanRun(modId, tokens);
      if (!chk.ok) {
        if (chk.reason === "hard_limit") throw new Error("hard_limit");
        if (chk.reason === "blocked") throw new Error("blocked");
        const allowed = await requestGenPerm(modId, tokens);
        if (!allowed) throw new Error("denied");
      }
      if (!ACTIVE[modId]) throw new Error("mod unloaded");
      const messages = [{ role:"system", content:system }, { role:"user", content:prompt }];
      let out = "";
      const streamOpts = Object.assign({ temp:o.temperature, top_p:o.topP }, profileOpts || {});
      await streamChat(messages, o.maxTokens || 300, p => { out += p; }, null, streamOpts);
      genCommit(modId, tokens);
      return out;
    } finally {
      state.busy = false; render();
    }
  },

  "hooks.add": ([name, handlerId, opts], modId) => sbxAddHook(name, modId, handlerId, opts),
  "hooks.remove": ([name, handlerId], modId) => sbxRemoveHook(name, modId, handlerId),
  "events.add": ([ev, handlerId], modId) => sbxAddEvent(ev, modId, handlerId),
  "events.remove": ([ev, handlerId], modId) => sbxRemoveEvent(ev, modId, handlerId),
  "commands.add": ([name, handlerId], modId) => {
    const key = String(name).toLowerCase();
    CMDS[key] = {
      mod: modId,
      fn: (args) => {
        const A = ACTIVE[modId];
        if(!A || !A.frame) return;
        A.frame.contentWindow.postMessage({ __sbx:true, type:"command", cmdName:key, args: args || "", handlerId }, "*");
      },
      help: "",
      sandbox: true,
      _sbxHandlerId: handlerId
    };
    const A = ACTIVE[modId];
    if(A) A._cleanup.push(() => {
      if(CMDS[key] && CMDS[key]._sbxHandlerId === handlerId) delete CMDS[key];
    });
    return true;
  },
  "commands.remove": ([name, handlerId], modId) => {
    const key = String(name).toLowerCase();
    if(CMDS[key] && CMDS[key]._sbxHandlerId === handlerId) delete CMDS[key];
    return true;
  },
  "ui.addHud": ([id], modId) => {
    const d = document.createElement("div");
    d.dataset.sbx = "1";
    d.dataset.modId = modId;
    d.dataset.hudId = id;
    d.style.display = "none";
    $("hud").appendChild(d);
    const A = ACTIVE[modId];
    if(A) A._cleanup.push(() => d.remove());
    return id;
  },
  "ui.hudSet": ([id, text], modId) => {
    const els = $("hud").querySelectorAll("div");
    let d = null;
    for(const el of els){
      if(el.dataset.modId === modId && el.dataset.hudId === id){ d = el; break; }
    }
    if(!d) return false;
    d.textContent = String(text || "");
    d.style.display = text ? "" : "none";
    return true;
  },
  "lib.ctx": (args, modId) => {
    const S = state.S;
    return Math.min(S.cfg.ctx, S.cfg.ctxEff || Infinity);
  },
  "ui.renderPane": ([tabId, html], modId) => {
    const pane = $("p-" + tabId);
    if(!pane) throw new Error("ui.renderPane: вкладка не найдена: " + tabId);
    const t = MENU_TABS[tabId];
    if(!t || t.mod !== modId) throw new Error("ui.renderPane: вкладка не принадлежит моду");
    let container = pane.querySelector(".sbx-pane-container");
    if(!container){
      container = document.createElement("div");
      container.className = "sbx-pane-container";
      container.style.cssText = "width:100%;min-height:200px";
      pane.innerHTML = "";
      pane.appendChild(container);
    }
    container.innerHTML = "";
    const iframe = document.createElement("iframe");
    iframe.className = "sbx-pane-iframe";
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.style.cssText = "width:100%;border:0;background:transparent;display:block;min-height:200px;height:200px";
    const inject = '<script>(function(){' +
      'window.__paneTabId = ' + JSON.stringify(tabId) + ';' +
      'window.pane = function(name, data){ try { parent.postMessage({ __pane:true, tabId: window.__paneTabId, name: String(name||""), data: data }, "*"); } catch(_){} };' +
      'function resize(){ try { parent.postMessage({ __pane:true, tabId: window.__paneTabId, type:"resize", height: document.documentElement.scrollHeight }, "*"); } catch(_){} }' +
      'window.addEventListener("load", resize);' +
      'window.addEventListener("resize", resize);' +
      'if(window.ResizeObserver){ new ResizeObserver(resize).observe(document.body); }' +
      'setTimeout(resize, 100);' +
      '})();<\/script>';
    const fullHtml = '<!DOCTYPE html><html><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' blob:; style-src \'unsafe-inline\'; img-src data: blob:; connect-src \'none\'; form-action \'none\'; base-uri \'none\';">' +
      '<style>html,body{margin:0;background:transparent;color:#e9e7e2;font-family:system-ui,sans-serif;font-size:15px;line-height:1.4}*{box-sizing:border-box}button{font-family:inherit;cursor:pointer}</style>' +
      '</head><body>' + inject + (html || "") + '</body></html>';
    iframe.srcdoc = fullHtml;
    container.appendChild(iframe);
    PANE_IFRAMES[tabId] = iframe;
    return true;
  },
};

window.addEventListener("message", async (e) => {
  if(!e.data || !e.data.__sbx) return;
  if(e.data.type === "ready") return;
    if(e.data.type === "paneEvent"){
    const tabId = e.data.tabId;
    const iframe = PANE_IFRAMES[tabId];
    if(!iframe || e.source !== iframe.contentWindow) return;
    const t = MENU_TABS[tabId];
    if(!t || !t.mod) return;
    const A = ACTIVE[t.mod];
    if(!A || !A.frame) return;
    A.frame.contentWindow.postMessage({ __sbx:true, type:"paneEvent", tabId, name: e.data.name, data: e.data.data }, "*");
    return;
  }
  if(e.data.type === "paneResize"){
    const tabId = e.data.tabId;
    const iframe = PANE_IFRAMES[tabId];
    if(iframe && e.source === iframe.contentWindow){
      const h = parseInt(e.data.height) || 200;
      iframe.style.height = Math.max(80, h) + "px";
    }
    return;
  }
  if(e.data.type === "hookResult"){ handleHookResult(e.data); return; }
  if(e.data.type === "call"){
    const modId = findModIdBySource(e.source);
    if(!modId){
      try { e.source.postMessage({ __sbx:true, type:"result", id:e.data.id, error:"unknown sandbox" }, "*"); } catch(_){}
      return;
    }
    const h = SANDBOX_HANDLERS[e.data.method];
    if(!h){
      e.source.postMessage({ __sbx:true, type:"result", id:e.data.id, error:"unknown method" }, "*");
      return;
    }
    try {
      const result = await h(e.data.args || [], modId);
      e.source.postMessage({ __sbx:true, type:"result", id:e.data.id, result }, "*");
    } catch(err) {
      e.source.postMessage({ __sbx:true, type:"result", id:e.data.id, error:String(err && err.message || err) }, "*");
    }
  }
});