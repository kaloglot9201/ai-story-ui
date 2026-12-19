/**
 * FILE: js/ui-editor.js
 * РОЛЬ: Редактор сессий и сценариев.
 */
import { $, esc, uid, clone, DEF_SYS } from './utils.js';
import { state } from './store.js';
import { jget, jpost, api } from './api.js';
import { renderCards } from './ui-cards.js';
import { toast, save, flushSave, applyMods, render, renderModList } from './app.js';
import { renderHome, closeAct } from './ui-home.js';

const S = state.S;
let ED = state.ED;
let CUR = state.CUR;
let PRESETS = null;

const edState = () => JSON.stringify([ED.meta, S.cards, S.sys, S.persona, S.note, S.noteDepth, S.mods]);
export function restoreBackup() {
  const b = ED.backup;
  S.entries = b.entries; S.cards = b.cards; S.sys = b.sys; S.persona = b.persona; S.note = b.note; S.noteDepth = b.noteDepth; S.mods = b.mods; S.modData = b.modData;
}

export async function openEditor(kind, id, tab) {
  closeAct(); // Найдется в app.js
  let d, isNew = false;
  if (id === null) {
    isNew = true;
    d = { id: "c" + uid(), name: "Новый сценарий", desc: "", opening: "", cover: "", cards: [], sys: DEF_SYS, persona: "", note: "", noteDepth: 2, mods: [], modData: {}, created: Date.now() };
  } else if (CUR && CUR.kind === kind && CUR.id === id) {
    d = { name: CUR.meta.name, cover: CUR.meta.cover, scenarioName: CUR.meta.scenarioName, scenarioId: CUR.meta.scenarioId, created: CUR.meta.created, entries: S.entries, cards: S.cards, sys: S.sys, persona: S.persona, note: S.note, noteDepth: S.noteDepth, mods: S.mods, modData: S.modData };
  } else {
    d = await jget("/api/store/" + kind + "/" + id);
  }
  ED = state.ED = { kind, id: isNew ? d.id : id, isNew, live: !!(CUR && !isNew && CUR.kind === kind && CUR.id === id),
    backup: { entries: S.entries, cards: S.cards, sys: S.sys, persona: S.persona, note: S.note, noteDepth: S.noteDepth, mods: S.mods, modData: S.modData },
    meta: { name: d.name || "Без названия", desc: d.desc || "", opening: d.opening || "", cover: d.cover || "", scenarioId: d.scenarioId || null, scenarioName: d.scenarioName || "", created: d.created || Date.now() } };
  S.entries = kind === "sessions" ? (d.entries || []) : [];
  S.cards = clone(d.cards || []);
  S.sys = d.sys != null ? d.sys : DEF_SYS; S.persona = d.persona || ""; S.note = d.note || ""; S.noteDepth = d.noteDepth != null ? d.noteDepth : 2;
  S.mods = clone(d.mods || []); S.modData = clone(d.modData || {});
  ED.snap = edState();
  fillEditor(); showETab(tab || "main");
  $("mEd").classList.add("on"); document.body.style.overflow = "hidden";
}

export async function loadPresets() {
  if (PRESETS === null) { try { PRESETS = await jget("/api/covers"); } catch (e) { PRESETS = []; } }
  $("edPresets").innerHTML = PRESETS.map(f => '<img src="/covers/' + f + '" data-c="/covers/' + f + '" alt="">').join("");
  markPreset();
}
function markPreset() { document.querySelectorAll("#edPresets img").forEach(i => i.classList.toggle("sel", !!ED && ED.meta.cover === i.dataset.c)); }
$("edPresets").addEventListener("click", e => { const i = e.target.closest("img"); if (!i || !ED) return; ED.meta.cover = i.dataset.c; setCover(); });
function setCover() {
  const c = ED.meta.cover; markPreset();
  $("edCover").style.backgroundImage = c ? "url(" + c + ")" : "none";
  $("edCoverEmpty").style.display = c ? "none" : "grid";
}
export function fillEditor() {
  const scen = ED.kind === "scenarios";
  $("edTitle").textContent = scen ? (ED.isNew ? "Новый сценарий" : "Редактор сценария") : "Редактор сессии";
  $("edName").value = ED.meta.name || ""; $("edDesc").value = ED.meta.desc || ""; $("edOpen").value = ED.meta.opening || "";
  document.querySelectorAll("#mEd [data-only]").forEach(el => { el.style.display = el.dataset.only === (scen ? "scen" : "sess") ? "" : "none"; });
  $("edSessInfo").textContent = scen ? "" : ((ED.meta.scenarioName ? "Создана из сценария: " + ED.meta.scenarioName + ". " : "Без сценария. ") + "Записей: " + S.entries.length + ".");
  $("fSys").value = S.sys; $("fPersona").value = S.persona; $("fNote").value = S.note; $("fDepth").value = S.noteDepth;
  setCover(); renderCards(); loadPresets();
}
function showETab(t) {
  document.querySelectorAll("#edTabs button").forEach(b => b.classList.toggle("sel", b.dataset.e === t));
  document.querySelectorAll("#mEd .pane").forEach(p => p.classList.toggle("on", p.id === "e-" + t));
  if (t === "cards") renderCards();
  if (t === "mods") renderModList($("edModList"), "draft");
  $("mEd").scrollTop = 0;
}
document.querySelectorAll("#edTabs button").forEach(b => b.onclick = () => showETab(b.dataset.e));
[["edName", "name"], ["edDesc", "desc"], ["edOpen", "opening"]].forEach(([id, k]) => { $(id).addEventListener("input", () => { if (ED) ED.meta[k] = $(id).value; }); });

function pickImage(file) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => {
      const im = new Image();
      im.onload = () => {
        const s = Math.min(im.width, im.height), c = document.createElement("canvas");
        c.width = c.height = 480;
        c.getContext("2d").drawImage(im, (im.width - s) / 2, (im.height - s) / 2, s, s, 0, 0, 480, 480);
        res(c.toDataURL("image/jpeg", 0.82));
      };
      im.onerror = rej; im.src = fr.result;
    };
    fr.onerror = rej; fr.readAsDataURL(file);
  });
}
$("edCoverFile").onchange = async e => {
  const f = e.target.files[0]; if (!f || !ED) return;
  try { ED.meta.cover = await pickImage(f); setCover(); } catch (err) { alert("Не удалось открыть картинку"); }
  e.target.value = "";
};
$("edCoverClear").onclick = () => { if (ED) { ED.meta.cover = ""; setCover(); } };
function closeEditorUi() { $("mEd").classList.remove("on"); document.body.style.overflow = ""; }
$("edCancel").onclick = () => {
  if (!ED) return;
  if (edState() !== ED.snap && !confirm("Отменить несохранённые изменения?")) return;
  restoreBackup(); ED = state.ED = null; closeEditorUi();
};
$("edSave").onclick = async () => {
  if (!ED) return;
  const e = ED, m = e.meta;
  if (!(m.name || "").trim()) m.name = e.kind === "sessions" ? "Без названия" : "Новый сценарий";
  if (e.live) {
    Object.assign(CUR.meta, { name: m.name, cover: m.cover });
    ED = state.ED = null; await flushSave(); await applyMods(); render();
  } else {
    const rec = Object.assign({ id: e.id }, m, { entries: e.kind === "sessions" ? S.entries : [], cards: S.cards, sys: S.sys, persona: S.persona, note: S.note, noteDepth: S.noteDepth, mods: S.mods, modData: S.modData, updated: Date.now() });
    await jpost("/api/store/" + e.kind + "/" + e.id, rec);
    restoreBackup(); ED = state.ED = null;
  }
  closeEditorUi();
  if (!CUR) renderHome();
};

$("sesEdit").onclick = () => {
  if (!CUR) return;
  $("menu").classList.remove("on"); document.body.style.overflow = "";
  openEditor("sessions", CUR.id);
};
$("sesHome").onclick = async () => { $("menu").classList.remove("on"); document.body.style.overflow = ""; await flushSave(); import('./app.js').then(m => m.showHome()); };
$("sesDel").onclick = async () => {
  if (!CUR || !confirm("Удалить эту сессию безвозвратно?")) return;
  const id = CUR.id; clearTimeout(state.saveT); state.CUR = null;
  await api("/api/store/sessions/" + id, { method: "DELETE" });
  import('./app.js').then(m => m.showHome());
};
$("sesToScen").onclick = async () => {
  if (!CUR) return;
  const id = "c" + uid(), now = Date.now();
  const sc = { id, name: (CUR.meta.name || "Сценарий") + " (сценарий)", cover: CUR.meta.cover || "", desc: "", opening: (S.entries[0] && S.entries[0].t === "ai") ? S.entries[0].text : "", created: now, updated: now,
    cards: clone(S.cards), sys: S.sys, persona: S.persona, note: S.note, noteDepth: S.noteDepth, mods: clone(S.mods), modData: clone(S.modData) };
  await jpost("/api/store/scenarios/" + id, sc);
  $("sesInfo").textContent = "Сценарий создан: " + sc.name + ". Найди его на главной в ряду «Сценарии».";
};