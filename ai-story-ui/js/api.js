/**
 * FILE: js/api.js
 * РОЛЬ: Сетевые запросы к серверу.
 */

export const api = (p, o) => fetch(p, o).then(r => { if (!r.ok) throw new Error(r.status); return r; });
export const jget = async p => (await api(p)).json();
export const jpost = (p, b) => api(p, { method: "POST", body: JSON.stringify(b) });