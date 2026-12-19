/**
 * FILE: js/ui-home.js
 * РОЛЬ: Домашний экран (список сессий и сценариев).
 */
import { $, esc, hue, uid, clone } from './utils.js';
import { state } from './store.js';
import { jget, jpost, api } from './api.js';
import { applyMods, render, renderHomeSections, emit } from './app.js';
import { openEditor } from './ui-editor.js';

const S = state.S;
let CUR = state.CUR;
let HLIST = { scenarios: [], sessions: [] };

function tileHtml(x, kind) {
  const sub = kind === "sessions" ? ((x.scenarioName ? esc(x.scenarioName) + " · " : "") + x.count + " зап.") : ("карточек: " + x.cards);
  const h = hue(x.id);
  const bg = x.cover ? "background-image:url(" + x.cover + ")" : "background-image:linear-gradient(135deg,hsl(" + h + " 35% 26%),hsl(" + ((h + 40) % 360) + " 30% 14%))";
  return '<div class="tile2" data-id="' + x.id + '" style="' + bg + '">' + (x.cover ? "" : '<div class="ph">' + esc((x.name || "?").trim().charAt(0).toUpperCase()) + '</div>') +
    '<div class="tg"></div><button class="hmore" aria-label="Действия">⋯</button><div class="tt">' + esc(x.name) + '</div><div class="ts">' + sub + '</div></div>';
}

export async function renderHome() {
  try { HLIST = await jget("/api/store/list"); } catch (e) { HLIST = { scenarios: [], sessions: [] }; }
  $("rowSessions").innerHTML = '<div class="tile2 addt" data-add="1"><span>+</span><div>Новая сессия</div></div>' + HLIST.sessions.map(x => tileHtml(x, "sessions")).join("");
  $("rowScenarios").innerHTML = '<div class="tile2 addt" data-add="1"><span>+</span><div>Новый сценарий</div></div>' + HLIST.scenarios.map(x => tileHtml(x, "scenarios")).join("");
  renderHomeSections();
}

export async function showHome() {
  if (CUR) emit("sessionClose");
  CUR = state.CUR = null;
  document.body.classList.add("inhome");
  $("menu").classList.remove("on"); document.body.style.overflow = "";
  await renderHome();
  await applyMods(); renderHomeSections();
  $("home").scrollTop = 0;
}

$("hSet").onclick = () => import('./app.js').then(m => m.openMenu("conn"));
$("bHome").onclick = async () => { if (state.busy) return; await import('./app.js').then(m => m.flushSave()); showHome(); };

function actSheet(title, list) {
  $("actTitle").textContent = title;
  $("actBtns").innerHTML = "";
  list.forEach(([label, fn, danger]) => {
    const b = document.createElement("button");
    b.className = "actb" + (danger ? " danger" : ""); b.textContent = label;
    b.onclick = () => { closeAct(); fn(); };
    $("actBtns").appendChild(b);
  });
  $("mAct").classList.add("on");
}
export function closeAct() { $("mAct").classList.remove("on"); }
$("actClose").onclick = closeAct;

export async function openSession(id) {
  closeAct();
  const d = await jget("/api/store/sessions/" + id);
  CUR = state.CUR = { kind: "sessions", id, meta: { name: d.name || "Без названия", cover: d.cover || "", scenarioId: d.scenarioId || null, scenarioName: d.scenarioName || "", created: d.created || Date.now(), updated: d.updated || Date.now() } };
  import('./store.js').then(m => m.loadFields(d));
  document.body.classList.remove("inhome");
  await applyMods();
  render(true);
  emit("sessionOpen");
}
async function startFromScenario(scId) {
  const sc = scId ? await jget("/api/store/scenarios/" + scId) : null;
  const id = "s" + uid(), now = Date.now();
  const d = { id, name: sc ? sc.name : "Новая история", cover: sc ? sc.cover || "" : "", scenarioId: scId || null, scenarioName: sc ? sc.name : "", created: now, updated: now,
    entries: (sc && (sc.opening || "").trim()) ? [{ t: "ai", text: sc.opening.trim() }] : [],
    cards: sc ? clone(sc.cards || []) : [], mods: sc ? clone(sc.mods || []) : [], modData: sc ? clone(sc.modData || {}) : {},
    sys: sc && sc.sys != null ? sc.sys : "You are the narrator...", persona: sc ? sc.persona || "" : "", note: sc ? sc.note || "" : "", noteDepth: sc && sc.noteDepth != null ? sc.noteDepth : 2 };
  await jpost("/api/store/sessions/" + id, d);
  await openSession(id);
}
async function dupItem(kind, id) {
  const d = await jget("/api/store/" + kind + "/" + id);
  d.id = (kind === "sessions" ? "s" : "c") + uid(); d.name = (d.name || "") + " (копия)"; d.updated = Date.now();
  await jpost("/api/store/" + kind + "/" + d.id, d); renderHome();
}
async function delItem(kind, id) {
  if (!confirm("Удалить безвозвратно?")) return;
  await api("/api/store/" + kind + "/" + id, { method: "DELETE" }); renderHome();
}
function openActions(kind, id) {
  const it = (kind === "sessions" ? HLIST.sessions : HLIST.scenarios).find(x => x.id === id); if (!it) return;
  if (kind === "sessions") actSheet(it.name, [
    ["Продолжить", () => openSession(id)],
    ["Редактор сессии", () => openEditor("sessions", id)],
    ["Дублировать", () => dupItem("sessions", id)],
    ["Удалить", () => delItem("sessions", id), true]]);
  else actSheet(it.name, [
    ["Начать новую сессию", () => startFromScenario(id)],
    ["Редактор сценария", () => openEditor("scenarios", id)],
    ["Дублировать", () => dupItem("scenarios", id)],
    ["Удалить", () => delItem("scenarios", id), true]]);
}
$("home").addEventListener("click", e => {
  const t = e.target.closest(".tile2"); if (!t) return;
  const kind = t.closest("#rowSessions") ? "sessions" : "scenarios";
  if (t.dataset.add) {
    if (kind === "scenarios") { openEditor("scenarios", null); return; }
    const list = [["Пустая история", () => startFromScenario(null)]];
    HLIST.scenarios.forEach(s => list.push([s.name, () => startFromScenario(s.id)]));
    actSheet("Начать с...", list); return;
  }
  if (e.target.closest(".hmore") || kind === "scenarios") { openActions(kind, t.dataset.id); return; }
  openSession(t.dataset.id);
});