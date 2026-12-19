/**
 * FILE: js/hooks.js
 * РОЛЬ: Система хуков (input / context / output) и событий (App.on).
 * Здесь: список подписок модов из песочницы, вызов хуков, доставка событий,
 * резолв ответов из iframe, чистка при выгрузке мода.
 */
import { HOOKS, EVENTS, ACTIVE } from './events.js';
import { modError } from './app.js';

// --- песочница ---
const SBX_HOOKS = {};       // name → [{ modId, handlerId, options }]
const SBX_EVENTS = {};      // ev   → [{ modId, handlerId }]
const pendingHooks = new Map();
let hookCallSeq = 0;

// Регистрация / снятие (вызываются из sandbox-хендлеров)
export function sbxAddHook(name, modId, handlerId, options){
  if(!SBX_HOOKS[name]) SBX_HOOKS[name] = [];
  SBX_HOOKS[name] = SBX_HOOKS[name].filter(h => !(h.modId === modId && h.handlerId === handlerId));
  SBX_HOOKS[name].push({ modId, handlerId, options: options || {} });
  return true;
}
export function sbxRemoveHook(name, modId, handlerId){
  if(SBX_HOOKS[name]){
    SBX_HOOKS[name] = SBX_HOOKS[name].filter(h => !(h.modId === modId && h.handlerId === handlerId));
    if(!SBX_HOOKS[name].length) delete SBX_HOOKS[name];
  }
  return true;
}
export function sbxAddEvent(ev, modId, handlerId){
  if(!SBX_EVENTS[ev]) SBX_EVENTS[ev] = [];
  SBX_EVENTS[ev].push({ modId, handlerId });
  return true;
}
export function sbxRemoveEvent(ev, modId, handlerId){
  if(SBX_EVENTS[ev]){
    SBX_EVENTS[ev] = SBX_EVENTS[ev].filter(h => !(h.modId === modId && h.handlerId === handlerId));
    if(!SBX_EVENTS[ev].length) delete SBX_EVENTS[ev];
  }
  return true;
}

// Главный вызов хука: сначала legacy (HOOKS), потом песочница
export async function runHook(name, text, ctx){
  for(const o of HOOKS[name] || []){
    try { const r = await o.fn(text, ctx); if(typeof r === "string") text = r; }
    catch(e){ modError(o.mod, e); }
  }
  text = await runSandboxHooks(name, text, ctx);
  return text;
}

// Событие: legacy + рассылка в iframe подписанных модов
export function emit(ev, data){
  for(const o of (EVENTS[ev] || []).slice()){
    try { o.fn(data); } catch(e){ modError(o.mod, e); }
  }
  emitToSandbox(ev, data);
}

async function runSandboxHooks(name, text, ctx){
  const subs = SBX_HOOKS[name];
  if(!subs || !subs.length) return text;
  for(const s of subs.slice()){
    const opts = s.options || {};
    if(opts.roles && !opts.roles.includes(ctx && ctx.role)) continue;
    if(opts.types && !opts.types.includes(ctx && ctx.type)) continue;
    const A = ACTIVE[s.modId];
    if(!A || !A.frame) continue;
    const callId = ++hookCallSeq;
    try {
      const newText = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          pendingHooks.delete(callId);
          reject(new Error("hook timeout"));
        }, 3000);
        pendingHooks.set(callId, { resolve, reject, timeout });
        A.frame.contentWindow.postMessage({ __sbx:true, type:"hook", callId, handlerId: s.handlerId, text, ctx }, "*");
      });
      if(typeof newText === "string") text = newText;
    } catch(e){
      modError(s.modId, e);
    }
  }
  return text;
}

function emitToSandbox(ev, data){
  const subs = SBX_EVENTS[ev];
  if(!subs || !subs.length) return;
  const modIds = new Set(subs.map(s => s.modId));
  for(const modId of modIds){
    const A = ACTIVE[modId];
    if(!A || !A.frame) continue;
    A.frame.contentWindow.postMessage({ __sbx:true, type:"appEvent", ev, data }, "*");
  }
}

// Вызывается из message-listener в sandbox.js, когда iframe вернул hookResult
export function handleHookResult(data){
  const p = pendingHooks.get(data.callId);
  if(!p) return false;
  clearTimeout(p.timeout);
  pendingHooks.delete(data.callId);
  if(data.error) p.reject(new Error(data.error));
  else p.resolve(data.text);
  return true;
}

// Вызывается из unloadMod в sandbox.js
export function cleanupModHooks(modId){
  for(const name in SBX_HOOKS){
    SBX_HOOKS[name] = SBX_HOOKS[name].filter(h => h.modId !== modId);
    if(!SBX_HOOKS[name].length) delete SBX_HOOKS[name];
  }
  for(const ev in SBX_EVENTS){
    SBX_EVENTS[ev] = SBX_EVENTS[ev].filter(h => h.modId !== modId);
    if(!SBX_EVENTS[ev].length) delete SBX_EVENTS[ev];
  }
}