/**
 * FILE: js/store.js
 * РОЛЬ: Глобальное состояние (State) и функции сохранения.
 */
import { DEF_SYS } from './utils.js';
 // пока его нет, создадим на шаге 3, но импорт нужен для будущего

export const state = {
  S: {entries:[],redo:[],cards:[],sys:DEF_SYS,persona:"",note:"",noteDepth:2,
    cfg:{mode:"local",localModel:"",gpuLayers:"auto",base:"http://localhost:1234/v1",key:"",model:"",ctx:6144,out:400,temp:0.9},
    ui: {fs:20,ff:"serif",lh:1.55,askRetry:false,trimTail:true},
    gen: null,
    globalMods: [], modGlobalData: {}, modSettings: {}, mods: [], modData: {}
  },
  CUR: null,
  ED: null,
  busy: false,
  mode: "do",
  UNDO: [],
  REDO: []
};

// Функция для сохранения (перенесена из app.js)
export function applyUi() {
  const st = document.documentElement.style;
  st.setProperty("--fs", state.S.ui.fs + "px");
  st.setProperty("--lh", state.S.ui.lh);
  const FF = {serif: '"Iowan Old Style","Palatino Linotype",Palatino,Georgia,"Noto Serif",serif', sans: 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif', mono: 'ui-monospace,Menlo,Consolas,monospace'};
  st.setProperty("--ff", FF[state.S.ui.ff] || FF.serif);
}

export const snapJSON = () => JSON.stringify(state.S.entries);

export function snap() {
  state.UNDO.push(snapJSON());
  if (state.UNDO.length > 40) state.UNDO.shift();
  state.REDO = [];
}

export function loadFields(d) {
  state.S.entries = (d.entries || []).map(e => ({...e, type: e.type || (e.t === "user" ? "do" : "story")}));
  state.S.cards = d.cards || [];
  state.S.sys = d.sys != null ? d.sys : DEF_SYS;
  state.S.persona = d.persona || "";
  state.S.note = d.note || "";
  state.S.noteDepth = d.noteDepth != null ? d.noteDepth : 2;
  state.S.mods = d.mods || [];
  state.S.modData = d.modData || {};
  state.UNDO = [];
  state.REDO = [];
}