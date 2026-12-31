'use strict';
// 0.6.0 puts the game tabs, additional offices and playback controls
// on one fixed-height line. Keep the original buttons and textContent:
// TPP, Better Maps and Baconator all use them to identify the active race.
const shortNames=new Map([
 ['U.S. Senate Special','Senate Special'],['U.S. House Special','House Special'],
 ['U.S. Senate Special Primary','Senate Sp. Primary'],['U.S. House Special Primary','House Sp. Primary'],
 ['U.S. Senate','Senate'],['U.S. House','House'],['Governor','Gov.'],
 ['Lt. Governor','Lt. Gov.'],['Attorney General','AG'],
 ['State Senate','St. Senate'],['State House','St. House'],
 ['City Council','Council'],['School Board','School']
]);
const css=`
#electNightTabDiv.bm-night-bar[data-coverage-fit]{
 --tabSize:16px;--tabPad:14px;
 overflow-x:auto;overflow-y:hidden;scrollbar-width:none
}
#electNightTabDiv.bm-night-bar[data-coverage-fit]::-webkit-scrollbar{display:none}
#electNightTabDiv.bm-night-bar[data-coverage-fit] > *{flex-shrink:0;white-space:nowrap}
#electNightTabDiv.bm-night-bar[data-coverage-fit] > button:is(.electNightTabC,.electNightTabO){
 font-size:var(--tabSize)!important;padding-inline:var(--tabPad)!important
}
#electNightTabDiv.bm-night-bar[data-coverage-fit="1"]{--tabPad:7px;--tabSize:15px}
#electNightTabDiv.bm-night-bar[data-coverage-fit="full"]{--tabPad:5px;--tabSize:14px}
#electNightTabDiv.bm-night-bar[data-coverage-fit="2"]{--tabPad:6px;--tabSize:15px}
#electNightTabDiv.bm-night-bar[data-coverage-fit="3"]{--tabPad:5px;--tabSize:14px}
#electNightTabDiv.bm-night-bar[data-coverage-fit="4"]{--tabPad:3px;--tabSize:13px}
#electNightTabDiv.bm-night-bar:is([data-coverage-fit="2"],[data-coverage-fit="3"],[data-coverage-fit="4"]) > button[data-coverage-short]{
 font-size:0!important;letter-spacing:0
}
#electNightTabDiv.bm-night-bar:is([data-coverage-fit="2"],[data-coverage-fit="3"],[data-coverage-fit="4"]) > button[data-coverage-short]::before{
 content:attr(data-coverage-short);font-size:var(--tabSize);vertical-align:top
}
#electNightTabDiv.bm-night-bar:is([data-coverage-fit="3"],[data-coverage-fit="4"]) .bm-night-brand-word{display:none}
#electNightTabDiv.bm-night-bar:is([data-coverage-fit="3"],[data-coverage-fit="4"]) :is(#skipToEndB,#electNightSpTime,#bm-msnbc-election-btn){
 padding-inline:6px!important;margin-right:5px!important
}
#electNightTabDiv.bm-night-bar[data-coverage-fit="4"] .bm-night-brand{display:none}
`;
function watch(){
 let bar,frame,previous;
 const buttons=':scope > button:is(.electNightTabC,.electNightTabO)';
 function fit(){
  frame=null;
  if(!bar?.isConnected||!bar.classList.contains('bm-night-bar')||!bar.clientWidth)return;
  const tabs=[...bar.querySelectorAll(buttons)];
  // Some tab providers reapply the same display styles on every count.
  // Only remeasure when the available space or the actual slate changes.
  const key=[bar.clientWidth,...tabs.map(b=>b.offsetWidth?b.textContent:'')].join('|');
  if(previous===key&&bar.scrollWidth<=bar.clientWidth+1)return;
  previous=key;
  for(const button of tabs){
   const name=button.textContent.trim(),alias=shortNames.get(name);
   if(alias){
    button.dataset.coverageShort=alias;
    if(!button.title)button.title=name;
    if(!button.hasAttribute('aria-label'))button.setAttribute('aria-label',name);
   }else delete button.dataset.coverageShort;
  }
  for(const i of [0,1,'full',2,3,4]){
   bar.dataset.coverageFit=i;
   if(bar.scrollWidth<=bar.clientWidth+1)break;
  }
 }
 const schedule=()=>{if(frame==null)frame=requestAnimationFrame(fit)};
 // The map clock updates a text node several times per second. Only
 // layout changes or a change to a tab itself should trigger measuring.
 const observer=new MutationObserver(changes=>{
  if(changes.some(({target})=>target===bar||target.parentElement===bar&&target.tagName==='BUTTON'))schedule();
 });
 const resize=new ResizeObserver(schedule);
 const style=document.createElement('style');
 style.textContent=css;document.head.append(style);
 return ()=>{
  const owner=document.getElementById('electNightTabDiv');
  if(owner===bar)return;
  observer.disconnect();resize.disconnect();bar=owner;previous=null;
  if(!bar)return;
  resize.observe(bar);
  observer.observe(bar,{childList:true,subtree:true,attributes:true,attributeFilter:['class','style','hidden']});
  schedule();
  document.fonts?.ready?.then(()=>{if(bar===owner){previous=null;schedule()}});
 };
}
module.exports={watch};
