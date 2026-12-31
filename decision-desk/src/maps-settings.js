'use strict';
// A single dialog shared by both mods. Changing providers after TPP
// generates a slate can duplicate a contest, so apply changes on restart.
const choices=[
 ['opening','Opening screen','Big Board','election-big-board'],
 ['count','Timing and projections','Decision Desk','decision-desk'],
 ['house','House tab','Campaign districts','decision-desk'],
 ['statewide','Statewide offices','Baconator','ontari-statewide-executive'],
 ['calendar','Primary calendar','Baconator','ontari-staggered-primaries'],
 ['specials','Special election coverage','Baconator','ontari-special-elections']
];
function install(state,store,read,mods){
 const available=choices.filter(([key,,,id])=>mods[id]&&
  (!['statewide','calendar','specials'].includes(key)||state.adapted));
 if(!available.length)return;
 let panel=null;
 const create=(tag,label,cls)=>{
  const node=document.createElement(tag);
  if(label)node.textContent=label;
  if(cls)node.className=cls;
  return node;
 };
 function show(){
  if(panel?.isConnected)return;
  const dialog=panel=create('dialog');
  dialog.id='tpp-election-coverage';
  dialog.setAttribute('aria-label','Election coverage');
  const container=create('div'),root=container.attachShadow({mode:'open'});
  dialog.style.cssText='padding:0;border:0;border-radius:9px;width:min(632px,94vw);background:transparent;max-height:94vh;box-shadow:0 14px 62px #08132965;overflow:auto;z-index:2147483647';
  const shade=create('style','#tpp-election-coverage::backdrop{background:rgb(9 16 28 / 50%)}');
  dialog.append(shade,container);
  const dark=/dark/i.test(document.getElementById('cssLink')?.getAttribute('href')||'');
  const style=create('style',`
  :host{display:block;background:${dark?'#20242b':'#f9f8f4'};color:${dark?'#f6f7f9':'#191b1f'};font:15px/1.33 Arial,sans-serif}
  *{box-sizing:border-box}
  section{padding:21px 24px}
  header,footer,.row{display:flex;align-items:center;gap:10px}
  header{margin-bottom:12px;justify-content:space-between}
  h2{font:bold 26px/1.1 Georgia,serif;margin:0}
  button{color:inherit;border:1px solid #898f9675;background:none;border-radius:5px;font:600 14px Arial,sans-serif;cursor:pointer;padding:9px 13px}
  button:focus-visible{outline:3px solid #da9326;outline-offset:2px}
  button:hover{background:#71798521}
  .row{border-top:1px solid #8387904a;padding:12px 0;justify-content:space-between;font-weight:bold}
  .pair{display:grid;grid-template-columns:1fr 1fr;width:300px;max-width:100%}
  .pair button{padding:9px 4px;font-size:14px}
  .pair button:first-child{border-radius:5px 0 0 5px}
  .pair button:last-child{border-radius:0 5px 5px 0}
  button[aria-pressed=true],.apply{background:${dark?'#e5e9ef':'#1f2939'};color:${dark?'#1d2430':'white'};border-color:transparent}
  .close{font-size:22px;line-height:1;padding:3px 8px;border:0}
  .note{border-top:1px solid #8387904a;padding-top:12px;font-size:14px;color:${dark?'#c0c8d2':'#4a5262'}}
  footer{margin-top:19px}
  footer button:first-child{margin-right:auto}
  @media(max-height:600px){section{padding:12px 18px}.row{padding:6px 0}header{margin-bottom:6px}footer{margin-top:10px}button{padding:7px 10px}.note{font-size:13px;padding-top:7px}}
  @media(max-width:570px){section{padding:16px}.row{align-items:flex-start;flex-direction:column;gap:6px}.pair{width:100%}}
  `);
  const draft=read(),buttons=new Map();
  const section=create('section'),head=create('header'),foot=create('footer');
  const note=create('div',null,'note');
  note.setAttribute('role','status');
  const button=(title,fn,cls)=>{
   const node=create('button',title,cls);node.type='button';node.addEventListener('click',fn);return node;
  };
  const detach=()=>{dialog.remove();if(panel===dialog)panel=null};
  const exit=()=>{dialog.close();detach()};
  const close=button('×',exit,'close');close.setAttribute('aria-label','Close');
  head.append(create('h2','Election coverage'),close);
  section.append(head);
  function refresh(){
   for(const [key,pair]of buttons)pair.forEach((el,i)=>el.setAttribute('aria-pressed',String((draft[key]==='maps')===(i===1))));
   const hints=[];
   if(buttons.has('statewide')&&draft.statewide==='maps')hints.push('Better Maps uses its own statewide offices and roster.');
   if(buttons.has('calendar')&&draft.calendar==='maps')hints.push('Better Maps uses standard primary dates and its own runoff rules.');
   if(buttons.has('opening')&&draft.opening==='maps')hints.push('Press B to open Big Board manually.');
   note.textContent=[...hints,'Restart TPP to apply changes.'].join(' ');
  }
  for(const [key,title,native] of available){
   const row=create('div',null,'row'),pair=create('div',null,'pair');
   pair.setAttribute('role','group');pair.setAttribute('aria-label',title);
   const controls=[native,'Better Maps'].map((text,i)=>{
    const control=button(text,()=>{draft[key]=i?'maps':'native';refresh()});
    control.dataset.preference=key;control.dataset.provider=i?'maps':'native';
    pair.append(control);return control;
   });
   buttons.set(key,controls);
   row.append(create('span',title),pair);section.append(row);
  }
  const save=button('Save',()=>{
   try{localStorage.setItem(store,JSON.stringify(draft))}catch{note.textContent='Could not save these settings.';return}
   update();exit();
  },'apply');
  foot.append(button('Defaults',()=>{for(const key of buttons.keys())draft[key]='native';refresh()}),button('Cancel',exit),save);
  section.append(note,foot);
  root.append(style,section);
  refresh();
  dialog.addEventListener('close',detach,{once:true});
  dialog.addEventListener('click',e=>{if(e.target===dialog)exit()});
  document.body.append(dialog);dialog.showModal();
  buttons.values().next().value[0].focus({preventScroll:true});
 }
 state.show=show;
 const update=()=>{
  const status=document.getElementById('tpp-coverage-status');
  if(!status)return;
  const next=read();
  status.textContent=available.some(([k])=>(next[k]==='maps')!==(state.settings[k]==='maps'))?'Restart required':'';
 };
 function append(){
  const paper=document.getElementById('optionsPaper');
  if(!paper||document.getElementById('tpp-coverage-option'))return;
  const anchor=paper.querySelector('#bm-candidate-colours-option,#bm-voting-ballot-option')||paper.querySelector('.optionInnerDiv');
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
 // TPP recreates the options pane both in campaigns and at the main menu.
 const observer=new MutationObserver(append);
 observer.observe(document.body,{childList:true});
 append();
}
module.exports={install};
