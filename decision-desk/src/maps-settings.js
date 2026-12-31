'use strict';
// Both mods use one set of choices. View changes apply on the next open.
// A source change has to wait until the game's next launch, before any
// election provider registers its offices and prepares the ballot.
const views=['opening','specialOpening'];
function choices(state,mods){
 const list=[];
 if(mods['election-big-board']){
  const alt=state.classic?'Game view':'Better Maps';
  list.push(['opening','Election night','Big Board',alt]);
  if(!state.classic||mods['ontari-special-elections'])list.push(['specialOpening','Special elections','Big Board',alt]);
 }
 if(state.classic)return list;
 if(mods['decision-desk']){
  list.push(['count','Reporting and projections','Decision Desk'],['house','House districts','Decision Desk']);
 }
 if(state.adapted){
  if(mods['ontari-statewide-executive'])list.push(['statewide','Statewide offices','Baconator']);
  if(mods['ontari-staggered-primaries'])list.push(['calendar','Primaries and runoffs','Baconator']);
  if(mods['ontari-special-elections'])list.push(['specials','Special election results','Baconator']);
 }
 return list;
}
const css=`
:host{--ink:#112344;--muted:#405371;--paper:#f6f8fb;--header:#e5eaf0;--line:#cbd3dd;--field:#fff;--hover:#e2effe;--choice:#173c71;--edge:#b4c1d1;--focus:#0865c2;--cap:#192f51;--accent:#ffc72a;display:block;color:var(--ink);background:var(--paper);font:500 17px/1.15 BBCond,"Segoe UI",Arial,sans-serif;color-scheme:light;text-align:left}
:host([data-dark]){--ink:#f1f5ff;--muted:#becce0;--paper:#182439;--header:#213553;--line:#354863;--field:#22324b;--hover:#304867;--choice:#105698;--edge:#536783;--focus:#ffdb64;--cap:#0d182b;color-scheme:dark}
*{box-sizing:border-box}
section{display:flex;flex-direction:column;max-height:94vh}
header,footer,.row{display:flex;align-items:center;gap:12px}
header{padding:15px 20px;background:linear-gradient(var(--field),var(--header));border-bottom:1px solid var(--edge)}
header svg{width:45px;flex:none;display:block}
:host([data-dark]) header svg path:first-child{fill:#f2f7ff}
h1,h2{margin:0;text-transform:uppercase}
h1{font:400 32px/1.18 BBTitle,Impact,"Arial Narrow",sans-serif;letter-spacing:.2px}
h2{background:var(--cap);color:white;font:800 15px/1.2 BBCond,"Segoe UI",Arial,sans-serif;letter-spacing:1px;padding:7px 22px}
main{overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;min-height:0}
.row{margin:0 22px;padding:10px 0;justify-content:space-between;font-weight:700}
.row+.row{border-top:1px solid var(--line)}
button{font:700 16px/1.2 BBCond,"Segoe UI",Arial,sans-serif;cursor:pointer;border:1px solid var(--edge);color:var(--ink);background:var(--field);padding:9px 15px;border-radius:3px}
button:hover{background:var(--hover)}
button:focus-visible{outline:3px solid var(--focus);outline-offset:2px;z-index:1}
.close{margin-left:auto;border:0;background:none;font:400 28px/1 Arial,sans-serif;min-width:36px;padding:3px;color:var(--muted)}
.pair{display:grid;grid-template-columns:1fr 1fr;flex:0 0 52%;border-radius:3px;max-width:100%}
.pair button{position:relative;padding:9px 5px;color:var(--muted)}
.pair button:first-child{border-radius:3px 0 0 3px}
.pair button:last-child{border-radius:0 3px 3px 0}
.pair button[aria-pressed=true]{color:white;background:var(--choice);border-color:var(--choice)}
.pair button[aria-pressed=true]::before{content:"";display:inline-block;border:solid var(--accent);border-width:0 2.5px 2.5px 0;width:5px;height:10px;transform:rotate(45deg);margin-right:10px;vertical-align:2px}
footer{padding:14px 22px;background:var(--header);border-top:1px solid var(--line);gap:9px}
.defaults{margin-right:auto;background:none;border:0;padding-inline:2px;color:var(--muted)}
.apply{background:linear-gradient(#ffdc64,#ffbc1b);border-color:#ce9409;color:#161e2d;min-width:100px}
.apply:hover{background:#ffe267}
.note{margin:0;padding:9px 22px;font-size:15px;color:var(--muted);border-top:1px solid var(--line)}
.note:empty{display:none}
@media(max-height:690px){header,footer{padding-block:9px}.row{padding-block:6px}h1{font-size:28px}.pair button{padding-block:7px}}
@media(max-width:635px){header,.row,footer{gap:7px}h1{font-size:26px}header svg{width:36px}.row{margin-inline:14px}.pair{flex-basis:56%}.pair button{font-size:15px}header,h2,.note,footer{padding-inline:14px}}
@media(max-width:540px){.row{align-items:stretch;flex-direction:column}.pair{flex-basis:auto}header svg{display:none}.apply{min-width:74px}h1{font-size:23px}button{padding-inline:11px}}
@media(max-height:560px){
 header,footer{padding-block:5px}header svg{width:36px}h1{font-size:24px}
 h2{padding-block:5px}.row{padding-block:4px}.pair button{padding-block:5px}
 .note{padding-block:5px}
}
`;
const dark=()=>/dark/i.test(document.getElementById('cssLink')?.getAttribute('href')||'');
function install(state,store,read,mods){
 const available=choices(state,mods);
 if(!available.length)return;
 const changed=source=>available.some(([key])=>!views.includes(key)&&(source[key]==='maps')!==(state.settings[key]==='maps'));
 let panel=null;
 const create=(tag,label,cls)=>{
  const node=document.createElement(tag);
  if(label)node.textContent=label;
  if(cls)node.className=cls;
  return node;
 };
 function show(){
  if(panel?.isConnected)return;
  state.fonts?.();
  const dialog=panel=create('dialog');
  dialog.id='tpp-election-coverage';
  dialog.setAttribute('aria-label','Election coverage');
  const container=create('div'),root=container.attachShadow({mode:'open'});
  dialog.style.cssText='padding:0;border:0;border-radius:4px;margin:auto;width:min(676px,94vw);max-width:94vw;background:transparent;max-height:94vh;box-shadow:0 16px 65px #06142770;overflow:hidden;z-index:2147483647';
  const shade=create('style','#tpp-election-coverage::backdrop{background:rgb(5 13 32 / 58%)}');
  dialog.append(shade,container);
  container.toggleAttribute('data-dark',dark());
  const draft=read(),buttons=new Map();
  const section=create('section'),head=create('header'),main=create('main'),foot=create('footer');
  const note=create('div',null,'note');
  note.setAttribute('role','status');
  const button=(title,fn,cls)=>{
   const node=create('button',title,cls);node.type='button';node.addEventListener('click',fn);return node;
  };
  const detach=()=>{dialog.remove();if(panel===dialog)panel=null};
  const exit=()=>{dialog.close();detach()};
  const close=button('×',exit,'close');close.setAttribute('aria-label','Close');
  if(state.flag)head.append(state.flag());
  head.append(create('h1','Election coverage'),close);
  function refresh(){
   for(const [key,pair]of buttons)pair.forEach((el,i)=>el.setAttribute('aria-pressed',String((draft[key]==='maps')===(i===1))));
   note.textContent=changed(draft)?'Restart TPP to apply rule and reporting changes.':'';
  }
  let group;
  for(const [key,title,native,maps='Better Maps'] of available){
   const label=views.includes(key)?'Open with':'Rules and results';
   if(label!==group){main.append(create('h2',label));group=label}
   const row=create('div',null,'row'),pair=create('div',null,'pair');
   pair.setAttribute('role','group');pair.setAttribute('aria-label',title);
   const controls=[native,maps].map((text,i)=>{
    const control=button(text,()=>{draft[key]=i?'maps':'native';refresh()});
    control.dataset.preference=key;control.dataset.provider=i?'maps':'native';
    pair.append(control);return control;
   });
   buttons.set(key,controls);
   row.append(create('span',title),pair);main.append(row);
  }
  const save=button('Save',()=>{
   try{localStorage.setItem(store,JSON.stringify(draft))}catch{note.textContent='Could not save these settings.';return}
   for(const key of views)if(buttons.has(key))state.settings[key]=draft[key];
   update();exit();
  },'apply');
  foot.append(button('Defaults',()=>{for(const key of buttons.keys())draft[key]='native';refresh()},'defaults'),button('Cancel',exit),save);
  section.append(head,main,note,foot);
  root.append(create('style',css),section);
  refresh();
  dialog.addEventListener('close',detach,{once:true});
  dialog.addEventListener('click',e=>{if(e.target===dialog)exit()});
  document.body.append(dialog);dialog.showModal();
  root.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
 }
 state.show=show;
 function update(){
  panel?.lastElementChild?.toggleAttribute('data-dark',dark());
  const row=document.getElementById('tpp-coverage-option');
  if(!row)return;
  row.style.color=dark()?'#f6f7fa':'#141922';
  const status=row.querySelector('#tpp-coverage-status');
  status.textContent=changed(read())?'Restart required':'';
  status.hidden=!status.textContent;
 }
 const tabs=state.classic?null:require('./maps-tabs').watch();
 function append(){
  tabs?.();
  const paper=document.getElementById('optionsPaper');
  if(!paper||document.getElementById('tpp-coverage-option'))return;
  const anchor=paper.querySelector('#bm-candidate-colours-option,#bm-voting-ballot-option')||paper.querySelector('#optENPromptOp1')?.closest('.optionInnerDiv')||paper.querySelector('.optionInnerDiv');
  if(!anchor)return;
  const row=create('div',null,'optionInnerDiv bm-election-night-theme-option');
  row.id='tpp-coverage-option';
  const title=create('div','Election coverage','bm-election-night-theme-title');
  title.style.fontWeight='bold';
  const btn=create('button','Edit','optionInactiveB');
  btn.setAttribute('aria-label','Edit election coverage');btn.type='button';btn.onclick=show;
  const area=create('div',null,'bm-election-night-theme-buttons'),status=create('span');
  status.id='tpp-coverage-status';status.style.fontSize='0.8em';
  area.append(btn,status);row.append(title,area);
  anchor.after(row);update();
 }
 const theme=document.getElementById('cssLink');
 if(theme)new MutationObserver(update).observe(theme,{attributes:true,attributeFilter:['href']});
 // TPP recreates Options on each visit, including at the main menu.
 new MutationObserver(append).observe(document.body,{childList:true});
 append();
}
module.exports={install,choices};
