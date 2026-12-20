'use strict';
// Relate the local district atlas to the national Albers map. County centroids
// are the control points. Use a regularized affine fit in small states, adding
// curvature where the state supplies enough well separated control points.
// Districts can share a camera with the national map. Keep a native
// copy for legacy mode or a district producer without a valid transform.
const coordinates=d=>String(d).match(/-?(?:\d+\.)?\d+/g)?.map(Number)||[];
function rings(d){return String(d||'').split('M').slice(1).map(coordinates).filter(r=>r.length>=6)}
function centroid(d){
 let x=0,y=0,weight=0;
 for(const ring of rings(d)){
  let xx=0,yy=0,a=0;
  for(let i=0,j=ring.length-2;i<ring.length;j=i,i+=2){
   const z=ring[j]*ring[i+1]-ring[i]*ring[j+1];
   xx+=(ring[i]+ring[j])*z;yy+=(ring[i+1]+ring[j+1])*z;a+=z;
  }
  if(!a)continue;
  weight+=Math.abs(a);x+=Math.sign(a)*xx;y+=Math.sign(a)*yy;
 }
 return weight?[x/(3*weight),y/(3*weight)]:null;
}
const basis=(x,y)=>[1,x,y,x*y,x*x,y*y];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3]+a[4]*b[4]+a[5]*b[5];
function least(items,w,dim){
 const m=Array.from({length:6},(_,i)=>Array(7).fill(0));
 for(const [idx,pt] of items.entries()){
  const [x,y]=pt,f=basis(x,y);
  for(let i=0;i<6;i++){
   const z=f[i]*w[idx];
   for(let j=0;j<6;j++)m[i][j]+=z*f[j];
   m[i][6]+=z*(pt[2+dim]-pt[dim]);
  }
 }
 for(let i=0;i<6;i++){
  m[i][i]+=i===0?.0001:i<3?.005:items.length<12?1:.021;
 }
 for(let k=0;k<6;k++){
  const p=m[k][k];
  for(let i=0;i<6;i++){
   if(i===k)continue;
   const f=m[i][k]/p;
   for(let j=k;j<7;j++)m[i][j]-=f*m[k][j];
  }
 }
 return m.map((r,i)=>r[6]/r[i]);
}
function alignment(local,target,anchors){
 const [x0,y0,sw,sh]=local,[x1,y1,tw,th]=target;
 const g0=Math.max(sw,sh),g1=Math.max(tw,th);
 const unit=(x,y)=>[(x-x0-sw/2)/g0,(y-y0-sh/2)/g0];
 const pt=anchors.filter(a=>a?.length===4&&a.every(Number.isFinite)).map(([x,y,u,v])=>[...unit(x,y),(u-x1-tw/2)/g1,(v-y1-th/2)/g1]);
 let w=pt.map(()=>1),u,v;
 for(let run=0;run<3;run++){
  u=least(pt,w,0);v=least(pt,w,1);
  w=pt.map(([x,y,a,b])=>{
   const z=basis(x,y),dist=Math.hypot(x+dot(u,z)-a,y+dot(v,z)-b);
   return 1/(1+(dist/.011)**2);
  });
 }
 return (px,py)=>{
  const [x,y]=unit(px,py),f=basis(x,y);
  return [x1+tw/2+g1*(x+dot(u,f)),y1+th/2+g1*(y+dot(v,f))];
 };
}
function simplified(row,tolerance=.55){
 if(row.length<12){
  let d='';for(let i=0;i<row.length;i+=2)d+=(i?'L':'M')+row[i]+','+row[i+1];
  return d+'Z';
 }
 const n=row.length-2,kept=new Uint8Array(row.length),stack=[0,n];
 kept[0]=kept[n]=1;
 while(stack.length){
  const b=stack.pop(),a=stack.pop();
  const x=row[a],y=row[a+1],dx=row[b]-x,dy=row[b+1]-y,len=dx*dx+dy*dy;
  let best=tolerance*tolerance,split=0;
  for(let i=a+2;i<b;i+=2){
   const u=row[i]-x,w=row[i+1]-y;
   const t=len?Math.min(1,Math.max(0,(u*dx+w*dy)/len)):0;
   const d=(u-t*dx)**2+(w-t*dy)**2;
   if(d>best){best=d;split=i}
  }
  if(split){kept[split]=1;stack.push(a,split,split,b)}
 }
 let out='',num=0;
 for(let i=0;i<=n;i+=2)if(kept[i]){
  out+=(num++?'L':'M')+row[i]+','+row[i+1];
 }
 return num<3?'':out+'Z';
}
function islandProject(view,boxes){
 // Hawaii has a small number of widely separated land masses. Use
 // the actual span of the land in both maps, independent of the water
 // around the group or of a hole at Pearl Harbor.
 if(!boxes)return null;
 const transforms=[];
 for(const area of view.counties){
  const dest=boxes[area.name];
  if(!dest)return null;
  let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity;
  for(const ring of rings(area.d))for(let i=0;i<ring.length;i+=2){
   l=Math.min(l,ring[i]);r=Math.max(r,ring[i]);t=Math.min(t,ring[i+1]);b=Math.max(b,ring[i+1]);
  }
  if(!(r>l&&b>t&&dest[2]>0&&dest[3]>0))return null;
  transforms.push({l,t,r,b,origin:dest,kx:dest[2]/(r-l),ky:dest[3]/(b-t)});
 }
 // A boundary shared by two counties needs a common transform.
 // For any overlapping envelopes retain the ordinary state projection.
 for(let i=0;i<transforms.length;i++)for(let j=0;j<i;j++){
  const a=transforms[i],q=transforms[j];
  if(a.l<=q.r&&a.r>=q.l&&a.t<=q.b&&a.b>=q.t)return null;
 }
 return (x,y)=>{
  for(const m of transforms)if(x>=m.l&&x<=m.r&&y>=m.t&&y<=m.b)
   return [m.origin[0]+(x-m.l)*m.kx,m.origin[1]+(y-m.t)*m.ky];
  return null;
 };
}

const clean = s=>String(s||'').normalize('NFD').toLowerCase().replace(/[\u0300-\u036f]/g,'').replace(/[^0-9a-z]/g,'');
const aliases = {
 AK:{kenaipeninsula:'kenai',ketchikangateway:'ketchikan',kusilvak:'wadehampton',princeofwalesouterketchikan:'princeofwaleshyder'},
 HI:{kalawao:'maui'}, SD:{oglalalakota:'shannon'}, LA:{saintbernard:'stbernard'}, AL:{dekalb:'dekalb'}
};
function countyKey(state,name) {
 if(state==='DC') return 'dc';
 let n=clean(String(name||'').replace(/\s+(?:and Borough|County|Borough|Census Area|Municipality|Parish)$/i,'').replace(/\bcity and /i,''));
 if(state==='VA' && n==='richmondcitycounty')n='richmondcity';
 return aliases[state]?.[n]||n;
}
function project(info, guide, mesh, layout, stateId) {
    const local = mesh.outlines(info, unit => info.units[unit].county, info.counties.length);
    const anchors = [], boxes = {}, counties = [];
    for(let i = 0; i < local.length; i++) {
        const name = layout.names[i], key = countyKey(stateId, name);
        const origin = centroid(local[i]), target = guide.centers[key];
        if(origin && target) anchors.push([...origin,...target]);
        if(guide.boxes && guide.boxes[key]) boxes[name] = guide.boxes[key];
        counties.push({ name, d: local[i] });
    }
    if(anchors.length < 3) return null;
    const normal = alignment(layout.viewBox, guide.b, anchors);
    const islands = stateId === 'HI' && islandProject({ counties }, boxes);
    return (x,y) => islands && islands(x,y) || normal(x,y);
}

function reduce(d, convert) {
    let result = '';
    for(const line of rings(d)) {
        const points = [];
        for(let i = 0; i < line.length; i += 2) {
            const [x,y] = convert(line[i],line[i+1]);
            if(!Number.isFinite(x) || !Number.isFinite(y)) return '';
            points.push(Math.round(x*10)/10,Math.round(y*10)/10);
        }
        result += simplified(points, .34);
    }
    return result;
}
module.exports = {project,reduce};
