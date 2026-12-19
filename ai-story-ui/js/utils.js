/**
 * FILE: js/utils.js
 * РОЛЬ: Базовые вспомогательные функции (не зависят от других модулей).
 */

export const $ = id => document.getElementById(id);

export const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));

export const DEF_SYS = "You are the narrator of an interactive story. Continue the story in second person, vivid and consistent. Never write the player's actions for them.";

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

export const clone = o => JSON.parse(JSON.stringify(o));

export const sleep = ms => new Promise(r => setTimeout(r, ms));

export const tok = s => Math.ceil(String(s).length / 3.2);

export const fmtDate = t => t ? new Date(t).toLocaleString("ru-RU", {day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"}) : "";

export const hue = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

export const FF = {serif: '"Iowan Old Style","Palatino Linotype",Palatino,Georgia,"Noto Serif",serif', sans: 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif', mono: 'ui-monospace,Menlo,Consolas,monospace'};