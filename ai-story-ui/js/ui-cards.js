/**
 * FILE: js/ui-cards.js
 * РОЛЬ: Интерфейс для работы с карточками (список, редактор, генерация).
 */
import { $, esc, tok, clone } from './utils.js';
import { IC } from './icons.js';
import { state } from './store.js';
import { effCtx } from './generate.js';

// Пока streamChat в app.js, импортируем его оттуда
import { streamChat as appStreamChat, trimTail as appTrimTail, save, render } from './app.js';

const S = state.S;
let cur = -1, cardAbort = null;

const TIC = {Character:"user",Location:"pin",Item:"cube",Faction:"flag",Creature:"drop",Other:"star"};
const ico = n => '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">' + IC[n] + '</svg>';

export function renderCards() {
  $("cardList").innerHTML = '<button class="tile add" data-add="1">' + ico("plus") + '<span>Новая</span></button>' +
    S.cards.map((c, i) => '<button class="tile" data-i="' + i + '">' + (c.pinned ? '<b class="pinm"></b>' : '') + ico(TIC[c.type] || "star") + '<span>' + esc(c.title || "Без названия") + '</span></button>').join("");
}

export function openCard(i) {
  cur = i; const c = S.cards[i];
  $("cType").value = c.type || "Other"; $("cTitle").value = c.title || ""; $("cKeys").value = c.keys || "";
  $("cEntry").value = c.entry || ""; $("cHint").value = c.hint || ""; $("cNotes").value = c.notes || "";
  showCTab("main"); fillGen(); $("cPin").checked = !!c.pinned;
  $("cGen").textContent = "Сгенерировать"; $("cStatus").textContent = "ИИ учтёт всю историю, которая помещается в контекст, и Plot Essentials.";
  $("mCard").classList.add("on"); $("mCard").scrollTop = 0;
}

export function closeCard() {
  if (cardAbort) cardAbort.abort();
  const c = S.cards[cur];
  if (c && !(c.title || "").trim() && !(c.entry || "").trim()) S.cards.splice(cur, 1);
  cur = -1; $("mCard").classList.remove("on"); renderCards(); save();
}

export function initCardsUI() {
  $("cardList").addEventListener("click", e => {
    const t = e.target.closest(".tile"); if (!t) return;
    if (t.dataset.add) { S.cards.push({ title: "", type: "Character", keys: "", entry: "", hint: "", pinned: false }); save(); openCard(S.cards.length - 1); }
    else openCard(parseInt(t.dataset.i));
  });

  [["cType", "type"], ["cTitle", "title"], ["cKeys", "keys"], ["cEntry", "entry"], ["cHint", "hint"], ["cNotes", "notes"]].forEach(([id, k]) => {
    $(id).addEventListener("input", () => { if (S.cards[cur]) { S.cards[cur][k] = $(id).value; save(); } });
  });

  $("cPin").onchange = () => { if (S.cards[cur]) { S.cards[cur].pinned = $("cPin").checked; save(); } };
  $("cDone").onclick = closeCard; $("cBack").onclick = closeCard;
  $("cDel").onclick = () => { if (confirm("Удалить карточку?")) { if (cardAbort) cardAbort.abort(); S.cards.splice(cur, 1); cur = -1; $("mCard").classList.remove("on"); renderCards(); save(); } };

  document.querySelectorAll("#ctabs button").forEach(b => b.onclick = () => showCTab(b.dataset.ct));

  const GB = [["gPrompt", "prompt"], ["gSys", "sys"], ["gFormat", "format"], ["gExtra", "extra"], ["gLog", "log", "c"], ["gSpeed", "speed", "c"], ["gTemp", "temp", "f"], ["gOut", "out", "i"], ["gTopP", "topP", "f"], ["gStory", "storyTok", "i"]];
  GB.forEach(([id, k, t]) => {
    $(id).addEventListener(id === "gFormat" ? "change" : "input", () => {
      let v = t === "c" ? $(id).checked : $(id).value;
      if (t === "f") v = parseFloat(v); if (t === "i") v = parseInt(v);
      S.gen[k] = v;
      $("gTempV").textContent = S.gen.temp; $("gOutV").textContent = S.gen.out; $("gTopPV").textContent = S.gen.topP; $("gStoryV").textContent = S.gen.storyTok;
      $("gWarn").style.display = S.gen.prompt.includes("{{title}}") ? "none" : "block";
      save();
    });
  });

  $("gReset").onclick = () => { if (confirm("Сбросить настройки генерации карточек?")) { S.gen = Object.assign({}, window.GEN_DEF || {}); fillGen(); save(); } };

  $("cGen").onclick = async () => {
    if (cardAbort) { cardAbort.abort(); return; }
    const c = S.cards[cur]; if (!c) return;
    if (!(c.title || "").trim()) { $("cStatus").textContent = "Сначала впиши название."; return; }
    if (state.busy) { $("cStatus").textContent = "Подожди, идёт другая генерация."; return; }
    if (!S.gen.prompt.includes("{{title}}")) { showCTab("gen"); $("gWarn").style.display = "block"; return; }
    state.busy = true; render();
    cardAbort = new AbortController();
    $("cGen").textContent = "Остановить"; $("cStatus").textContent = "Генерирую...";
    const idx = cur; let text = "", ok = false;
    try {
      const { OUT, messages } = cardMessages(c);
      c.entry = ""; $("cEntry").value = "";
      await appStreamChat(messages, OUT, p => { text += p; if (cur === idx) { $("cEntry").value = text.replace(/^\s+/, "") } }, cardAbort.signal, { temp: S.gen.temp, top_p: S.gen.topP });
      ok = true;
      $("cStatus").textContent = "Готово. Можно поправить текст вручную.";
    } catch (e) {
      $("cStatus").textContent = e.name === "AbortError" ? "Остановлено." : "Ошибка: " + e.message;
    } finally {
      text = appTrimTail(text.replace(/^["\s]+|["\s]+$/g, ""));
      if (ok && text) text = wrapFmt(text);
      if (ok && text && S.gen.log && S.cards[idx]) S.cards[idx].notes = (S.cards[idx].notes ? S.cards[idx].notes + "\n\n" : "") + "[" + new Date().toLocaleString("ru-RU") + "] Сгенерировано:\n" + text;
      if (S.cards[idx]) {
        S.cards[idx].entry = text;
        if (!(S.cards[idx].keys || "").trim()) S.cards[idx].keys = S.cards[idx].title.trim();
      }
      if (cur === idx) { $("cEntry").value = text; $("cKeys").value = S.cards[idx].keys || ""; }
      cardAbort = null; state.busy = false; render();
      if ($("cGen")) $("cGen").textContent = "Сгенерировать";
      save();
      if (ok && text && S.gen.speed && cur === idx) closeCard();
      else if (cur === idx && S.cards[idx]) $("cNotes").value = S.cards[idx].notes || "";
    }
  };
}

export function showCTab(t) {
  document.querySelectorAll("#ctabs button").forEach(b => b.classList.toggle("sel", b.dataset.ct === t));
  document.querySelectorAll("#mCard .cpane").forEach(p => p.classList.toggle("on", p.id === "cp-" + t));
  $("mCard").scrollTop = 0;
}

export function fillGen() {
  const GB = [["gPrompt", "prompt"], ["gSys", "sys"], ["gFormat", "format"], ["gExtra", "extra"], ["gLog", "log", "c"], ["gSpeed", "speed", "c"], ["gTemp", "temp", "f"], ["gOut", "out", "i"], ["gTopP", "topP", "f"], ["gStory", "storyTok", "i"]];
  GB.forEach(([id, k, t]) => { if (t === "c") $(id).checked = !!S.gen[k]; else $(id).value = S.gen[k]; });
  $("gTempV").textContent = S.gen.temp; $("gOutV").textContent = S.gen.out;
  $("gTopPV").textContent = S.gen.topP; $("gStoryV").textContent = S.gen.storyTok;
  $("gWarn").style.display = S.gen.prompt.includes("{{title}}") ? "none" : "block";
}

function cardMessages(c) {
  const g = S.gen, OUT = g.out;
  let sys = g.sys;
  if ((S.persona || "").trim()) sys += "\n\nPlot Essentials:\n" + S.persona.trim();
  const extra = (g.extra || "").trim();
  const probe = (extra + "\n" + (c.title || "") + "\n" + (c.hint || "")).toLowerCase();
  const others = S.cards.filter((x, j) => {
    if (j === cur || !(x.entry || "").trim()) return false;
    if (x.pinned) return true;
    return (x.keys || "").split(",").some(k => { k = k.trim().toLowerCase(); return k && probe.includes(k) });
  }).map(x => (x.title ? x.title.trim() + ": " : "") + x.entry.trim());
  if (others.length) sys += "\n\nWorld info:\n" + others.join("\n");
  if (extra) sys += "\n\nAdditional context:\n" + extra;
  let ask = g.prompt.replace(/\{\{title\}\}/g, c.title.trim()).replace(/\{\{type\}\}/g, (c.type || "Other").toLowerCase()).replace(/\{\{hint\}\}/g, (c.hint || "").trim());
  if ((c.hint || "").trim() && !g.prompt.includes("{{hint}}")) ask += "\nInstructions for this card: " + c.hint.trim();
  let budget = Math.min(g.storyTok, effCtx() - tok(sys) - tok(ask) - OUT - 300);
  const parts = [];
  for (let i = S.entries.length - 1; i >= 0; i--) {
    const t = tok(S.entries[i].text) + 2;
    if (budget - t < 0) break; budget -= t; parts.unshift(S.entries[i].text);
  }
  const story = parts.length ? "Story so far:\n\n" + parts.join("\n\n") + "\n\n---\n" : "";
  return { OUT, messages: [{ role: "system", content: sys }, { role: "user", content: story + ask }] };
}

function wrapFmt(t) { return S.gen.format === "braces" ? "{" + t + "}" : S.gen.format === "brackets" ? "[" + t + "]" : t; }