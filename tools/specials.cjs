'use strict';
const assert = require('node:assert/strict');
const local = name => require('../decision-desk/src/' + name);
const special = local('compat/special-results');
const names = ['A County','B County','C County'];
const cands = [
  {name:'Taylor',id:10,party:'D',votes:1000.42,currentVotes:0,updates:[]},
  {name:'Campbell',id:11,party:'R',votes:1100.7,currentVotes:0,updates:[]}
];
const values = [[600.61,200.3],[170.41,400.3],[229.4,500.1]];
const counties = names.map((name,i)=>({name,cands:cands.map((c,j)=>({...c,votes:values[i][j]})).reverse()}));
const event = {state:'SC',pW:false,counties,cands};
const matrix = special.countyMatrix(event,'cands',cands,names);
const sums = rows => cands.map((_,j)=>rows.reduce((n,v)=>n+v[j],0));
assert.deepEqual(sums(matrix),[1000,1101]);
assert.deepEqual(matrix[0],[601,200]);
assert.equal(special.countyMatrix(event,'cands',cands,['A County','A County','B County']),null);

// A late entry has no running tally. Only counties that have actually
// reported should contribute. Prefer published returns as soon as present.
const get = () => null;
const clock = {counted:.4, rows:names.map((name,i)=>({name,counted:[1,.25,0][i]}))};
const live = special.read(get,event,'usSenate','cands',null,cands,false,{},clock);
assert.deepEqual(live.rows[2].votes,[0,0]);
assert.deepEqual(sums(live.rows.map(r=>r.votes)),live.reported);
assert.equal(live.winner,-1);
const partial = cands.map((c,j)=>({...c,currentVotes:100+j}));
assert.deepEqual(special.read(get,event,'usSenate','cands',null,partial,false,{},clock).reported,[100,101]);
const final = special.read(get,event,'usSenate','cands',null,cands,true,{},clock);
assert.deepEqual(final.reported,[1000,1101]);
assert.equal(final.winner,1);
assert.equal(final.counted,1);
assert.deepEqual(final.rows.map(r=>r.votes),matrix);

// Week 19 belongs to the open primary tab. This is the regular November
// ballot. Include the other special even before its tab has been clicked.
const general = {office:'usHouse',state:'PA',district:8,stage:'general',year:2025,week:45,key:'house'};
const primary = {office:'usSenate',state:'SC',stage:'primary',year:2025,week:45,key:'senate'};
const stale = {...general,state:'KY',year:2024,key:'old'};
const votes = [primary,general,stale];
const store = {'ontari-special-elections':{specialNightVotes:votes}};
const pa = {
  counties:names.map((name,i)=>({name,pop:[40,40,20][i],demPop:.4,repPop:.39})),
  usHouseDistricts:[{district:8,counties:names.slice(0,2),pop:50},{district:9,counties:names.slice(1),pop:50}]
};
const game = {currentYear:2025,weekNum:19,electNightTime:205,electNightMaxTime:710,
  nationStats:{_executiveGlobalModData:store},paStats:pa};
const read = k => game[k];
const first = 'special-usSenate-primary';
const state = {
  applied:{key:first,office:'usSenate',stage:'primary',previousWeek:45},
  cache:new Map([[first,{races:[{bmRecord:primary,state:'SC',dem:{cands:partial},rep:{cands:[]}}]}]])
};
let loads=0, counts=0;
const api = {state,listFor(office,stage){
  loads++;
  assert.deepEqual([office,stage],['usHouse','general']);
  const entry={races:[{bmRecord:general,state:'PA',district:8,cands:partial}]};
  state.cache.set('special-usHouse-general',entry);
  return entry;
},count(){counts++;}};
const calendar = {specialNight:api};
const mixed = special.active(read,calendar);
assert.equal(mixed.length,2);
assert.equal(mixed[0].party,'D');
assert.equal(mixed[1].district,8);
assert.deepEqual(mixed[1].rows.map(r=>r.name),names.slice(0,2));
assert.equal(mixed[1].rows[1].fraction,.25);
assert.equal(mixed[1].rows[1].part,true);
assert.deepEqual(sums(mixed[1].rows.map(r=>r.votes)),[100,101]);
assert.equal(state.applied.key,first);
assert.equal(game.weekNum,19);
assert.equal(game.electNightTime,205);
state.applied=null;
game.weekNum=45;
assert.deepEqual(special.active(read,calendar).map(r=>r.id).sort(),mixed.map(r=>r.id).sort());
assert.deepEqual([loads,counts],[1,1]);
game.weekNum=46;
assert.deepEqual(special.active(read,calendar),[]);
game.weekNum=45;

// Same state, two seats. Event results are fractional with no updates.
// The scheduled contest comes second in the native list.
const {buildNight} = local('game/night');
const states = ['SC','WI'].map(id=>({id,name:id,counties:names.map(name=>({name,pop:3000,demPop:.4,repPop:.4,indPop:.2}))}));
const steps = () => [0,.15,.27,.39,.56,.69,.8,.92,1];
const scheduled = (c,j) => ({...c,id:20+j,name:'Regular '+j,votes:3000-600*j,updates:steps()});
const regular = {state:'SC',cands:cands.map(scheduled),pW:false,
  counties:names.map(name=>({name,cands:cands.map(scheduled).map(c=>({...c,votes:c.votes/3}))}))};
const globals = {
 electNightUSS:{elections:[event,regular]},electNightTime:0,electNightMaxTime:1200,
 allStElectData:states.map(({id})=>({id,start:100,updates:9,indx:0,
   counties:id==='SC'?names.map(name=>({name,start:100,updates:9,indx:0})):[]}))
};
const env = {get:k=>globals[k],year:()=>2042,states:()=>states,nation:()=>({}),
  playerStateId:()=> 'SC',playerCountyName:()=>names[0]};
const original = structuredClone(event);
const night = buildNight(env,{year:2042,week:45,seed:1934,liveTypes:['usSenate'],config:{},time:0});
const races = night.racesByType.get('usSenate');
assert.equal(races.length,2);
const contest = races.find(r=>r.special);
assert.notEqual(contest.id,races.find(r=>!r.special).id);
assert.equal(contest.source,event);
assert.equal(night.outsideOf('usSenate').length,0);
const office = {type:'superintendent',stateId:'WI',stage:'general',race:{...regular,state:'WI'}};
assert.equal(night.extend([office]),1);
assert.equal(night.extend([office]),0);
assert.equal(night.racesByType.get('superintendent').length,1);
let partialReports=0;
for(let t=0;t<=1200;t+=5){
  globals.electNightTime=t;
  night.drive(t);
  night.applyCalls(t);
  const board=night.board(contest,t);
  const rows=night.countyRows(contest,t);
  assert.deepEqual(sums(rows.map(r=>r.votes)),board.reported.map(Math.round));
  if(t<=contest.start)assert.equal(board.countedVotes,0);
  if(board.counted>0&&board.counted<1)partialReports++;
}
assert(partialReports>0);
assert.deepEqual(night.board(contest,1200).reported.map(Math.round),[1000,1101]);
assert.equal(night.status(contest,1200),'called');
assert.deepEqual(event,original,'the calendar’s source result must stay intact');
console.log('Passed special Senate reporting, concurrent contests and off-year schedules');
