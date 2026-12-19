/**
 * FILE: js/perms.js
 * РОЛЬ: Разрешения и лимиты для модов.
 */
export const PERMS = {};
export const GEN_USE = {};
export const GEN_DEFAULT_INTERVAL = 60;
export const HARD_MAX_TOKENS = 15000;
export const HARD_MIN_INTERVAL = 30;

export function ensurePerms(id){
  if(!PERMS[id]) PERMS[id] = {
    story: false,
    cards: false,
    files: false,
    net: [],

    gen: { interval: GEN_DEFAULT_INTERVAL, unlimited: false },
    netLimits: { concurrency: 2, interval: 60000, maxInInterval: 30, timeout: 15000 },
    blockedUntil: 0,
    sysBlockedUntil: 0
  };
  if(!PERMS[id].netLimits) PERMS[id].netLimits = { concurrency: 2, interval: 60000, maxInInterval: 30, timeout: 15000 };
  if(!PERMS[id].gen) PERMS[id].gen = { interval: GEN_DEFAULT_INTERVAL, unlimited: false };
  if(!Array.isArray(PERMS[id].net)) PERMS[id].net = [];

  return PERMS[id];
}

export function genCanRun(id, tokens){
  const p = ensurePerms(id);
  if(tokens > HARD_MAX_TOKENS) return { ok:false, reason:"hard_limit" };
  if(Date.now() < p.blockedUntil) return { ok:false, reason:"blocked" };
  if(p.gen.unlimited) return { ok:true, u: GEN_USE[id] || { tokens:0, requests:0, resetAt:0 } };
  const u = GEN_USE[id] = GEN_USE[id] || { tokens:0, requests:0, resetAt:Date.now()+p.gen.interval*1000 };
  if(Date.now() >= u.resetAt){ u.tokens=0; u.requests=0; u.resetAt=Date.now()+p.gen.interval*1000; }
  if(u.tokens + tokens > HARD_MAX_TOKENS) return { ok:false, reason:"limit", u };
  return { ok:true, u };
}

export function genCommit(id, tokens){
  const u = GEN_USE[id]; if(!u) return;
  u.tokens += tokens; u.requests += 1;
}

// Счётчики сети для rate-limit
const NET_USE = {};
export function getNetRuntime(id){
  const p = ensurePerms(id);
  const u = NET_USE[id] = NET_USE[id] || { active:0, count:0, resetAt:0 };
  if(Date.now() >= u.resetAt){
    u.count = 0;
    u.resetAt = Date.now() + p.netLimits.interval;
  }
  return u;
}
export function netTryAcquire(id){
  const p = ensurePerms(id);
  const u = getNetRuntime(id);
  const now = Date.now();
  if(u.active >= p.netLimits.concurrency) return { ok:false, reason:"concurrency" };
  if(u.count >= p.netLimits.maxInInterval) return { ok:false, reason:"rate", resetAt:u.resetAt };
  u.active += 1;
  u.count += 1;
  return { ok:true };
}
export function netRelease(id){
  const u = NET_USE[id];
  if(u && u.active > 0) u.active -= 1;
}

export function grantNet(id, hostname){
  const p = ensurePerms(id);
  if(!p.net.includes(hostname)) p.net.push(hostname);
}