/**
 * FILE: js/generate.js
 * РОЛЬ: Логика запросов к ИИ (генерация текста, сборка контекста).
 */
import { $, tok, DEF_SYS, esc } from './utils.js';
import { state } from './store.js';

// Ссылки на состояние
const S = state.S;

export function handleInfo(i) {
  if(i.contextSize && i.requested && i.contextSize < i.requested) {
    if(S.cfg.ctxEff !== i.contextSize) {
      S.cfg.ctxEff = i.contextSize;
      import('./app.js').then(m => m.toast("Не хватило видеопамяти: контекст уменьшен до " + i.contextSize + " токенов")).catch(()=>{});      // Примечание: toast импортируем динамически, чтобы избежать циклической зависимости
      setTimeout(() => import('./app.js').then(m => m.save()), 0);
    }
  } else if(S.cfg.ctxEff) {
    S.cfg.ctxEff = 0;
    setTimeout(() => import('./app.js').then(m => m.save()), 0);
  }
}

export const effCtx = () => Math.min(S.cfg.ctx, S.cfg.ctxEff || Infinity);

export function buildMessages(hint, skipLast) {
  const E = skipLast ? S.entries.slice(0,-1) : S.entries;
  const recent = E.slice(-12).map(e=>e.text).join("\n").toLowerCase();
  const cards = [];
  for(const c of S.cards) {
    if(!c.entry || !c.entry.trim()) continue;
    const hit = (c.keys||"").split(",").some(k=>{k=k.trim().toLowerCase();return k&&recent.includes(k)});
    if(c.pinned || hit) cards.push((c.title?c.title.trim()+": ":"")+c.entry.trim());
  }
  let sys = (S.sys||"").trim();
  if((S.persona||"").trim()) sys += "\n\nPlot Essentials:\n" + S.persona.trim();
  if(cards.length) sys += "\n\nWorld info:\n" + cards.join("\n");
  const outTok = Number.isFinite(S.cfg.out) && S.cfg.out > 0 ? S.cfg.out : 400;
  sys += "\n\nLength: your reply is limited to about " + Math.round(outTok*0.6) + " words. Plan it so it fits, and always finish on a complete sentence. Never stop mid-sentence.";
  const note = (S.note||"").trim() ? "[Author's note: " + S.note.trim() + "]" : "";
  let budget = effCtx() - tok(sys) - tok(note) - tok(hint||"") - outTok - 200;
  const parts = [];
  let firstIncluded = E.length;
  for(let i=E.length-1; i>=0; i--) {
    const t = tok(E[i].text) + 2;
    if(budget - t < 0) break;
    budget -= t; parts.unshift(E[i].text); firstIncluded = i;
  }
  if(note) {
    const d = Math.min(Math.max(parseInt(S.noteDepth)||0, 0), parts.length);
    parts.splice(parts.length - d, 0, note);
  }
  const usedEntries = E.slice(firstIncluded).map((e, idx) => ({
    i: firstIncluded + idx,
    t: e.t,
    type: e.type || (e.t === "user" ? "do" : "story"),
    text: e.text
  }));
  const messages = [{role:"system", content:sys},
          {role:"user", content:"Story so far:\n\n" + parts.join("\n\n") + "\n\nContinue the story." + (hint ? " The next part must follow this direction: " + hint : "")}];
  return { messages, usedEntries };
}

let genAbort = null;
export async function generate(opt) {
  opt = opt || {};
  state.busy = true;
  const ac = new AbortController();
  genAbort = ac;
  const target = opt.target;
  const type = target ? (target.type || "story") : (opt.type || "story");
  const { messages, usedEntries } = buildMessages(opt.hint, !!target);
  const appModule = await import('./app.js');
  const lastUser = [...S.entries].reverse().find(e => e.t === "user");
  const lastUserType = lastUser ? (lastUser.type || "do") : "do";
  const history = S.entries.map((e, i) => ({
    i, t: e.t, type: e.type || (e.t === "user" ? "do" : "story"), text: e.text
  }));
  messages[messages.length-1].content = await appModule.runHook("context",
    messages[messages.length-1].content,
    { type: lastUserType, role: "user", history, entries: usedEntries }
  );
  appModule.emit("turnStart", {});
  let ai;
  if(target) ai = target;
  else { ai = {t:"ai", type, text:""}; S.entries.push(ai); }
  if (!ai.type) ai.type = type;
  appModule.render(true);
  
  try {
    const r = await fetch("/api/generate", { method:"POST", signal:ac.signal, body: JSON.stringify({
      mode: S.cfg.mode, localModel: S.cfg.localModel, gpuLayers: S.cfg.gpuLayers, ctx: S.cfg.ctx,
      base: S.cfg.base, key: S.cfg.key, model: S.cfg.model, messages,
      max_tokens: S.cfg.out, temperature: S.cfg.temp }) });
    if(!r.ok) { ai.text = "[Ошибка " + r.status + "] " + await r.text(); return; }
    const rd = r.body.getReader(), dec = new TextDecoder();
    let buf = "";
    while(true) {
      const {done, value} = await rd.read();
      if(done) break;
      buf += dec.decode(value, {stream:true});
      const lines = buf.split("\n"); buf = lines.pop();
      for(const ln of lines) {
        if(!ln.startsWith("data:")) continue;
        const d = ln.slice(5).trim();
        if(!d || d === "[DONE]") continue;
        try {
          const j = JSON.parse(d);
          if(j.info) { handleInfo(j.info); continue; }
          const c = j.choices && j.choices[0];
          const piece = c && ((c.delta && c.delta.content) || c.text || "");
          if(piece) { ai.text += piece; appModule.updateLast(); }
        } catch(e) {}
      }
    }
  } catch(e) {
    if(e.name !== "AbortError") ai.text += "\n[Ошибка] " + e.message;
  } finally {
    state.busy = false; genAbort = null;
    ai.text = await appModule.runHook("output",
      appModule.trimTail(ai.text.replace(/^\s+/,"")),
      { type: ai.type || "story", role: "ai" }
    );
    if(target) {
      if(!ai.text) {
        ai.variants.pop();
        ai.vi = Math.max(0, ai.variants.length - 1);
        ai.text = ai.variants[ai.vi] || "";
        if(!ai.text) S.entries.pop();
      } else ai.variants[ai.vi] = ai.text;
    } else if(!ai.text) S.entries.pop();
    appModule.render(); appModule.save();
    appModule.emit("turnEnd", {entry:ai});
  }
}

export function abortGenerate() {
  if(genAbort) genAbort.abort();
}