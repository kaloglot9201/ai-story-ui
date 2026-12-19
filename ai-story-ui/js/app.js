import { $, esc, DEF_SYS, uid, clone, sleep, tok, fmtDate, hue, FF } from './utils.js';
import { IC, iconHtml } from './icons.js';
import { HOOKS, EVENTS, CMDS, CUSTOM_MODES, ENTRY_HOOKS, MENU_TABS, HOME_SECTIONS, ACTIVE } from './events.js';
import { state, snap, snapJSON, loadFields, applyUi } from './store.js';
import { api, jget, jpost } from './api.js';
import { generate, buildMessages, handleInfo, effCtx, abortGenerate } from './generate.js';
import { PERMS, GEN_USE, ensurePerms, genCanRun, genCommit, grantNet } from './perms.js';
import { loadSandboxMod, unloadMod } from './sandbox.js';
import { runHook, emit } from './hooks.js';
export { runHook, emit };
import { renderCards, openCard, closeCard, initCardsUI, showCTab, fillGen } from './ui-cards.js';
import { renderHome, showHome, openSession, closeAct } from './ui-home.js';
import { openEditor } from './ui-editor.js';

// Ссылки на состояние
const S = state.S;
let busy = state.busy;
let mode = state.mode;
let ED = state.ED;
let CUR = state.CUR;
let UNDO = state.UNDO;
let REDO = state.REDO;
let MODS = [];

export function modError(id,e){console.error("[mod "+id+"]",e);toast("Мод «"+id+"»: "+(e&&e.message?e.message:e))}
function safe(id,fn){try{return fn()}catch(e){modError(id,e)}}
let toastT;
export function toast(msg){const t=document.getElementById("toast");t.textContent=msg;t.classList.add("on");clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove("on"),3200)}

window.GEN_DEF = {
  prompt:'Write the story card for the {{type}} named "{{title}}".',
  sys:"You write story cards for an interactive fiction world. A story card is a short reference description of one character, place, item, faction or creature. Output ONLY the description text: plain prose, 3 to 6 sentences, no title, no markdown, no lists, no dialogue, no questions to the reader. Stay consistent with the story and the world info.",
  format:"none",extra:"",log:false,speed:false,temp:0.8,out:300,topP:0.95,storyTok:3000
}; 

async function load(){
  S.globalMods=[];S.modGlobalData={};S.modSettings={};S.mods=[];S.modData={};
  try{
    const d=await jget("/api/settings");
    if(d.cfg)S.cfg=Object.assign(S.cfg,d.cfg);
    if(d.ui)S.ui=d.ui;
    if(d.gen)S.gen=d.gen;
    if(d.perms)Object.assign(PERMS,d.perms);
    S.globalMods=d.globalMods||[];S.modGlobalData=d.modGlobalData||{};S.modSettings=d.modSettings||{};
  }catch(e){}
  S.ui=Object.assign({fs:20,ff:"serif",lh:1.55,askRetry:false,trimTail:true},S.ui||{});
  S.gen=Object.assign({},window.GEN_DEF,S.gen||{});
  applyUi();showHome();
}
let saveT;
function payload(){
  return Object.assign({id:CUR.id},CUR.meta,{entries:CUR.kind==="sessions"?S.entries:[],cards:S.cards,sys:S.sys,persona:S.persona,note:S.note,noteDepth:S.noteDepth,mods:S.mods,modData:S.modData,updated:Date.now()});
}
function doSave(){
  jpost("/api/settings",{cfg:S.cfg,ui:S.ui,gen:S.gen,globalMods:S.globalMods,modGlobalData:S.modGlobalData,modSettings:S.modSettings,perms:PERMS}).catch(()=>{});
  if(CUR&&!ED){CUR.meta.updated=Date.now();return jpost("/api/store/"+CUR.kind+"/"+CUR.id,payload()).catch(()=>{})}
}
export function save(){clearTimeout(saveT);saveT=setTimeout(doSave,300)}
export async function flushSave(){clearTimeout(saveT);await doSave()}

export function render(stream){
  busy = state.busy;
  const el=$("story");
  if(!S.entries.length){el.innerHTML='<div class="empty">Нажми «Take a turn», чтобы начать.</div>'}
  else{
    let lastAi=-1;
    for(let i=S.entries.length-1;i>=0;i--)if(S.entries[i].t==="ai"){lastAi=i;break}
    el.innerHTML=S.entries.map((e,i)=>
      '<p class="entry '+(e.t==="ai"?"ai":"user")+(i===lastAi?" fresh":"")+'" data-i="'+i+'" data-type="'+esc(e.type||(e.t==="user"?"do":"story"))+'"><span>'+esc(e.text||(busy&&i===S.entries.length-1?"…":""))+'</span></p>').join("");
        for(const o of ENTRY_HOOKS){document.querySelectorAll("#story .entry").forEach((el,i)=>{try{o.fn(el,S.entries[i],i)}catch(e){modError(o.mod,e)}})}
  }
  $("bUndo").disabled=busy||!UNDO.length;
  $("bRedo").disabled=busy||!REDO.length;
  $("bErase").disabled=busy||!S.entries.length;
  {
    const lt=S.entries[S.entries.length-1];
    const n=lt&&lt.t==="ai"&&lt.variants?lt.variants.length-1:0;
    const bd=$("retryBadge");bd.textContent=n;bd.style.display=n>0?"inline-flex":"none";
  }
  $("bRetry").disabled=busy||!S.entries.length;
  $("bRetryHint").disabled=busy||!S.entries.length||(S.entries[S.entries.length-1]||{}).t!=="ai";
  $("bCont").disabled=busy;
  $("bTurn").disabled=busy;
  $("bCont").style.display=busy?"none":"";
  $("bStop").style.display=busy?"":"none";
  if(stream)window.scrollTo(0,document.body.scrollHeight);
  emit("entriesChanged");
}
export function updateLast(){
  const ps=$("story").querySelectorAll(".entry"),p=ps[ps.length-1];
  if(!p||!S.entries.length)return;
  p.firstChild.textContent=S.entries[S.entries.length-1].text||"…";
  const h=document.documentElement;
  if(h.scrollHeight-window.scrollY-window.innerHeight<320)window.scrollTo(0,h.scrollHeight);
}

export function trimTail(t){
  t=String(t).replace(/\s+$/,"");
  if(!t||!S.ui.trimTail)return t;
  if(/[.!?…"”»'’)\]*~]$/.test(t))return t;
  const m=t.match(/^[\s\S]*[.!?…]["”»'’)*]*/);
  return m&&m[0].length>t.length*0.4?m[0]:t;
}

export async function streamChat(messages,max,onPiece,signal,opt){
  opt = opt || {};
  const r=await fetch("/api/generate",{method:"POST",signal,body:JSON.stringify({
    mode: opt.mode != null ? opt.mode : S.cfg.mode,
    localModel: opt.localModel != null ? opt.localModel : S.cfg.localModel,
    gpuLayers: opt.gpuLayers != null ? opt.gpuLayers : S.cfg.gpuLayers,
    ctx: opt.ctx != null ? opt.ctx : S.cfg.ctx,
    base: opt.base != null ? opt.base : S.cfg.base,
    key: opt.key != null ? opt.key : S.cfg.key,
    model: opt.model != null ? opt.model : S.cfg.model,
    messages, max_tokens:max,
    temperature:(opt.temp!=null?opt.temp:S.cfg.temp),
    top_p:(opt.top_p!=null?opt.top_p:undefined)})});
  if(!r.ok)throw new Error("["+r.status+"] "+await r.text());
  const rd=r.body.getReader(),dec=new TextDecoder();let buf="";
  while(true){
    const {done,value}=await rd.read();if(done)break;
    buf+=dec.decode(value,{stream:true});
    const lines=buf.split("\n");buf=lines.pop();
    for(const ln of lines){
      if(!ln.startsWith("data:"))continue;
      const d=ln.slice(5).trim();if(!d||d==="[DONE]")continue;
      try{const j=JSON.parse(d);if(j.info){handleInfo(j.info);continue}const c=j.choices&&j.choices[0];
        const p=c&&((c.delta&&c.delta.content)||c.text||"");if(p)onPiece(p)}catch(e){}
    }
  }
}

function fmt(m,t){
  t=t.trim();if(!t)return "";
  if(m==="say")return 'You say "'+t.replace(/^["«]|["»]$/g,"")+'"';
  if(m==="do")return /^you\b/i.test(t)?t:"You "+t.charAt(0).toLowerCase()+t.slice(1);
  return t;
}

$("bTurn").onclick=()=>{$("pills").style.display="none";$("compose").classList.add("on");$("inp").focus()};
$("cCancel").onclick=()=>{$("compose").classList.remove("on");$("pills").style.display="flex"};
document.querySelectorAll(".modes button").forEach(b=>b.onclick=()=>{
  mode=b.dataset.m; state.mode=mode;
  document.querySelectorAll(".modes button").forEach(x=>x.classList.toggle("sel",x===b));
  $("inp").focus();
});
$("cSend").onclick=async()=>{
  if(busy)return;
  const raw=$("inp").value.trim();
  if(raw.startsWith("/")){
    const name=raw.split(/\s+/)[0].toLowerCase(),c=CMDS[name];
    if(c){$("inp").value="";$("cCancel").onclick();safe(c.mod,()=>c.fn(raw.slice(name.length).trim()));return}
  }
  const cm=CUSTOM_MODES[mode];
  let t=cm?cm.format($("inp").value):fmt(mode,$("inp").value);
  t=await runHook("input",t,{type:mode,role:"user"});
  if(!t)return;
  snap();
  clearPrevRetryHint();
  S.entries.push({t:"user",type:mode,text:t});
  emit("inputSent",{text:t});
  $("inp").value="";$("cCancel").onclick();generate();
};
$("bCont").onclick=()=>{if(!busy){snap();clearPrevRetryHint();generate({type:"continue"})}};
$("bStop").onclick=()=>{abortGenerate()};

function doRetry(hint){
  if(busy||!S.entries.length)return;
  snap();
  const last=S.entries[S.entries.length-1];
  if(last.t==="ai"){
    if(!last.variants){last.variants=[last.text];last.vi=0}
    last.variants.push("");last.vi=last.variants.length-1;last.text="";
    generate({target:last,hint});
  }else generate({hint});
}
function clearPrevRetryHint(){
  const last=S.entries[S.entries.length-1];
  if(last&&last.t==="ai"){delete last.retryHint;save()}
}
function renderVars(){
  const last=S.entries[S.entries.length-1],box=$("rVars");
  if(!last||last.t!=="ai"||!last.variants||last.variants.length<2){
    box.innerHTML='<div class="hint">Других вариантов пока нет. Они появятся после первого Retry.</div>';return;
  }
  box.innerHTML='<label>Варианты ответа ('+last.variants.length+'), нажми, чтобы вернуть</label>'+
    last.variants.map((v,i)=>'<div class="card var'+(i===last.vi?" cur":"")+'" data-v="'+i+'"><div class="hint">'+
      (i===0?"Оригинал":"Retry "+i)+(i===last.vi?" · выбран":"")+'</div>'+esc(v.slice(0,300))+(v.length>300?"…":"")+'</div>').join("");
}
let retryMode="retry";
function openRetry(m){
  retryMode=m==="prompt"?"prompt":"retry";
  if(busy||!S.entries.length)return;
  const last=S.entries[S.entries.length-1];
  const hasAi=last&&last.t==="ai";
  $("rHint").value=(hasAi&&last.retryHint)||"";
  $("rHint").placeholder=retryMode==="prompt"?"Опиши, каким должен быть ответ ИИ":"Например: Адара отвечает резко и уходит";
  $("rGo").textContent=retryMode==="prompt"?"Сохранить":"Повторить";
  $("rClear").style.display=retryMode==="prompt"?"":"none";
  $("rGo").dataset.mode=retryMode;
  renderVars();
  $("mRetry").classList.add("on");document.body.style.overflow="hidden";
}
function closeRetry(){$("mRetry").classList.remove("on");document.body.style.overflow=""}
$("rVars").addEventListener("click",e=>{
  const c=e.target.closest("[data-v]");if(!c||busy)return;
  const last=S.entries[S.entries.length-1],i=parseInt(c.dataset.v);
  if(!last||!last.variants||i===last.vi)return;
  snap();last.vi=i;last.text=last.variants[i];
  closeRetry();render();save();
});
$("rGo").onclick=()=>{
  const h=$("rHint").value.trim(),last=S.entries[S.entries.length-1];
  if(retryMode==="prompt"){
    if(last&&last.t==="ai"){last.retryHint=h||undefined;save()}
    closeRetry();return;
  }
  closeRetry();doRetry(h);
};
$("rClear").onclick=()=>{
  const last=S.entries[S.entries.length-1];
  if(last&&last.t==="ai"){delete last.retryHint;save()}
  $("rHint").value="";closeRetry();
};
$("rClose").onclick=closeRetry;

{
  const rb=$("bRetry"),rh=$("bRetryHint");
  let lpT=null,lpFired=false;
  rb.addEventListener("pointerdown",()=>{
    lpFired=false;
    lpT=setTimeout(()=>{
      lpFired=true;
      const last=S.entries[S.entries.length-1];
      if(!last||last.t!=="ai"){toast("Нет ответа ИИ для редактирования");return}
      openRetry("prompt");
    },550);
  });
  ["pointerup","pointerleave","pointercancel"].forEach(ev=>rb.addEventListener(ev,()=>clearTimeout(lpT)));
  rb.addEventListener("contextmenu",e=>e.preventDefault());
  rb.addEventListener("click",e=>{
    if(lpFired){lpFired=false;return}
    if(e.target.closest(".badge")||S.ui.askRetry){openRetry("retry");return}
    const last=S.entries[S.entries.length-1];
    if(last&&last.t==="ai"&&last.retryHint){
      doRetry(last.retryHint);
      toast("Реролл с промтом: "+last.retryHint.slice(0,60)+(last.retryHint.length>60?"…":""));
    }else doRetry();
  });
  rh.addEventListener("click",()=>{
    const last=S.entries[S.entries.length-1];
    if(!last||last.t!=="ai"){toast("Нет ответа ИИ для редактирования");return}
    openRetry("prompt");
  });
}

$("bErase").onclick=()=>{
  if(busy||!S.entries.length)return;
  snap();S.entries.pop();render();save();
};
$("bUndo").onclick=()=>{
  if(busy||!UNDO.length)return;
  REDO.push(snapJSON());S.entries=JSON.parse(UNDO.pop());render();save();
};
$("bRedo").onclick=()=>{
  if(busy||!REDO.length)return;
  UNDO.push(snapJSON());S.entries=JSON.parse(REDO.pop());render();save();
};

const binds=[
  ["fBase","cfg","base"],["fGpu","cfg","gpuLayers"],["fKey","cfg","key"],["fCtx","cfg","ctx","i"],["fOut","cfg","out","i"],["fTemp","cfg","temp","f"],
  ["fSys",0,"sys"],["fPersona",0,"persona"],["fNote",0,"note"],["fDepth",0,"noteDepth","i"]
];
binds.forEach(([id,grp,key,type])=>{
  $(id).addEventListener("input",()=>{
    let v=$(id).value;
    if(type==="i"){v=parseInt(v);if(isNaN(v))return}
    if(type==="f"){v=parseFloat(v);if(isNaN(v))return}
    (grp?S.cfg:S)[key]=v;save();
  });
});
$("fCtx").addEventListener("input",()=>{S.cfg.ctxEff=0});
$("fModel").addEventListener("input",()=>{S.cfg.model=$("fModel").value.trim();save()});
$("fModel").addEventListener("change",()=>{S.cfg.model=$("fModel").value.trim();save()});
$("fMode").onchange=()=>{S.cfg.mode=$("fMode").value;applyMode();save()};
$("fLocal").onchange=()=>{S.cfg.localModel=$("fLocal").value;save()};
function applyMode(){
  const local=S.cfg.mode==="local";
  $("boxLocal").style.display=local?"block":"none";
  $("boxApi").style.display=local?"none":"block";
}
async function refreshLocal(){
  try{
    const list=await (await fetch("/api/local/models")).json();
    const sel=$("fLocal");
    sel.innerHTML=list.map(m=>'<option>'+esc(m)+'</option>').join("");
    if(list.includes(S.cfg.localModel))sel.value=S.cfg.localModel;
    else if(list.length){S.cfg.localModel=list[0];save()}
    $("lStatus").textContent=list.length?"Найдено моделей: "+list.length:"В папке models нет файлов .gguf";
  }catch(e){$("lStatus").textContent="Не удалось прочитать папку: "+e.message}
}
$("bLocalRefresh").onclick=refreshLocal;

function fillMenu(){
  binds.forEach(([id,grp,key])=>{$(id).value=(grp?S.cfg:S)[key]});
  $("fModel").value=S.cfg.model||"";
  if(CUR){
    $("sesInfo").textContent=(CUR.meta.name?"«"+CUR.meta.name+"». ":"")+(CUR.meta.scenarioName?"Создана из сценария: "+CUR.meta.scenarioName+". ":"Без сценария. ")+"Записей: "+S.entries.length+".";
  }
  fillUi();
  $("fMode").value=S.cfg.mode;
  applyMode();
  refreshLocal();
}
export function showTab(t){
  document.querySelectorAll("#tabs button").forEach(b=>b.classList.toggle("sel",b.dataset.t===t));
  document.querySelectorAll("#menu .pane").forEach(p=>p.classList.toggle("on",p.id==="p-"+t));
  if(t==="cards")renderCards();
  if(t==="mods")renderModsTab();
  if(t==="modset")renderModSettings();
  if(t==="sysmods")renderSysModSettings();
  if(t==="sandbox-perms")renderSandboxPerms();
  if(MENU_TABS[t]){const pane=$("p-"+t);if(!MENU_TABS[t].keepContent)pane.innerHTML="";safe(MENU_TABS[t].mod,()=>MENU_TABS[t].render(pane))}
  $("menu").scrollTop=0;
}
document.querySelectorAll("#tabs button[data-t]").forEach(b=>b.onclick=()=>showTab(b.dataset.t));

export function openMenu(t){
  const mode=!CUR?"home":CUR.kind==="scenarios"?"scenario":"session";
  $("menu").dataset.mode=mode;
  fillMenu();
  const btn=document.querySelector('#tabs button[data-t="'+t+'"]');
  if(btn&&getComputedStyle(btn).display==="none")t=mode==="scenario"?"scen":"conn";
  showTab(t);$("menu").classList.add("on");document.body.style.overflow="hidden";
}
$("bSet").onclick=()=>openMenu("conn");
$("bCards").onclick=()=>{if(CUR&&CUR.kind==="sessions"&&!busy)openEditor("sessions",CUR.id,"cards")};
$("mClose").onclick=async()=>{
  $("menu").classList.remove("on");document.body.style.overflow="";
  if(CUR&&CUR.kind==="scenarios"){await flushSave();showHome();return}
  save();
};

$("bRefresh").onclick=async()=>{
  $("sStatus").textContent="Подключаюсь...";
  try{
    const r=await fetch("/api/models",{method:"POST",body:JSON.stringify({base:S.cfg.base,key:S.cfg.key})});
    const j=await r.json();
    const list=(j.data||[]).map(m=>m.id);
    $("fModelList").innerHTML=list.map(m=>'<option value="'+esc(m)+'"></option>').join("");
    if(!S.cfg.model&&list.length){S.cfg.model=list[0];save();$("fModel").value=S.cfg.model}
    $("sStatus").textContent=list.length?"Подключено, моделей: "+list.length:"Подключено, но модель не загружена";
  }catch(e){$("sStatus").textContent="Не удалось подключиться: "+e.message}
};

if(window.visualViewport){
  const f=()=>{
    const vv=window.visualViewport;
    const kb=Math.max(0,window.innerHeight-vv.height-vv.offsetTop);
    document.documentElement.style.setProperty("--kb",kb+"px");
  };
  visualViewport.addEventListener("resize",f);
  visualViewport.addEventListener("scroll",f);
}
document.querySelectorAll("[data-ic]").forEach(el=>{
  el.outerHTML='<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">'+IC[el.dataset.ic]+'</svg>';
});

const PH={do:"What do you do?",say:"What do you say?",story:"What happens next?"};
document.querySelectorAll(".modes button").forEach(b=>b.addEventListener("click",()=>{$("inp").placeholder=PH[b.dataset.m]}));

$("story").addEventListener("click",e=>{
  if(busy)return;
  const p=e.target.closest(".entry");
  if(!p||p.isContentEditable)return;
  if(String(window.getSelection()).length)return;
  p.contentEditable="true";p.classList.add("editing");p.focus();
});
$("story").addEventListener("focusout",e=>{
  const p=e.target.closest&&e.target.closest(".entry");
  if(!p||!p.isContentEditable)return;
  const i=parseInt(p.dataset.i),t=p.innerText.replace(/\n{3,}/g,"\n\n").trim();
  p.contentEditable="false";
  if(!S.entries[i])return;
  if(t===S.entries[i].text){render();return}
  snap();
  if(!t)S.entries.splice(i,1);
  else{const en=S.entries[i];en.text=t;if(en.variants)en.variants[en.vi]=t}
  render();save();
});

let lastY=0;
window.addEventListener("scroll",()=>{
  const y=window.scrollY,f=document.querySelector(".fab");
  if(y>lastY+10&&y>140)f.classList.add("hide");
  else if(y<lastY-10||y<100)f.classList.remove("hide");
  lastY=y;
},{passive:true});
document.addEventListener("click",e=>{
  if(!e.target.closest(".entry")&&!e.target.closest("button"))document.querySelector(".fab").classList.remove("hide");
});

function findActions(o){
  if(Array.isArray(o)&&o.length&&o[0]&&typeof o[0]==="object"&&"text" in o[0])return o;
  if(o&&typeof o==="object")for(const k in o){const r=findActions(o[k]);if(r)return r}
  return null;
}
$("fImport").onchange=async e=>{
  const f=e.target.files[0];if(!f)return;
  const st=$("iStatus");
  try{
    const j=JSON.parse(await f.text());
    let entries=[];
    if(Array.isArray(j.entries)&&j.entries[0]&&j.entries[0].t){
      entries=j.entries.filter(x=>x&&x.text).map(x=>({...x, type:x.type||(x.t==="user"?"do":"story")}));
    }else{
      const acts=findActions(j);
      if(!acts)throw new Error("в файле не найден список действий");
      const USER=new Set(["do","say","story","see"]);
      for(const a of acts){
        const t=String(a.text||"").replace(/^\s*>\s?/,"").trim();
        if(t)entries.push({t:USER.has(a.type)?"user":"ai", type:a.type||(USER.has(a.type)?"do":"story"), text:t});
      }
    }
    if(!entries.length)throw new Error("нет текста для импорта");
    if(S.entries.length&&!confirm("Заменить текущую историю ("+S.entries.length+" записей) импортированной ("+entries.length+")?"))return;
    snap();S.entries=entries;
    const cs=Array.isArray(j.storyCards)?j.storyCards:Array.isArray(j.cards)?j.cards:[];
    let nc=0;
    for(const c of cs){
      const entry=c.value||c.entry||c.description||"";
      if(!entry)continue;
      S.cards.push({title:c.title||c.name||"",keys:Array.isArray(c.keys)?c.keys.join(", "):String(c.keys||""),entry:String(entry),pinned:false});nc++;
    }
    render(true);save();
    st.textContent="Готово: записей "+entries.length+(nc?", карточек "+nc:"")+". Закрой меню.";
  }catch(err){st.textContent="Ошибка: "+err.message}
  e.target.value="";
};
$("bExport").onclick=()=>{
  const b=new Blob([JSON.stringify(S,null,2)],{type:"application/json"});
  const a=document.createElement("a");a.href=URL.createObjectURL(b);a.download="story.json";a.click();
};
$("bClear").onclick=()=>{
  if(!confirm("Удалить всю текущую историю? Карточки и настройки останутся."))return;
  snap();S.entries=[];render();save();$("iStatus").textContent="История очищена.";
};

function fillUi(){
  $("uSizeV").textContent=S.ui.fs+" px";
  $("uFont").value=S.ui.ff;$("uLh").value=String(S.ui.lh);$("uAsk").checked=!!S.ui.askRetry;$("uTrim").checked=!!S.ui.trimTail;
}
$("uMinus").onclick=()=>{S.ui.fs=Math.max(14,S.ui.fs-1);applyUi();fillUi();save()};
$("uPlus").onclick=()=>{S.ui.fs=Math.min(36,S.ui.fs+1);applyUi();fillUi();save()};
$("uFont").onchange=()=>{S.ui.ff=$("uFont").value;applyUi();save()};
$("uLh").onchange=()=>{S.ui.lh=parseFloat($("uLh").value);applyUi();save()};
$("uTrim").onchange=()=>{S.ui.trimTail=$("uTrim").checked;save()};
$("uAsk").onchange=()=>{S.ui.askRetry=$("uAsk").checked;save()};

/* ================= MODS ================= */
function modModal(o){
  $("mModTitle").textContent=o.title||"";
  const body=$("mModBody");body.innerHTML="";if(o.render)o.render(body);
  const bt=$("mModBtns");bt.innerHTML="";
  (o.buttons||[{label:"Закрыть"}]).forEach(bd=>{
    const b=document.createElement("button");b.className="actb"+(bd.danger?" danger":"");b.textContent=bd.label;
    b.onclick=async()=>{closeModModal();if(bd.onClick)await bd.onClick(body)};
    bt.appendChild(b);
  });
  $("mMod").classList.add("on");
}
function closeModModal(){$("mMod").classList.remove("on")}

let GENQ=Promise.resolve();
function modGenerate(o){
  const run=async()=>{
    while(busy)await sleep(150);
    busy=true; state.busy=true; render();
    try{
      const messages=[{role:"system",content:String(o.system||"You are a helpful writing assistant.")}];
      let user=String(o.prompt||"");
      if(o.includeStory){
        let budget=typeof o.includeStory==="number"?o.includeStory:3000;const parts=[];
        for(let i=S.entries.length-1;i>=0;i--){const t=tok(S.entries[i].text)+2;if(budget-t<0)break;budget-=t;parts.unshift(S.entries[i].text)}
        if(parts.length)user="Story so far:\n\n"+parts.join("\n\n")+"\n\n---\n"+user;
      }
      messages.push({role:"user",content:user});
      let text="";
      await streamChat(messages,o.maxTokens||300,p=>{text+=p;if(o.onChunk){try{o.onChunk(p,text)}catch(e){}}},o.signal,{temp:o.temperature,top_p:o.topP});
      return trimTail(text.replace(/^\s+/,"")).trim();
    }finally{busy=false; state.busy=false; render()}
  };
  const r=GENQ.then(run,run);GENQ=r.catch(()=>{});return r;
}

function makeApp(m){
  const cl=[];const reg=f=>{cl.push(f)};
  const need=()=>{if(!CUR||CUR.kind!=="sessions")throw new Error("Нет открытой сессии")};
  const A={version:1,mod:{id:m.id,name:m.name,version:m.version},_cleanup:cl,util:{clone,tok,sleep,ctx:()=>effCtx()}};
  A.on=(ev,fn)=>{const o={mod:m.id,fn};(EVENTS[ev]=EVENTS[ev]||[]).push(o);reg(()=>{EVENTS[ev]=(EVENTS[ev]||[]).filter(x=>x!==o)})};
  A.hook=(name,fn)=>{if(!HOOKS[name])throw new Error("Неизвестный хук: "+name+" (доступны input, context, output)");const o={mod:m.id,fn};HOOKS[name].push(o);reg(()=>{HOOKS[name]=HOOKS[name].filter(x=>x!==o)})};
  A.commands={add:(name,fn,help)=>{name=String(name).toLowerCase();if(!name.startsWith("/"))name="/"+name;CMDS[name]={fn,mod:m.id,help};reg(()=>{if(CMDS[name]&&CMDS[name].mod===m.id)delete CMDS[name]})}};

  A.ui={
    toast,
    addTopButton(o){
      const b=document.createElement("button");b.innerHTML=iconHtml(o.icon);b.title=o.title||"";b.setAttribute("aria-label",o.title||m.name);b.dataset.mod=m.id;
      b.onclick=e=>safe(m.id,()=>o.onClick(e));
      document.querySelector(".fab").insertBefore(b,$("bSet"));reg(()=>b.remove());return b;
    },
    addBottomButton(o){
      const b=document.createElement("button");b.className="pill";b.dataset.mod=m.id;
      b.innerHTML=(o.icon?iconHtml(o.icon):"")+"<span>"+esc(o.label||"")+"</span>";
      b.onclick=e=>safe(m.id,()=>o.onClick(e));$("pills").appendChild(b);reg(()=>b.remove());return b;
    },
    addInputMode(o){
      const key="mod:"+m.id+":"+o.id;
      CUSTOM_MODES[key]={format:o.format||(t=>t)};
      const b=document.createElement("button");b.dataset.m=key;b.textContent=o.label||o.id;
      b.onclick=()=>{mode=key; state.mode=mode; document.querySelectorAll(".modes button").forEach(x=>x.classList.toggle("sel",x===b));$("inp").placeholder=o.placeholder||"";$("inp").focus()};
      document.querySelector(".modes").appendChild(b);
      reg(()=>{delete CUSTOM_MODES[key];b.remove();if(mode===key){mode="do"; state.mode=mode; const d=document.querySelector('.modes button[data-m="do"]');if(d)d.click()}});
    },
    addHud(o){
      const d=document.createElement("div");d.dataset.mod=m.id;d.style.display="none";$("hud").appendChild(d);reg(()=>d.remove());
      return {el:d,set(t){d.textContent=t||"";d.style.display=t?"":"none"}};
    },
    addMenuTab(o){
      const tid="mod-"+m.id+"-"+o.id;
      const btn=document.createElement("button");btn.dataset.t=tid;btn.dataset.scope=o.scope==="global"?"global":"session";btn.textContent=o.title||o.id;
      btn.onclick=()=>showTab(tid);$("tabs").insertBefore(btn,$("tabPlus"));
      const pane=document.createElement("div");pane.className="pane";pane.id="p-"+tid;
      $("menu").querySelector(".done").before(pane);
      MENU_TABS[tid]={mod:m.id,render:o.render};
      reg(()=>{btn.remove();pane.remove();delete MENU_TABS[tid]});
    },
    onRenderEntry(fn){const o={mod:m.id,fn};ENTRY_HOOKS.push(o);reg(()=>{const i=ENTRY_HOOKS.indexOf(o);if(i>=0)ENTRY_HOOKS.splice(i,1);render()});render()},
    modal:modModal,
    prompt:(title,placeholder,def)=>new Promise(res=>{
      modModal({title,render:b=>{const i=document.createElement("input");i.type="text";i.placeholder=placeholder||"";i.value=def||"";b.appendChild(i);setTimeout(()=>i.focus(),60);
        i.onkeydown=e=>{if(e.key==="Enter"){closeModModal();res(i.value.trim()||null)}}},
        buttons:[{label:"ОК",onClick:b=>{res(b.querySelector("input").value.trim()||null)}},{label:"Отмена",onClick:()=>{res(null)}}]});
    }),
    choose:(title,opts)=>new Promise(res=>{
      modModal({title,buttons:opts.map(o=>({label:String(o),onClick:()=>{res(o)}})).concat([{label:"Отмена",onClick:()=>{res(null)}}])});
    }),
  };
  A.home={
    addButton(o){
      const b=document.createElement("button");b.className="iconbtn";b.innerHTML=iconHtml(o.icon);b.title=o.title||"";b.setAttribute("aria-label",o.title||m.name);
      b.onclick=()=>safe(m.id,()=>o.onClick());$("hBtns").insertBefore(b,$("hSet"));reg(()=>b.remove());return b;
    },
    addSection(o){
      const s={mod:m.id,id:o.id,title:o.title,render:o.render};HOME_SECTIONS.push(s);
      reg(()=>{const i=HOME_SECTIONS.indexOf(s);if(i>=0)HOME_SECTIONS.splice(i,1);renderHomeSections()});
      if(document.body.classList.contains("inhome"))renderHomeSections();
    },
  };
  A.style={
    add(css){const s=document.createElement("style");s.dataset.mod=m.id;s.textContent=css;document.head.appendChild(s);reg(()=>s.remove());return s},
    setVars(v){const st=document.documentElement.style;for(const k in v){const prev=st.getPropertyValue(k);st.setProperty(k,v[k]);reg(()=>{if(prev)st.setProperty(k,prev);else st.removeProperty(k)})}},
  };
  A._fields=null;A._onSet=[];
  A.settings={
    define(def){A._fields=Array.isArray(def)?def:(def.fields||[]);A._setTitle=(def&&def.title)||m.name;if($("p-modset").classList.contains("on"))renderModSettings()},
    get(key){const f=(A._fields||[]).find(x=>x.key===key);return readSet(m.id,key,f)},
    set(key,val){const f=(A._fields||[]).find(x=>x.key===key);if(!writeSet(m.id,key,f,val))return false;fireSet(A,key,val);return true},
    onChange(fn){A._onSet.push(fn);reg(()=>{A._onSet=A._onSet.filter(x=>x!==fn)})},
  };
  A.generate=modGenerate;
  A.story={
    get:()=>CUR?clone(S.entries):[],
    turns:()=>CUR?S.entries.filter(e=>e.t==="user").length:0,
    add(t,text){need();snap();S.entries.push({t:t==="user"?"user":"ai",text:String(text)});render(true);save()},
    edit(i,text){need();const e=S.entries[i];if(!e)return;snap();e.text=String(text);if(e.variants)e.variants[e.vi]=e.text;render();save()},
    remove(i){need();if(!S.entries[i])return;snap();S.entries.splice(i,1);render();save()},
  };
  A.cards={
    list:()=>clone(S.cards),
    add(c){need();S.cards.push(Object.assign({title:"",type:"Other",keys:"",entry:"",hint:"",pinned:false},c));save();return S.cards.length-1},
    update(i,patch){need();if(S.cards[i]){Object.assign(S.cards[i],patch);save()}},
    remove(i){need();if(S.cards[i]){S.cards.splice(i,1);save()}},
  };
  A.session={
    info:()=>CUR&&CUR.kind==="sessions"?{id:CUR.id,name:CUR.meta.name,scenario:CUR.meta.scenarioName}:null,
    get:k=>["sys","persona","note","noteDepth"].includes(k)?S[k]:undefined,
    set(k,v){need();if(["sys","persona","note","noteDepth"].includes(k)){S[k]=v;save()}},
  };
  A.storage={
    get(k,def,scope){const bag=scope==="global"?(S.modGlobalData[m.id]||{}):((S.modData||{})[m.id]||{});return k in bag?bag[k]:def},
    set(k,v,scope){
      if(scope==="global"){(S.modGlobalData[m.id]=S.modGlobalData[m.id]||{})[k]=v}
      else{need();S.modData=S.modData||{};(S.modData[m.id]=S.modData[m.id]||{})[k]=v}
      save();
    },
  };
  return A;
}
const isSess=f=>!!(f&&f.scope==="session");
function readSet(id,key,f){
  const sess=isSess(f);
  const bag=sess?((S.modData||{})[id]||{}):((S.modSettings||{})[id]||{});
  const k=sess?"__s_"+key:key;
  return k in bag?bag[k]:(f?f.default:undefined);
}
function writeSet(id,key,f,val){
  if(isSess(f)){
    if(!CUR||CUR.kind!=="sessions")return false;
    S.modData=S.modData||{};(S.modData[id]=S.modData[id]||{})["__s_"+key]=val;
  }else{S.modSettings=S.modSettings||{};(S.modSettings[id]=S.modSettings[id]||{})[key]=val}
  save();return true;
}
function fireSet(A,key,val){
  const f=(A._fields||[]).find(x=>x.key===key);
  if(f&&f.onChange)safe(A.mod.id,()=>f.onChange(val));
  for(const fn of A._onSet.slice())safe(A.mod.id,()=>fn(key,val));
}
export function renderModSettings(){
  const box=$("modSetBox");box.innerHTML="";
  const list=Object.values(ACTIVE).filter(a=>a._fields&&a._fields.length);
  if(!list.length){
    box.innerHTML='<div class="hint">Здесь появятся настройки включённых модов, у которых они есть. Включи мод во вкладке «Моды».</div>';
    return;
  }
  const inSess=!!(CUR&&CUR.kind==="sessions");
  for(const A of list){
    const id=A.mod.id,card=document.createElement("div");card.className="msbox";card.id="ms-"+id;
    const h=document.createElement("h3");h.textContent=A._setTitle||A.mod.name;card.appendChild(h);
    for(const f of A._fields){
      const wrap=document.createElement("div");wrap.className="msf";
      const disabled=isSess(f)&&!inSess;
      if(disabled)wrap.classList.add("dis");
      const val=()=>readSet(id,f.key,f);
      const commit=v=>{if(writeSet(id,f.key,f,v))fireSet(A,f.key,v)};
      const lab=(txt,extra)=>{const l=document.createElement("label");l.className="l";l.innerHTML="<span>"+esc(txt||"")+"</span>"+(extra!==undefined?"<b>"+esc(extra)+"</b>":"");return l};
      const hint=()=>{if(f.hint||disabled){const d=document.createElement("div");d.className="hint";d.textContent=(disabled?"Доступно внутри сессии. ":"")+(f.hint||"");wrap.appendChild(d)}};
      const t=f.type||"text";
      if(t==="header"){const b=document.createElement("div");b.innerHTML="<b>"+esc(f.label||"")+"</b>";wrap.appendChild(b)}
      else if(t==="hint"){const d=document.createElement("div");d.className="hint";d.textContent=f.label||"";wrap.appendChild(d)}
      else if(t==="toggle"){
        const l=document.createElement("label");l.className="sw";const c=document.createElement("input");c.type="checkbox";c.checked=!!val();
        c.onchange=()=>commit(c.checked);l.appendChild(c);l.appendChild(document.createTextNode(" "+(f.label||f.key)));wrap.appendChild(l);hint();
      }else if(t==="slider"){
        const r=document.createElement("input");r.type="range";r.min=f.min!=null?f.min:0;r.max=f.max!=null?f.max:100;r.step=f.step||1;r.value=val();
        const l=lab(f.label||f.key,val());r.oninput=()=>{l.querySelector("b").textContent=r.value;commit(parseFloat(r.value))};
        wrap.appendChild(l);wrap.appendChild(r);hint();
      }else if(t==="number"){
        wrap.appendChild(lab(f.label||f.key));const i=document.createElement("input");i.type="number";i.value=val();if(f.min!=null)i.min=f.min;if(f.max!=null)i.max=f.max;if(f.step)i.step=f.step;
        i.oninput=()=>{const n=parseFloat(i.value);if(!isNaN(n))commit(n)};wrap.appendChild(i);hint();
      }else if(t==="select"){
        wrap.appendChild(lab(f.label||f.key));const s=document.createElement("select");
        (f.options||[]).forEach(o=>{const v=typeof o==="object"?o.value:o,tx=typeof o==="object"?(o.label||o.value):o;const op=document.createElement("option");op.value=v;op.textContent=tx;s.appendChild(op)});
        s.value=val();s.onchange=()=>commit(s.value);wrap.appendChild(s);hint();
      }else if(t==="color"){
        wrap.appendChild(lab(f.label||f.key));const i=document.createElement("input");i.type="color";i.value=val()||"#000000";i.oninput=()=>commit(i.value);wrap.appendChild(i);hint();
      }else if(t==="textarea"){
        wrap.appendChild(lab(f.label||f.key));const i=document.createElement("textarea");i.style.minHeight="110px";i.value=val()||"";i.oninput=()=>commit(i.value);wrap.appendChild(i);hint();
      }else if(t==="button"){
        const b=document.createElement("button");b.className="btn";b.style.width="100%";b.textContent=f.label||f.key;
        b.onclick=()=>{safe(id,()=>f.onClick&&f.onClick(A));renderModSettings()};wrap.appendChild(b);hint();
      }else{
        wrap.appendChild(lab(f.label||f.key));const i=document.createElement("input");i.type="text";i.value=val()||"";i.oninput=()=>commit(i.value);wrap.appendChild(i);hint();
      }
      card.appendChild(wrap);
    }
    box.appendChild(card);
  }
}

let APPLYING=Promise.resolve();
export function applyMods(){APPLYING=APPLYING.then(doApply).catch(e=>console.error(e));return APPLYING}
async function doApply(){
  if(ED)return;
  try{MODS=await jget("/api/mods")}catch(e){MODS=[]}
  const want=new Set([...(S.globalMods||[]),...(CUR&&CUR.kind==="sessions"?(S.mods||[]):[])].filter(id=>MODS.some(m=>m.id===id)));
  Object.keys(ACTIVE).forEach(id=>{if(!want.has(id))unloadMod(id)});
  for(const id of want)if(!ACTIVE[id])await loadMod(MODS.find(m=>m.id===id));
  if(CUR)render();
}

async function loadMod(man){
  if(man.sandbox){
    return loadSandboxMod(man);
  } else {
    console.error("[mod " + man.id + "] Заблокирован: нет флага 'sandbox' в manifest.json.");
    toast("Мод «" + man.name + "» заблокирован: он не имеет изоляции (нет флага sandbox).");
    return;
  }
}

export function renderHomeSections(){
  const wrap=document.querySelector(".hwrap");
  wrap.querySelectorAll(".msec").forEach(e=>e.remove());
  for(const s of HOME_SECTIONS){
    const h=document.createElement("h2");h.className="hsec msec";h.textContent=s.title||"";
    const d=document.createElement("div");d.className="msec";wrap.append(h,d);
    safe(s.mod,()=>s.render(d));
  }
}

function renderSandboxPerms(){
  const box = $("sandboxPermsBox");
  box.innerHTML = "";
  
  const sandboxMods = MODS.filter(m => m.sandbox);
  if(!sandboxMods.length){
    box.innerHTML = '<div class="hint">Нет модов в песочнице. Установите моды с флагом "sandbox: true".</div>';
    return;
  }

  for(const m of sandboxMods){
    const p = ensurePerms(m.id);
    const card = document.createElement("div");
    card.className = "msbox";
    
    const h = document.createElement("h3");
    h.textContent = m.name;
    card.appendChild(h);

    const intWrap = document.createElement("div"); intWrap.className = "msf";
    intWrap.innerHTML = `<label class="l"><span>Интервал запросов к ИИ</span></label>`;
    const sel = document.createElement("select");
    const vals = [30, 60, 300, 600, 1800, 3600];
    vals.forEach(v => {
      const o = document.createElement("option"); o.value = v; o.textContent = v + " сек"; sel.appendChild(o);
    });
    if(!vals.includes(p.gen.interval)){
      const o = document.createElement("option"); o.value = p.gen.interval; o.textContent = p.gen.interval + " сек"; sel.appendChild(o);
    }
    sel.value = p.gen.interval;
    sel.onchange = () => { p.gen.interval = parseInt(sel.value); save(); };
    intWrap.appendChild(sel);
    card.appendChild(intWrap);

    const unlimWrap = document.createElement("div"); unlimWrap.className = "msf";
    const l = document.createElement("label"); l.className = "sw";
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = p.gen.unlimited;
    cb.onchange = () => { p.gen.unlimited = cb.checked; save(); };
    l.appendChild(cb); l.appendChild(document.createTextNode(" Разрешить безлимитные запросы (игнорировать лимит токенов)"));
    unlimWrap.appendChild(l); card.appendChild(unlimWrap);

        // === Net rate-limit поля ===
    if(!p.netLimits) p.netLimits = { concurrency: 2, interval: 60000, maxInInterval: 30, timeout: 15000 };
    const nlWrap = document.createElement("div"); nlWrap.className = "msf";
    nlWrap.innerHTML = '<label class="l"><span>Лимиты сети (на мод)</span></label>';
    const nlFields = [
      ["concurrency", "Параллельных запросов", "number"],
      ["interval", "Окно, мс", "number"],
      ["maxInInterval", "Запросов за окно", "number"],
      ["timeout", "Таймаут, мс", "number"]
    ];
    for (const [k, lbl, ty] of nlFields) {
      const row = document.createElement("div"); row.className = "msf";
      const l = document.createElement("label"); l.className = "l";
      l.innerHTML = "<span>" + lbl + "</span>";
      const inp = document.createElement("input");
      inp.type = "number"; inp.min = "1"; inp.value = p.netLimits[k];
      inp.onchange = () => {
        const v = parseInt(inp.value);
        if (!isNaN(v) && v > 0) { p.netLimits[k] = v; save(); }
      };
      row.appendChild(l); row.appendChild(inp); nlWrap.appendChild(row);
    }
    card.appendChild(nlWrap);
    
    // Показ разрешённых сайтов
    if (p.net && p.net.length > 0) {
      const netWrap = document.createElement("div"); netWrap.className = "msf";
      netWrap.innerHTML = '<label class="l"><span>Разрешённые сайты</span></label>';
      const tags = document.createElement("div");
      p.net.forEach(host => { const t = document.createElement("span"); t.className = "perm"; t.textContent = host; tags.appendChild(t); });
      netWrap.appendChild(tags);
      card.appendChild(netWrap);
    }

    const btnWrap = document.createElement("div"); btnWrap.className = "msf";
    const btn = document.createElement("button"); btn.className = "btn"; btn.style.width = "100%"; btn.textContent = "Сбросить разрешения и счётчики";
    btn.onclick = () => { delete PERMS[m.id]; delete GEN_USE[m.id]; save(); renderSandboxPerms(); toast("Разрешения сброшены"); };
    btnWrap.appendChild(btn); card.appendChild(btnWrap);

    box.appendChild(card);
  }
}

async function renderModsTab(){
  try{MODS=await jget("/api/mods")}catch(e){MODS=[]}
  renderModList($("modList"),"live");
}
export function renderModList(box,kind){
  const inSession=!!(CUR&&CUR.kind==="sessions");
  if(!MODS.length){box.innerHTML='<div class="hint" style="margin-top:12px">Модов пока нет. Нажми «+» и выбери файлы мода.</div>';return}
  box.innerHTML=MODS.map(m=>{
    const g=(S.globalMods||[]).includes(m.id),s=(S.mods||[]).includes(m.id);
    let t="";
    if(kind==="live")t='<label class="sw"><input type="checkbox" data-g="'+m.id+'"'+(g?" checked":"")+'> Включить везде</label>'+(inSession?'<label class="sw"><input type="checkbox" data-s="'+m.id+'"'+(s?" checked":"")+'> Включить в этой сессии</label>':"");
    else t='<label class="sw"><input type="checkbox" data-s="'+m.id+'"'+(s?" checked":"")+'> Включить</label>';
    return '<div class="card modcard"><b>'+esc(m.name)+'</b> <span class="hint">'+esc((m.version?"v"+m.version:"")+(m.author?" · "+m.author:""))+'</span><div class="hint">'+esc(m.description)+'</div>'+
      (m.permissions.length?'<div>'+m.permissions.map(p=>'<span class="perm">'+esc(p)+'</span>').join("")+'</div>':"")+t+
      (kind==="live"&&ACTIVE[m.id]&&ACTIVE[m.id]._fields&&ACTIVE[m.id]._fields.length?'<button class="btn" data-set="'+m.id+'" style="width:100%;margin-top:6px">Настройки мода</button>':"")+(kind==="live"?'<button class="btn" data-del="'+m.id+'" style="width:100%;margin-top:6px">Удалить мод</button>':"")+'</div>';
  }).join("");
}
const toggleIn=(arr,id,on)=>{const a=(arr||[]).filter(x=>x!==id);if(on)a.push(id);return a};
$("modList").addEventListener("change",e=>{
  const t=e.target;
  if(t.dataset.g)S.globalMods=toggleIn(S.globalMods,t.dataset.g,t.checked);
  else if(t.dataset.s)S.mods=toggleIn(S.mods,t.dataset.s,t.checked);
  else return;
  save();applyMods();
});
$("edModList").addEventListener("change",e=>{const t=e.target;if(t.dataset.s)S.mods=toggleIn(S.mods,t.dataset.s,t.checked)});
$("modList").addEventListener("click",async e=>{
  const sid=e.target.dataset.set;
  if(sid){showTab("modset");const c=$("ms-"+sid);if(c)c.scrollIntoView({block:"start"});return}
  const id=e.target.dataset.del;if(!id)return;
  if(!confirm("Удалить мод «"+id+"» с диска?"))return;
  await api("/api/mods/"+id,{method:"DELETE"});
  S.globalMods=toggleIn(S.globalMods,id,false);S.mods=toggleIn(S.mods,id,false);save();
  await applyMods();renderModsTab();
});
const pickMod=()=>$("modFile").click();
$("tabPlus").onclick=pickMod;$("modAdd").onclick=pickMod;
$("modFile").onchange=async e=>{
  const files=[...e.target.files];e.target.value="";if(!files.length)return;
  try{
    const payload=[];for(const f of files)payload.push({name:f.name,content:await f.text()});
    const r=await fetch("/api/mods/install",{method:"POST",body:JSON.stringify({files:payload})});
    const txt=await r.text();if(!r.ok)throw new Error(txt);
    const info=JSON.parse(txt);
    if(CUR&&CUR.kind==="sessions")S.mods=toggleIn(S.mods,info.id,true);else S.globalMods=toggleIn(S.globalMods,info.id,true);
    save();
    if(ACTIVE[info.id])unloadMod(info.id);
    await applyMods();
    if($("menu").classList.contains("on"))showTab("mods");
    toast("Мод установлен и включён: "+info.name);
  }catch(err){toast("Не удалось установить мод: "+err.message)}
};
window.addEventListener("beforeunload",e=>{
  if(ED){e.preventDefault();e.returnValue=""}
});

// === Универсальная очередь разрешений (gen + net) ===
const permQueue = [];

function showNextPerm(){
  const item = permQueue[0];
  if (!item) {
    $("mGenPerm").classList.remove("on");
    if (!document.querySelector(".modal.on")) document.body.style.overflow = "";
    return;
  }

  if (item.type === "gen") {
    const p = ensurePerms(item.modId);
    $("gpTitle").textContent = "Мод «" + item.modId + "» просит разрешение";
    $("gpBody").textContent = "Запрос к ИИ: примерно " + item.tokens + " токенов. Интервал: " + p.gen.interval + " сек. " + (p.gen.unlimited ? "Безлимит уже разрешён." : "Лимит: 10k токенов за интервал.");
    $("gpAlways").checked = false;
    $("gpAlways").parentElement.style.display = "";
  } else if (item.type === "net") {
    const { modId, hostname, manifestList, allDomains } = item;
    const isDeclared = (manifestList || []).includes(hostname) || (manifestList || []).includes("*");
    $("gpTitle").textContent = "Мод «" + modId + "» просит доступ в сеть";
    $("gpBody").innerHTML =
      '<div style="display:inline-flex;align-items:center;gap:6px;background:rgba(229,138,138,.15);border:1px solid rgba(229,138,138,.5);border-radius:20px;padding:4px 12px;margin-bottom:12px;font-size:12px;font-weight:600;color:#e58a8a;letter-spacing:.03em">🌐 ТРЕБУЕТСЯ ДОСТУП В ИНТЕРНЕТ</div>' +
      '<div style="margin-bottom:12px;line-height:1.5">Через интернет мод может отправлять и получать данные. Он <b>не имеет</b> доступа к вашему API-ключу, но может передать другим сайтам содержимое истории, карточек и другой информации о сессии.</div>' +
      (isDeclared ? "" : '<div style="background:rgba(229,138,138,.12);border:1px solid #e58a8a;border-radius:8px;padding:10px;margin-bottom:12px;font-size:13px;line-height:1.4">⚠ Домен <b>' + esc(hostname) + '</b> <u>не заявлен</u> в манифесте. Это подозрительно.</div>') +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><div style="font-size:13px;color:var(--dim)">Запрашиваемые сайты (' + allDomains.length + '):</div><button id="gpCopy" type="button" style="background:var(--btn);border:1px solid var(--line);border-radius:6px;color:var(--fg);padding:4px 10px;font-size:12px;cursor:pointer;display:flex;align-items:center;gap:4px">📋 Скопировать</button></div>' +
      (item.hasWildcard ? '<div style="margin-bottom:8px;font-size:13px">Мод просит доступ к <b>любым</b> сайтам (в манифесте указан <code>*</code>).</div>' : "") +
      '<ul style="margin:0 0 12px 0;padding:10px 10px 10px 28px;line-height:1.6;background:#121212;border-radius:8px;border:1px solid var(--line);font-size:14px">' +
        allDomains.map(d => '<li><b>' + esc(d) + '</b>' + (d === hostname ? ' <span style="color:var(--dim);font-size:12px">— текущий</span>' : '') + '</li>').join("") +
      '</ul>' +
      '<div style="font-size:12px;color:var(--dim);line-height:1.5;margin-bottom:4px">💡 Нажмите «Скопировать» и вставьте в любой ИИ с запросом: «объясни, что за сайты и безопасны ли они». Если не узнаёте хотя бы один — откажите.</div>';
    $("gpAlways").checked = false;
    $("gpAlways").parentElement.style.display = "none";
    const copyBtn = $("gpCopy");
    if (copyBtn) {
      copyBtn.onclick = async () => {
        const text = "Проверь эти сайты — безопасны ли они, что за сервисы и не мошеннические ли они:\n\n" + allDomains.map(d => "- " + d).join("\n") + "\n\n(Ответь кратко: что за сайты и есть ли среди них подозрительные)";
        let ok = false;
        try { await navigator.clipboard.writeText(text); ok = true; }
        catch(e) {
          try { const ta = document.createElement("textarea"); ta.value = text; ta.style.position = "fixed"; ta.style.left = "-9999px"; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); document.body.removeChild(ta); ok = true; } catch(e2) {}
        }
        copyBtn.innerHTML = ok ? "✅ Скопировано!" : "❌ Не удалось";
        setTimeout(() => { if(copyBtn) copyBtn.innerHTML = "📋 Скопировать"; }, 2000);
      };
    }
  } else if (item.type === "sys") {
    const { modId, profile, title, fields } = item;
    $("gpTitle").textContent = "Мод «" + modId + "» просит системный профиль";
    $("gpBody").innerHTML =
      '<div style="display:inline-flex;align-items:center;gap:6px;background:rgba(229,138,138,.15);border:1px solid rgba(229,138,138,.5);border-radius:20px;padding:4px 12px;margin-bottom:12px;font-size:12px;font-weight:600;color:#e58a8a;letter-spacing:.03em">🔐 СИСТЕМНЫЙ ПРОФИЛЬ</div>' +
      '<div style="margin-bottom:12px;line-height:1.5">Мод просит создать профиль для <b>своей</b> модели (не той, что вы выбрали в основном подключении).</div>' +
      '<div style="background:#121212;border-radius:8px;border:1px solid var(--line);padding:10px;margin-bottom:12px">' +
        '<div style="font-size:13px;color:var(--dim);margin-bottom:4px">Профиль: <b style="color:var(--fg)">' + esc(profile) + '</b></div>' +
        '<div style="font-size:13px;color:var(--dim);margin-bottom:6px">Название: <b style="color:var(--fg)">' + esc(title) + '</b></div>' +
        '<div style="font-size:13px;color:var(--dim);margin-bottom:4px">Поля:</div>' +
        '<ul style="margin:0;padding-left:20px;font-size:13px;line-height:1.6">' +
          fields.map(f => '<li><b>' + esc(f.label) + '</b>' + (f.type === "password" ? ' <span style="color:#e58a8a">(секрет)</span>' : '') + '</li>').join("") +
        '</ul>' +
      '</div>' +
      '<div style="background:rgba(229,138,138,.12);border:1px solid #e58a8a;border-radius:8px;padding:10px;font-size:13px;line-height:1.4;margin-bottom:12px">' +
        '⚠ <b>Секреты</b> (API-ключи) сохраняются в вашем браузере. Мод <b>не сможет их прочитать</b> — только использовать через App.generate({profile}). Если не доверяете моду — не разрешайте.' +
      '</div>' +
      '<div style="font-size:12px;color:var(--dim);line-height:1.5">После разрешения поля появятся в меню «Системные настройки модов». Заполните их там — мод сам не сможет ввести секреты.</div>';
    $("gpAlways").checked = false;
    $("gpAlways").parentElement.style.display = "none";
  }
  $("mGenPerm").classList.add("on");
  document.body.style.overflow = "hidden";
}

let _permLock = 0;

function resolvePerm(allowed){
  if (Date.now() - _permLock < 250) return;
  _permLock = Date.now();
  const item = permQueue.shift();
  if (item) {
    if (item.type === "gen") {
      const p = ensurePerms(item.modId);
      if (allowed) {
        if ($("gpAlways").checked) p.gen.unlimited = true;
        else GEN_USE[item.modId] = { tokens:0, requests:0, resetAt: Date.now() + p.gen.interval * 1000 };
      } else {
        p.blockedUntil = Date.now() + p.gen.interval * 1000;
      }
      item.resolve(allowed);
    } else if (item.type === "net") {
      const p = ensurePerms(item.modId);
      if (allowed) {
        for (const d of item.allDomains) grantNet(item.modId, d);
        p.netDeclared = true;
      } else {
        p.netBlockedUntil = Date.now() + 60000;
      }
      item.resolve(allowed);
    }
     else if (item.type === "sys") {
      if (allowed) {
        state.S.modSettings = state.S.modSettings || {};
        state.S.modSettings[item.modId] = state.S.modSettings[item.modId] || {};
        const values = Object.create(null);
        for (const f of item.fields) if (f.default !== undefined) values[f.key] = f.default;        state.S.modSettings[item.modId]["__sys_" + item.profile] = {
          title: item.title,
          fields: item.fields,
          values
        };
      } else {
        const p = ensurePerms(item.modId);
        p.sysBlockedUntil = Date.now() + 60000;
      }
      item.resolve(allowed);
    }
    save();
  }
  if (permQueue.length) showNextPerm();
  else {
    $("mGenPerm").classList.remove("on");
    if (!document.querySelector(".modal.on")) document.body.style.overflow = "";
  }
}

$("gpAllow").onclick = () => resolvePerm(true);
$("gpDeny").onclick = () => resolvePerm(false);

export function requestGenPerm(modId, tokens) {
  return new Promise((resolve) => {
    permQueue.push({ type: "gen", modId, tokens, resolve });
    if (permQueue.length === 1) showNextPerm();
  });
}

export function requestNetPerm(modId, hostname, manifestList) {
  return new Promise((resolve) => {
    const list = manifestList || [];
    const hasWildcard = list.includes("*");
    const allDomains = hasWildcard
      ? [hostname]
      : Array.from(new Set([...list, hostname])).sort();
    permQueue.push({ type: "net", modId, hostname, manifestList: list, allDomains, hasWildcard, resolve });
    if (permQueue.length === 1) showNextPerm();
  });
}

export function requestSysPerm(modId, profile, title, fields) {
  return new Promise((resolve) => {
    permQueue.push({ type: "sys", modId, profile, title, fields, resolve });
    if (permQueue.length === 1) showNextPerm();
  });
}

export function renderSysModSettings(){
  const box = $("sysModSetBox");
  if(!box) return;
  box.innerHTML = "";

  const parentHeader = document.createElement("div");
  parentHeader.style.cssText = "padding:10px 12px;background:rgba(229,138,138,.08);border:1px solid rgba(229,138,138,.35);border-radius:8px;margin-bottom:14px;font-size:12px;line-height:1.55;color:#e9c9c9";
  parentHeader.innerHTML = "🔐 <b>Системные профили моделей</b> — созданы модами. Мод <b>не может прочитать</b> эти значения: он лишь просит программу сделать запрос по этому профилю. Адрес API (base) задаёте вы — ключ уйдёт именно туда. Заполняйте только для тех модов, которым доверяете.";
  box.appendChild(parentHeader);

  let hasAny = false;
  const settings = state.S.modSettings || {};
  for (const modId in settings) {
    const bag = settings[modId];
    if (!bag) continue;
    for (const k in bag) {
      if (!k.startsWith("__sys_")) continue;
      hasAny = true;
      const profile = k.slice(6);
      const p = bag[k];
      const A = ACTIVE[modId];
      const modName = A && A.mod ? A.mod.name : modId;

      const card = document.createElement("div");
      card.className = "msbox";
      card.id = "sysms-" + modId + "-" + profile;

      const h = document.createElement("h3");
      h.innerHTML = esc(modName) + ' → ' + esc(p.title) + ' <span style="font-size:11px;color:var(--dim);font-weight:400;letter-spacing:.03em">· мод</span>';
      card.appendChild(h);

      for (const f of p.fields) {
        const wrap = document.createElement("div");
        wrap.className = "msf";

        const label = document.createElement("label");
        label.className = "l";
        label.innerHTML = "<span>" + esc(f.label) + (f.type === "password" ? ' <span style="color:#e58a8a">· секрет</span>' : '') + "</span>";
        wrap.appendChild(label);

        if (f.type === "password") {
          const i = document.createElement("input");
          i.type = "password";
          i.value = p.values[f.key] || "";
          i.placeholder = "не задано";
          i.autocomplete = "new-password";
          i.oninput = () => { p.values[f.key] = i.value; save(); };
          wrap.appendChild(i);

          const showBtn = document.createElement("button");
          showBtn.className = "btn";
          showBtn.style.cssText = "width:100%;margin-top:6px;font-size:12px";
          showBtn.textContent = "👁 Показать / скрыть";
          showBtn.onclick = () => { i.type = i.type === "password" ? "text" : "password"; };
          wrap.appendChild(showBtn);
        } else if (f.type === "select" && Array.isArray(f.options)) {
          const s = document.createElement("select");
          f.options.forEach(o => {
            const v = typeof o === "object" ? o.value : o;
            const tx = typeof o === "object" ? (o.label || o.value) : o;
            const op = document.createElement("option"); op.value = v; op.textContent = tx; s.appendChild(op);
          });
          s.value = p.values[f.key] || f.default || "";
          s.onchange = () => { p.values[f.key] = s.value; save(); };
          wrap.appendChild(s);
        } else if (f.type === "toggle") {
          const l = document.createElement("label");
          l.className = "sw";
          const c = document.createElement("input");
          c.type = "checkbox";
          c.checked = !!p.values[f.key];
          c.onchange = () => { p.values[f.key] = c.checked; save(); };
          l.appendChild(c);
          wrap.appendChild(l);
        } else {
          const i = document.createElement("input");
          i.type = "text";
          i.value = p.values[f.key] || "";
          i.placeholder = f.default || "";
          i.oninput = () => { p.values[f.key] = i.value; save(); };
          wrap.appendChild(i);
        }

        if (f.hint) {
          const hd = document.createElement("div");
          hd.className = "hint";
          hd.textContent = f.hint;
          wrap.appendChild(hd);
        }
        if (f.key === "base" || f.key === "base_url" || f.key === "url") {
          const hd = document.createElement("div");
          hd.className = "hint";
          hd.style.color = "#e58a8a";
          hd.textContent = "Ключ будет отправлен на этот адрес. Проверьте, что это сайт, которому вы доверяете.";
          wrap.appendChild(hd);
        }
        card.appendChild(wrap);
      }

      const btnWrap = document.createElement("div");
      btnWrap.className = "msf";
      const btn = document.createElement("button");
      btn.className = "btn";
      btn.style.cssText = "width:100%;color:#e58a8a";
      btn.textContent = "Удалить профиль";
      btn.onclick = () => {
        if (!confirm("Удалить профиль «" + p.title + "» мода " + modName + "?")) return;
        delete bag[k];
        save();
        renderSysModSettings();
        toast("Профиль удалён");
      };
      btnWrap.appendChild(btn);
      card.appendChild(btnWrap);

      box.appendChild(card);
    }
  }

  if (!hasAny) {
    const empty = document.createElement("div");
    empty.className = "hint";
    empty.textContent = "Здесь появятся системные профили моделей, созданные модами. Если мод попросит создать профиль — вы увидите его здесь.";
    box.appendChild(empty);
  }
}

load();