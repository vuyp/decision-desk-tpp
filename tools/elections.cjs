'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const local = name => require(path.join(__dirname,'..','decision-desk','src',name));
const {align,primaryRows,reportedRows} = local('compat/county-results');
const special = local('compat/special-results');
const candidates = ['Anne Eames','Mike King','Leigh Rose','Pat Hart'].map((name,i)=>({name,id:i+1,party:'R'}));
const totals = [100,120,180,90];
const raw = [[60,35,5,10],[13,64,11,62],[27,21,164,18]];
const sample = (group,counts) => group.map((c,i)=>({...c,currentVotes:counts[i],votes:counts[i]})).reverse();
const counties = ['A County','B County','C County'].map((name,i)=>({name,cands:sample(candidates,raw[i])}));
const race = {type:'president',stateId:'SC',party:'R',cands:candidates};
const rows = counties.map(({name})=>({name,votes:[0,0,0,0],outVotes:20}));
const provider = {buildPrimaryCountyResults:()=>({...race,cands:sample(candidates,totals),counties:counties.slice().reverse()})};
const primary = primaryRows(race,totals,rows,true,{provider});
assert.deepEqual(primary.map(r=>r.votes),raw);
assert.deepEqual(primary.map(r=>r.votes.indexOf(Math.max(...r.votes))),[0,1,2]);
assert.equal(primaryRows({...race},[50,60,40,42],rows,false,{provider}),rows,'later batch');
assert.equal(primaryRows({...race},totals,rows,false,{provider,closed:()=>false}),rows,'polls open');
assert.equal(primaryRows({...race},totals,rows,false,{provider,review:true}),rows,'earlier count');
assert.equal(align(candidates,[candidates[0],candidates[0],...candidates.slice(2)]),null);
const source = {counties,state:'SC',cands:sample(candidates,totals).reverse()};
assert.deepEqual(reportedRows(source,'cands',candidates,totals,true).map(r=>r.votes),raw);
const partial = {state:'SC',counties:counties.map(c=>({name:c.name,rep:{cands:c.cands.map(v=>({...v,votes:v.currentVotes+12}))}}))};
const split = reportedRows(partial,'rep',candidates,[99,120,181,90],false);
assert.equal(split.length,3);
assert.deepEqual(totals.map((_,j)=>split.reduce((n,x)=>n+x.votes[j],0)),[99,120,181,90]);
assert.equal(reportedRows(source,'cands',candidates,[0,0,0,0],false).length,0);
const fixture = {
 scStats:{counties:counties.map((c,i)=>({name:c.name,pop:(1+i)*35000,repPop:.4,demPop:.45}))},
 nationStats:{_executiveGlobalModData:{'decision-desk':{districts:{states:{SC:{plan:{parts:[0,[[0,.25],[1,.75]],1]}}}}}}}
};
const localRace = {type:'usHouse',stateId:'SC',district:1,reported:totals,done:false,party:null,counted:.4,cands:candidates};
const snapshot = JSON.stringify(fixture);
const shares = special.estimatedRows(k=>fixture[k],localRace);
assert.equal(shares.length,2);
assert.equal(shares[1].fraction,.25);
assert.equal(shares[1].estimated,true);
assert.deepEqual(totals.map((_,c)=>shares.reduce((n,x)=>n+x.votes[c],0)),totals);
assert.equal(JSON.stringify(fixture),snapshot,'changed campaign data');
assert.deepEqual(special.active(k=>fixture[k],null),[]);
console.log('Passed primary, special, party matching, county reconciliation and reporting checks');

const {resolve,protection}=local('game/incumbents');
const person=(id,district=1)=>{
 const a=Array(183).fill('none');
 Object.assign(a,{0:'Republican',1:'M',2:53,3:'EuroWhite',4:'A.',5:'Test '+id,6:'Conservative',7:'Moderate',
  111:id,122:[],127:id===0?'CA':'WI',128:'A County',130:'none',146:22,154:district,169:[]});
 return a;
};
for(const [count,seats] of [[7,7],[9,8],[5,6],[4,1],[52,51],[9,3]]){
 const people=Array.from({length:count},(_,i)=>person(i+1,1));
 const changes=resolve(people,seats,new Map(people.map((p,i)=>[p[111],i+1])),null,1);
 const copy=people.slice();
 for(const change of changes)change.person[154]=change.district;
 const counts=Array(seats).fill(0);
 for(const c of people)counts[c[154]-1]++;
 assert.equal(people[0][154],1,'moved player');
 assert.equal(people.length,copy.length);
 assert.equal(new Set(people.map(c=>c[154])).size,Math.min(count,seats));
 assert(Math.max(...counts)-Math.min(...counts)<=1,'unnecessary pairing');
 assert.equal(resolve(people,seats,null,null,1).length,0,'second run changed assignments');
}
const roster=[person(9),person(10),person(11)];
const env={get:k=>k==='usHouse'?roster:null,states:()=>[{id:'WI'}],state:()=>({usHouseDistricts:[{},{},{}]}),nation:()=>({}),playerId:()=>9};
const skip=protection(env,{get:()=>false});skip.remember();skip.complete();assert.deepEqual(roster.map(p=>p[154]),[1,1,1]);
const choose=protection(env,{get:()=>true});choose.remember();choose.complete();assert.deepEqual(roster.map(p=>p[154]).sort(),[1,2,3]);

// Run the real pre/post nomination hooks. Retain a previous cycle and
// reconcile two separate arrays for the same member.
const hooks=local('game/tickets');
for(const side of ['D','R']){
 const reg={},queue=[];
 globalThis.Executive={symbols:{functions:['selectPresNominee','runNextTurn']},functions:{
  registerPreHook:(event,fn)=>reg['before'+event]=fn,registerPostHook:(event,fn)=>reg['after'+event]=fn}};
 const personInParty=(id)=>{const c=person(id);c[0]=side==='D'?'Democrat':'Republican';return c};
 const nominee=personInParty(0),members=[personInParty(4),personInParty(5),personInParty(6)];
 const title=hooks.LINE[side],keys=hooks.VARS[side];
 const values={[keys.pool]:members};
 const api=hooks.createTickets({env:{get:k=>values[k],put:(k,x)=>{values[k]=x;return true},year:()=>2040,state:()=>null,playerId:()=>51},
  settings:{get:()=>true},later:f=>queue.push(f)});
 api.install();
 const picked=api.choose(nominee)?.mate;assert(picked);
 const old={title,start:2036,end:2036};picked[169].push(old);
 const twin=JSON.parse(JSON.stringify(picked));values.usHouse=[twin];
 if(side==='D')picked[169].push({title,start:2040,end:2040},{title,start:2040,end:2040});
 reg.beforerunNextTurn();reg.beforeselectPresNominee([nominee]);values[keys.mate]=picked;
 reg.afterselectPresNominee();reg.afterrunNextTurn();while(queue.length)queue.shift()();
 for(const p of [picked,twin]){
  assert.equal(p[169].filter(x=>x.title===title&&x.start===2040&&x.end===2040).length,1);
  assert(p[169].some(x=>x.start===2036));
 }
 assert.equal(values[keys.mate],picked);
 delete globalThis.Executive;
}
const report=local('game/forecast'),raters=local('engine/raters');
const season=report.emptyStore(),office=raters.OFFICES.indexOf('usHouse');
const entry={seats:{usHouse:['WI-1']},r:{cook:{usHouse:[3]}},log:[],at:204044,res:{usHouse:'D'}};
for(let i=0;i<1450;i++)entry.log.push([203930+i%20,0,office,0,1,2]);
season.cycles[2040]=entry;
const f=report.createForecast({env:{year:()=>2043,week:()=>1},store:()=>season});
assert.equal(f.view(2040).log.length,1450);
assert.equal(f.view(2040).offices.usHouse.seats[0].won,'D');
console.log('Passed incumbent assignment, running-mate records and full-cycle history checks');
