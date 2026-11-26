/* Campus Resource Planner: browser app. Talks to /api. */
(function(){
'use strict';
/* ---------- constants & helpers ---------- */
var DAYS=['Mon','Tue','Wed','Thu','Fri','Sat'];
var DAYF=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
var TYPES=['Lecture theatre','Computer lab','Seminar hall','Auditorium','Conference hall','Core lab','Tutorial room'];
var TC={'Lecture theatre':'LT','Computer lab':'LAB','Seminar hall':'SH','Auditorium':'AUD','Conference hall':'CONF','Core lab':'CORE','Tutorial room':'TUT'};
var ROLE={admin:'Administrator',hod:'Department head',head:'Head of institute',stakeholder:'Stakeholder',viewer:'Viewer'};
var esc=function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})};
var z2=function(n){return String(n).padStart(2,'0')};
var iso=function(d){return d.getFullYear()+'-'+z2(d.getMonth()+1)+'-'+z2(d.getDate())};
var addDays=function(s,n){var d=new Date(s+'T00:00:00');d.setDate(d.getDate()+n);return iso(d)};
var dow=function(s){return new Date(s+'T00:00:00').getDay()};
var fmtDate=function(s){return new Date(s+'T00:00:00').toLocaleDateString('en-IN',{weekday:'short',day:'numeric',month:'short',year:'numeric'})};
var toMin=function(t){var p=t.split(':');return +p[0]*60+ +p[1]};
var uid=function(p){return p+Math.random().toString(36).slice(2,8)};

/* ---------- state ---------- */
var APP_BUILD='26 Nov 2026 a';
var KEYS=['programmes','depts','classes','cgroups','slots','buildings','floors','resources','users','tt','releases','events','vreqs','loads','holidays','wplans','unlocks','terms','subjects','smaps','syllabus','sunlocks'];
var LOAD_KINDS=['Academic','Training'];
function emptyState(){var o={};KEYS.forEach(function(k){o[k]=[]});return o}
var S=emptyState();

/* ---------- server layer (talks to /api, which talks to Neon) ---------- */
var snap={},lastRaw='',chain=Promise.resolve();
var sync={state:'idle',at:null,msg:''};

function ApiError(status,message){this.status=status;this.message=message}
function api(method,path,body,bg){
  var opt={method:method,credentials:'same-origin',headers:bg?{'x-background':'1'}:{}};
  if(body!==undefined){opt.headers['content-type']='application/json';opt.body=JSON.stringify(body)}
  return fetch(path,opt).then(function(res){
    return res.json().catch(function(){return {}}).then(function(j){
      if(!res.ok)throw new ApiError(res.status,j.error||'The server returned an error ('+res.status+').');
      return j;
    });
  },function(){throw new ApiError(0,'Cannot reach the server. Check your connection and try again.')});
}
function setSnapshot(){KEYS.forEach(function(k){snap[k]={};S[k].forEach(function(r){snap[k][r.id]=JSON.stringify(r)})})}
function applyData(res){
  var ns=emptyState();KEYS.forEach(function(k){ns[k]=res.data[k]||[]});
  S=ns;ui.userId=res.user.id;lastRaw=JSON.stringify(res.data);setSnapshot();
}
function pendingOps(){
  var ops=[];
  KEYS.forEach(function(k){
    var cur={},up=[],rm=[];
    S[k].forEach(function(r){var j=JSON.stringify(r);cur[r.id]=1;if(snap[k][r.id]!==j)up.push(r)});
    Object.keys(snap[k]).forEach(function(id){if(!cur[id])rm.push(id)});
    if(up.length||rm.length)ops.push({key:k,upsert:up,remove:rm});
  });
  return ops;
}
function sendOps(){
  var ops=pendingOps();
  return ops.reduce(function(p,op){return p.then(function(){
    return api('PUT','/api/data/'+op.key,{upsert:op.upsert,remove:op.remove}).then(function(){
      op.upsert.forEach(function(r){
        if(op.key==='users'&&r.password){var live=S.users.filter(function(u){return u.id===r.id})[0];if(live)delete live.password;var c=Object.assign({},r);delete c.password;snap.users[r.id]=JSON.stringify(c)}
        else snap[op.key][r.id]=JSON.stringify(r);
      });
      op.remove.forEach(function(id){delete snap[op.key][id]});
    });
  })},Promise.resolve());
}
function save(){
  setSync('saving');
  chain=chain.then(sendOps).then(function(){ui.trPending=null;setSync('ok')},function(err){
    if(err.status===401){signedOut();return}
    if(ui.trPending){ui.trDraft=ui.trPending;ui.trPending=null}
    if(err.status===0){setSync('error',err.message);return}
    /* the server refused the change: show why and go back to what the server has */
    toast(err.message,true);
    return loadAll(true).catch(function(){setSync('error',err.message)});
  });
}
function loadAll(silent,bg){
  if(!silent)setSync('loading');
  return api('GET','/api/data',undefined,bg).then(function(res){
    var raw=JSON.stringify(res.data);
    if(silent&&raw===lastRaw&&pendingOps().length===0){setSync('ok');return}
    applyData(res);ui.booting=false;setSync('ok');render();
  });
}
function signedOut(msg){ui.trDraft={};S=emptyState();snap={};ui.userId=null;ui.booting=false;ui.modal=null;ui.loginErr=msg||'';sync.state='idle';render()}
function boot(){
  return api('GET','/api/auth/me').then(function(){return loadAll(false)}).catch(function(err){
    if(err.status===401)signedOut();
    else{ui.booting=false;ui.loginErr=err.message;signedOut(err.message)}
  });
}
function setSync(state,msg){sync.state=state;sync.msg=msg||'';if(state==='ok')sync.at=new Date();updateSync()}
function syncHTML(){
  if(!ui.userId)return '';
  var t=sync.at?sync.at.toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'}):'';
  if(sync.state==='loading')return '<span class="sync busy">Loading…</span>';
  if(sync.state==='saving')return '<span class="sync busy">Saving…</span>';
  if(sync.state==='error')return '<span class="sync bad" title="'+esc(sync.msg)+'">Not saved</span><button class="btn sm" data-act="syncnow">Retry</button>';
  return '<span class="sync ok">Saved · '+t+'</span>';
}
function updateSync(){var el=document.getElementById('sync');if(el)el.innerHTML=syncHTML()}

var today=iso(new Date());
var ui={booting:true,loginErr:'',loginBusy:false,userId:null,tab:'overview',mtab:'depts',ttDept:null,ttRes:null,ttMode:'week',ttDay:0,
  dbDate:today,dbFrom:null,dbTo:null,dbBld:'',dbFl:'',dbType:'',trDept:null,trView:'plan',rpDept:null,rpPeriod:'all',rpKind:'',trClass:'',trWeek:mondayOf(today),trMonth:today.slice(0,7),avDate:today,lnDate:today,lnFrom:null,lnTo:null,lnType:'',navOpen:{},navDrawer:false,trDraft:{},trPending:null,auF:{q:'',user:'',entity:'',action:'',from:'',to:''},auRows:[],auTotal:0,auBusy:false,auErr:'',auOpen:{},rqDate:today,rqFrom:null,rqTo:null,rqType:'',rqDept:'',avFrom:null,avTo:null,avType:'',avCap:'',avBld:'',avFl:'',mf:{},chDept:null,chClass:'',chFrom:today,chTo:today,chSlotA:'',chSlotB:'',chReason:'Industrial visit',chNote:'',modal:null,confirm:null,evShowPast:false};

/* ---------- selectors ---------- */
var slotList=function(){return S.slots.slice().sort(function(a,b){return a.start.localeCompare(b.start)})};
var isBrk=function(id){var x=S.slots.filter(function(s){return s.id===id})[0];return !!(x&&x.isBreak)};
var slotById=function(id){return S.slots.filter(function(s){return s.id===id})[0]};
var bldById=function(id){return S.buildings.filter(function(b){return b.id===id})[0]};
var floorById=function(id){return S.floors.filter(function(f){return f.id===id})[0]};
var floorList=function(){return S.floors.slice().sort(function(a,b){return a.level-b.level})};
function locStr(r){var b=bldById(r.buildingId),f=floorById(r.floorId);return (b?b.name:'No building')+' · '+(f?f.name:'no floor')}
var classById=function(id){return S.classes.filter(function(c){return c.id===id})[0]};
function classLabel(id){var c=classById(id),d=c&&deptById(c.deptId);return c?(d?d.code:'?')+'-'+c.year+'-'+c.section:String(id||'–')}
function classFull(c){var d=deptById(c.deptId);return (d?d.code:'?')+' · Year '+c.year+' · Section '+c.section}
function tClassesOf(deptId){return classesOf(deptId).filter(function(c){return c.tracked})}
function classesOf(deptId){return S.classes.filter(function(c){return c.deptId===deptId}).sort(function(a,b){return a.year-b.year||a.section.localeCompare(b.section)})}
var resById=function(id){return S.resources.filter(function(r){return r.id===id})[0]};
var deptById=function(id){return S.depts.filter(function(d){return d.id===id})[0]};
var isLunch=function(deptId,slotId){var d=S.depts.filter(function(x){return x.id===deptId})[0];return !!(d&&d.lunchSlots&&d.lunchSlots.indexOf(slotId)>-1)};
var lunchText=function(d){var l=slotList().filter(function(x){return d&&d.lunchSlots&&d.lunchSlots.indexOf(x.id)>-1});return l.length?l.map(function(x){return x.label+' '+x.start+'–'+x.end}).join(', '):''};
var me=function(){return S.users.filter(function(u){return u.id===ui.userId})[0]||{id:'',name:'',role:'stakeholder',deptId:null,email:''}};
var canBook=function(){return ['admin','head','stakeholder'].indexOf(me().role)>-1};
var canApprove=function(){return ['admin','head'].indexOf(me().role)>-1};
function slotRange(a,b){var l=slotList(),i=l.map(function(s){return s.id}).indexOf(a),j=l.map(function(s){return s.id}).indexOf(b);if(i<0)i=0;if(j<0)j=l.length-1;if(i>j){var t=i;i=j;j=t}return l.slice(i,j+1).filter(function(x){return !x.isBreak})}
function timeRange(ids){var l=slotList().filter(function(s){return ids.indexOf(s.id)>-1});return l.length?l[0].start+'–'+l[l.length-1].end:''}
var REASONS=['Industrial visit','Placement activity','Seminar or workshop','Exam or test','Holiday','Faculty on leave','Other'];
function relRow(ttId,date){for(var i=0;i<S.releases.length;i++){var r=S.releases[i];if(r.ttId===ttId&&r.date===date)return r}return null}
// A class is "away" when it was released one day, or when an off day (weekend, holiday, part-day) stops it.
function offAway(t,date){
  var di=dayInfo(t.classId,date);
  if(di.off)return {reason:di.weekend?di.title+' (off day)':di.title,note:'',auto:true,weekend:!!di.weekend};
  var sl=slotList().map(function(x){return x.id}),at=sl.indexOf(t.slotId);
  for(var i=0;i<S.holidays.length;i++){var h=S.holidays[i];
    if(h.kind==='working'||!h.slotFrom||h.dateFrom>date||h.dateTo<date||(h.classId&&h.classId!==t.classId))continue;
    if(at>=sl.indexOf(h.slotFrom)&&at<=sl.indexOf(h.slotTo))return {reason:h.title,note:'',auto:true,weekend:false}}
  return null;
}
function relFor(ttId,date){var r=relRow(ttId,date);if(r)return r;var t=S.tt.filter(function(x){return x.id===ttId})[0];return t?offAway(t,date):null}
// Saturdays and Sundays are closed for venue use until the administrator converts them to a working day.
function isClosed(date){var w=dow(date);if(w!==0&&w!==6)return false;return !S.holidays.some(function(h){return !h.classId&&h.kind==='working'&&!h.slotFrom&&h.dateFrom<=date&&date<=h.dateTo})}
function busyWhy(b,date){return b.kind==='class'?'class: '+b.e.title:b.kind==='event'?'event: '+b.ev.title:fmtDate(date)+' is an off day. Ask the administrator to convert it to a working day'}
function holPeriods(h){if(!h.slotFrom)return '';var a=slotById(h.slotFrom),b=slotById(h.slotTo);return (a?a.label:'')+(h.slotTo&&h.slotTo!==h.slotFrom?'–'+(b?b.label:''):'')}
function tday(classId,date){
  var b=dayInfo(classId,date);if(b.off)return b;
  var w=dow(date);
  if(w>=1){
    var sched=S.tt.filter(function(t){return t.classId===classId&&t.day===w-1});
    if(sched.length){
      var rels=sched.map(function(t){return relRow(t.id,date)}).filter(Boolean);
      if(rels.length===sched.length)return {off:true,title:'Class change · '+rels[0].reason,cc:true};
      if(rels.length)return Object.assign({},b,{marker:'Part day · '+rels[0].reason});
    }
  }
  var part=S.holidays.filter(function(h){return h.slotFrom&&h.kind!=='working'&&h.dateFrom<=date&&date<=h.dateTo&&(!h.classId||h.classId===classId)})[0];
  return part?Object.assign({},b,{marker:'Part day · '+part.title+' ('+holPeriods(part)+')'}):b;
}
function awayAt(resId,date,slotId){
  var d=dow(date);if(d<1)return null;
  for(var i=0;i<S.tt.length;i++){var t=S.tt[i];if(t.resId===resId&&t.day===d-1&&t.slotId===slotId){var rl=relFor(t.id,date);if(rl)return {t:t,rel:rl}}}
  return null;
}
function deptIdsOf(u){return u&&u.deptId?[u.deptId].concat(u.moreDeptIds||[]):[]}
function myDepts(){return deptIdsOf(me())}
function hodDept(sel){var m=myDepts();return m.indexOf(sel)>-1?sel:(m[0]||null)}
function deptLabel(ids){return ids.map(function(i){var x=deptById(i);return x?x.code:''}).filter(Boolean).join(' / ')}
function canRelease(t){var u=me();if(u.role==='admin'||u.role==='head')return true;if(u.role!=='hod')return false;var c=classById(t.classId);return !!c&&myDepts().indexOf(c.deptId)>-1}
function busyAt(resId,date,slotId){
  var d=dow(date),i;
  if(d>=1&&d<=6){for(i=0;i<S.tt.length;i++){var t=S.tt[i];if(t.resId===resId&&t.day===d-1&&t.slotId===slotId){if(relFor(t.id,date))continue;return {kind:'class',e:t}}}}
  for(i=0;i<S.events.length;i++){var v=S.events[i];if(v.resId===resId&&v.date===date&&v.status!=='rejected'&&v.slotIds.indexOf(slotId)>-1)return {kind:'event',ev:v}}
  if(isClosed(date))return {kind:'closed'};
  return null;
}
function dbDefault(){
  var sl=slotList().filter(function(x){return !x.isBreak}),n=new Date(),m=n.getHours()*60+n.getMinutes();
  var c=sl.filter(function(x){return toMin(x.start)<=m&&m<toMin(x.end)})[0]||sl.filter(function(x){return toMin(x.start)>m})[0]||sl[0];
  return c?c.id:null;
}
// Dashboard: how many venues of each kind are free in a chosen window, narrowed by building and floor.
function vDashAvail(){
  var sl=slotList();
  if(!sl.length||!ui.dbFrom)return '<section class="panel"><h3>Available venues</h3><p class="note" style="margin:0">No time slots are defined yet. Ask the administrator to add them in Masters.</p></section>';
  var win=slotRange(ui.dbFrom,ui.dbTo).map(function(x){return x.id}),date=ui.dbDate;
  var pool=S.resources.filter(function(r){return (!ui.dbBld||r.buildingId===ui.dbBld)&&(!ui.dbFl||r.floorId===ui.dbFl)});
  var isFree=function(r){return win.every(function(id){return !busyAt(r.id,date,id)})};
  var first=slotById(win[0]),last=slotById(win[win.length-1]);
  var kinds=[['','All venues']].concat(TYPES.map(function(t){return [t,t]}));
  var cards=kinds.map(function(c,i){
    var L=pool.filter(function(r){return !c[0]||r.type===c[0]});
    if(c[0]&&!L.length)return '';
    var f=L.filter(isFree),seats=f.reduce(function(a,r){return a+r.capacity},0),pc=L.length?Math.round(f.length/L.length*100):0,on=ui.dbType===c[0];
    return '<button class="kpi'+(on?' on':'')+(f.length?'':' none')+'" style="--h:'+(i?(i*47)%360:215)+'" data-act="dbtype" data-t="'+esc(c[0])+'" aria-pressed="'+on+'"><span class="kt">'+esc(c[1])+'</span><b>'+f.length+'</b><span class="ks">free of '+L.length+' · '+seats+' seats</span><span class="kbar"><i style="width:'+pc+'%"></i></span></button>';
  }).join('');
  var shown=pool.filter(function(r){return (!ui.dbType||r.type===ui.dbType)&&isFree(r)}).sort(function(a,b){return TYPES.indexOf(a.type)-TYPES.indexOf(b.type)||a.capacity-b.capacity});
  var list=shown.length?'<div class="cards">'+shown.slice(0,12).map(function(r){return '<div class="card vfree"><h4>'+tcode(r.type)+esc(r.name)+'</h4><div class="meta">'+esc(r.type)+' · '+esc(locStr(r))+'</div><div><b class="mono">'+r.capacity+'</b> seats · '+dtag(r.deptId)+'</div>'+(canBook()?'<div><button class="btn primary sm" data-act="book" data-res="'+r.id+'" data-from="'+win[0]+'" data-to="'+win[win.length-1]+'">Book</button></div>':'')+'</div>'}).join('')+'</div>'+(shown.length>12?'<p class="note" style="margin:8px 0 0">+'+(shown.length-12)+' more. <button class="link" data-act="dbopen">Open the full day view</button></p>':''):emptyBox('No venue is free for the whole window with these filters. Try fewer periods or another building.');
  var bar='<div class="filters">'+
    '<label>Date<input type="date" value="'+date+'" data-set="dbDate"></label>'+
    '<div class="seg"><button class="btn sm" data-act="dbday" data-n="-1">Prev day</button><button class="btn sm" data-act="dbnow">Now</button><button class="btn sm" data-act="dbday" data-n="1">Next day</button></div>'+
    '<label>From<select data-set="dbFrom">'+slotOpts().map(function(o){return '<option value="'+o[0]+'"'+(o[0]===ui.dbFrom?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select></label>'+
    '<label>To<select data-set="dbTo">'+slotOpts().map(function(o){return '<option value="'+o[0]+'"'+(o[0]===ui.dbTo?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select></label>'+
    '<label>Building<select data-set="dbBld"><option value="">All buildings</option>'+bldOpts().map(function(o){return '<option value="'+o[0]+'"'+(o[0]===ui.dbBld?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select></label>'+
    '<label>Floor<select data-set="dbFl"><option value="">All floors</option>'+floorOpts().map(function(o){return '<option value="'+o[0]+'"'+(o[0]===ui.dbFl?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select></label>'+
    '<button class="btn sm" data-act="dbopen">Open in Availability</button></div>';
  return '<section class="panel dashav"><h3>Available venues</h3><p class="note" style="margin:2px 0 12px">'+fmtDate(date)+' · '+esc(first?first.start:'')+'–'+esc(last?last.end:'')+(isClosed(date)?' · off day, venues are closed':'')+'. Choose a card to list those venues.</p>'+bar+'<div class="kpis">'+cards+'</div><h4 class="kl">'+(ui.dbType?esc(ui.dbType)+' venues':'All free venues')+' · '+shown.length+' free</h4>'+list+'</section>';
}
function ensure(){
  var sl=slotList();
  if(S.users.length&&!S.users.some(function(u){return u.id===ui.userId}))ui.userId=S.users[0].id;
  if(!ui.avFrom||!slotById(ui.avFrom))ui.avFrom=sl.length?sl[0].id:null;
  if(!ui.avTo||!slotById(ui.avTo))ui.avTo=sl.length?sl[Math.min(1,sl.length-1)].id:null;
  if(!ui.dbFrom||!slotById(ui.dbFrom)){ui.dbFrom=dbDefault();ui.dbTo=ui.dbFrom}
  if(!ui.dbTo||!slotById(ui.dbTo))ui.dbTo=ui.dbFrom;
  if(!ui.lnFrom||!slotById(ui.lnFrom))ui.lnFrom=ui.avFrom;
  if(!ui.lnTo||!slotById(ui.lnTo))ui.lnTo=ui.avTo;
  if(!ui.rqFrom||!slotById(ui.rqFrom))ui.rqFrom=ui.avFrom;
  if(!ui.rqTo||!slotById(ui.rqTo))ui.rqTo=ui.avTo;
  if(!ui.ttDept||!deptById(ui.ttDept))ui.ttDept=S.depts.length?S.depts[0].id:null;
}
var NAVI={
  grid:'<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/>',
  building:'<path d="M4 21V5l8-3 8 3v16M9 21v-5h6v5M8 9h2M14 9h2M8 13h2M14 13h2"/>',
  cal:'<path d="M3 5h18v16H3zM3 10h18M8 3v4M16 3v4"/>',
  chart:'<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  book:'<path d="M4 4h10a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4zM4 16a4 4 0 0 1 4-4h10"/>',
  shield:'<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  sliders:'<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4"/>'
};
function curVr(){var pend=S.vreqs.filter(function(q){return q.status==='pending'&&q.date>=today&&myDepts().indexOf(q.ownerDeptId)>-1}).length;return ui.vrView||(pend?'inbox':'request')}
function menuFor(r){
  var pend=S.events.filter(function(e){return e.status==='pending'}).length,inbox=vrAlerts().length;
  var evb=canApprove()&&pend?pend:0;
  var I=function(label,tab,sub,badge,on){return {label:label,tab:tab,sub:sub||null,badge:badge||0,on:on||null}};
  var ov=I('Overview','overview');
  var trk=['Academic tracker','chart',[I('Weekly plan','track',{trView:'plan'}),I('Progress report','track',{trView:'report'}),I('Leaderboard','track',{trView:'board'})]];
  var syU=I('Fortnightly update','syl',{sylView:'update'}),syR=I('Coverage report','syl',{sylView:'report'});
  var G=function(id,label,icon,items){return {id:id,label:label,icon:icon,items:items}};
  var T=function(t){return G('trk',t[0],t[1],t[2])};
  if(r==='admin')return [{solo:ov},
    G('ven','Venues','building',[I('Availability','avail'),I('Events and bookings','events',null,evb),I('Venue requests','inbox',null,inbox)]),
    G('tt','Timetables','cal',[I('Timetables','timetable'),I('Rooms by class','classes'),I('Class changes','changes')]),
    T(trk),
    G('syl','Syllabus tracker','book',[syU,syR]),
    G('acs','Academic setup','sliders',[['prog','Programmes'],['term','Academic session'],['subj','Subjects']].map(function(x){return I(x[1],'masters',{mtab:x[0]})})),
    G('mas','Masters','sliders',[['depts','Departments'],['classes','Years & sections'],['slots','Time slots'],['bld','Buildings'],['floors','Floors'],['res','Venues'],['users','Users'],['alloc','Allocation'],['track','Tracker mapping'],['loads','Load types'],['offdays','Off days']].map(function(x){return I(x[1],'masters',{mtab:x[0]})})),
    G('adm','Administration','shield',[I('Activity log','audit')])];
  if(r==='hod')return [{solo:ov},
    G('ven','Venues','building',[I('Availability','avail'),I('Request a venue','venues',{vrView:'request'},0,function(){return ui.tab==='venues'&&curVr()==='request'}),I('Requests to decide','venues',{vrView:'inbox'},inbox,function(){return ui.tab==='venues'&&curVr()==='inbox'}),I('Lend my venue','venues',{vrView:'lend'},0,function(){return ui.tab==='venues'&&curVr()==='lend'}),I('Events','events',null,evb)]),
    G('tt','Timetables','cal',[I('My timetable','timetable'),I('Rooms by class','classes'),I('Class changes','changes')]),
    T(trk),
    G('syl','Syllabus tracker','book',[syU,syR])];
  if(r==='head')return [{solo:ov},
    G('ven','Venues','building',[I('Find a venue','avail'),I('Events','events',null,evb)]),
    G('tt','Timetables','cal',[I('Rooms by class','classes'),I('Class changes','changes')]),
    T(trk),
    G('syl','Syllabus tracker','book',[syR])];
  if(r==='viewer')return [{solo:I('Dashboard','dash')},{solo:I('Find a venue','avail')}];
  return [{solo:ov},G('ven','Venues','building',[I('Find a venue','avail'),I('Events','events',null,evb)]),G('tt','Timetables','cal',[I('Rooms by class','classes')])];
}
function navItems(m){var o=[];m.forEach(function(g){if(g.solo)o.push(g.solo);else g.items.forEach(function(i){o.push(i)})});return o}
function navActive(i){
  if(i.on)return i.on();
  if(ui.tab!==i.tab)return false;
  if(!i.sub)return true;
  return Object.keys(i.sub).every(function(k){return ui[k]===i.sub[k]});
}
function tabsFor(r){return navItems(menuFor(r)).map(function(i){return [i.tab,i.label]})}
function navHTML(r){
  var m=menuFor(r),ico=function(k){return '<svg class="ni" viewBox="0 0 24 24" aria-hidden="true">'+(NAVI[k]||NAVI.grid)+'</svg>'};
  var itemHTML=function(i,idx){
    var on=navActive(i);
    return '<button class="nv'+(on?' on':'')+'" data-act="nav" data-tab="'+i.tab+'" data-sub="'+esc(i.sub?JSON.stringify(i.sub):'')+'"'+(on?' aria-current="page"':'')+'><span>'+esc(i.label)+'</span>'+(i.badge?'<span class="count">'+i.badge+'</span>':'')+'</button>';
  };
  return '<nav class="sidenav" aria-label="Main">'+m.map(function(g){
    if(g.solo){var on=navActive(g.solo);return '<button class="nv solo'+(on?' on':'')+'" data-act="nav" data-tab="'+g.solo.tab+'" data-sub=""'+(on?' aria-current="page"':'')+'>'+ico(g.solo.tab==='overview'?'grid':'building')+'<span>'+esc(g.solo.label)+'</span></button>'}
    var has=g.items.some(navActive),open=ui.navOpen[g.id]===undefined?has:ui.navOpen[g.id];
    if(has&&ui.navOpen[g.id]===undefined)open=true;
    var tot=g.items.reduce(function(a,i){return a+(i.badge||0)},0);
    return '<div class="ng'+(open?' open':'')+(has?' has':'')+'"><button class="ngh" data-act="navgrp" data-g="'+g.id+'" aria-expanded="'+open+'">'+ico(g.icon)+'<span>'+esc(g.label)+'</span>'+(!open&&tot?'<span class="count">'+tot+'</span>':'')+'<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>'+(open?'<div class="ngi">'+g.items.map(itemHTML).join('')+'</div>':'')+'</div>';
  }).join('')+'</nav>';
}

/* ---------- small html pieces ---------- */
var tcode=function(t){return '<span class="tcode">'+TC[t]+'</span>'};
function dtag(id){var d=deptById(id);return d?'<span class="dtag" style="--h:'+d.h+'">'+esc(d.code)+'</span>':'<span class="dtag central">Central pool</span>'}
function awayNote(resId,date,win){
  var seen={},out=[];win.forEach(function(id){var a=awayAt(resId,date,id);if(a&&!seen[a.t.id]){seen[a.t.id]=1;out.push(esc(classLabel(a.t.classId))+' ('+esc(a.rel.reason.toLowerCase())+')')}});
  return out.length?'<div class="meta">Normally in use: '+out.join(', ')+' is away.</div>':'';
}
function statusBadge(s){return s==='confirmed'?'<span class="badge b-ok">Confirmed</span>':s==='pending'?'<span class="badge b-wait">Awaiting approval</span>':'<span class="badge b-no">Declined</span>'}
var fld=function(label,inner,cls){return '<label class="fld '+(cls||'')+'"><span>'+label+'</span>'+inner+'</label>'};
var tin=function(n,v,x){return '<input id="f-'+n+'" name="'+n+'" value="'+esc(v)+'" '+(x||'')+'>'};
var sel=function(n,opts,v){return '<select id="f-'+n+'" name="'+n+'">'+opts.map(function(o){return '<option value="'+esc(o[0])+'"'+(String(o[0])===String(v)?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select>'};
var slotOpts=function(){return slotList().filter(function(s){return !s.isBreak}).map(function(s){return [s.id,s.label+'  '+s.start+'–'+s.end]})};
var deptOpts=function(central){return (central?[['',central]]:[]).concat(S.depts.map(function(d){return [d.id,d.code+' – '+d.name]}))};
var emptyBox=function(m){return '<div class="empty">'+m+'</div>'};
var legend='<div class="legend"><span><i style="background:var(--free-soft);border-color:var(--free-line)"></i>Free</span><span><i style="background:hsl(205 var(--dept-s) var(--dept-l))"></i>Class (department colour)</span><span><i style="background:var(--event-bg);border-color:var(--event)"></i>Event</span><span><i style="background:var(--free-bg);border-color:var(--free)"></i>Free, class away</span></div>';

/* ---------- views ---------- */
function vOverview(){
  var u=me(),sl=slotList(),nowD=new Date(),m=nowD.getHours()*60+nowD.getMinutes();
  var cur=sl.filter(function(s){return toMin(s.start)<=m&&m<toMin(s.end)})[0];
  var next=sl.filter(function(s){return toMin(s.start)>m})[0];
  var freeNow=cur?S.resources.filter(function(r){return !busyAt(r.id,today,cur.id)}):[];
  var up=S.events.filter(function(e){return e.date>=today&&e.status!=='rejected'}).sort(function(a,b){return a.date.localeCompare(b.date)}).slice(0,6);
  var weekEv=S.events.filter(function(e){return e.date>=today&&e.date<=addDays(today,6)&&e.status!=='rejected'}).length;
  var pend=S.events.filter(function(e){return e.status==='pending'}).length;
  var perWeek=6*sl.filter(function(s){return !s.isBreak}).length;
  var bars=S.depts.map(function(d){
    var rs=S.resources.filter(function(r){return r.deptId===d.id});
    var used=S.tt.filter(function(t){return rs.some(function(r){return r.id===t.resId})}).length;
    var cap=rs.length*perWeek,p=cap?Math.round(used/cap*100):0;
    return '<div class="row"><div class="lbl"><span>'+dtag(d.id)+' '+esc(d.name)+'</span><span class="mono muted">'+rs.length+' rooms · '+p+'%</span></div><div class="track"><div class="fill" style="--h:'+d.h+';width:'+p+'%"></div></div></div>';
  }).join('');
  var central=S.resources.filter(function(r){return !r.deptId}).length;
  var freeHtml;
  if(cur&&cur.isBreak){freeHtml='<p class="note">'+esc(cur.label)+' ('+cur.start+'–'+cur.end+') is a break. No classes run; every venue is quiet until the next period.</p>'}
  else if(cur){
    freeHtml='<p class="note" style="margin:0 0 8px">'+esc(cur.label)+' is running now ('+cur.start+'–'+cur.end+'). '+freeNow.length+' of '+S.resources.length+' venues are free.</p>'+
      (dow(today)===0?'<p class="note">Sunday: no classes are scheduled.</p>':'')+
      '<div class="chips">'+freeNow.slice(0,16).map(function(r){return '<span class="chip">'+esc(r.name)+'</span>'}).join('')+(freeNow.length>16?'<button class="link" data-act="seefree" data-slot="'+cur.id+'">+'+(freeNow.length-16)+' more</button>':'')+'</div><p style="margin:10px 0 0"><button class="link" data-act="seefree" data-slot="'+cur.id+'">Filter by building, floor or type in Availability →</button></p>';
  } else if(next){freeHtml='<p class="note">No period is running. The next one, '+esc(next.label)+', starts at '+next.start+'. Open Availability to plan ahead.</p>'}
  else {freeHtml='<p class="note">Today\'s periods are over. Open Availability to check tomorrow.</p>'}
  return '<div class="head"><div><h2>Good to see you, '+esc(u.name.split(' (')[0])+'</h2><p>'+({admin:'Set up masters, allocate venues to departments and keep an eye on usage.',hod:'Plan your department’s daily and weekly timetable on the venues allocated to you.',head:'See which halls, labs and theatres are free and approve event requests.',stakeholder:'Find a free venue for your event and send a booking request.'})[u.role]+'</p></div></div>'+
  '<div class="strip"><div><b>'+S.resources.length+'</b><span>Venues in inventory</span></div><div><b>'+central+'</b><span>Unallocated, open for events</span></div><div><b>'+weekEv+'</b><span>Events in the next 7 days</span></div><div><b>'+pend+'</b><span>Requests awaiting approval</span></div></div>'+
  alertsHTML()+vDashAvail()+'<div class="cols"><section class="panel"><h3>Upcoming events</h3>'+(up.length?'<ul class="list">'+up.map(function(e){var r=resById(e.resId);return '<li><span><b>'+esc(e.title)+'</b><br><span class="note">'+esc(r?r.name:'Removed venue')+' · '+fmtDate(e.date)+' · <span class="mono">'+timeRange(e.slotIds)+'</span></span></span>'+statusBadge(e.status)+'</li>'}).join('')+'</ul>':emptyBox('No events are booked yet. Use Availability to book one.'))+'</section></div>'+
  lentToPanel()+'<section class="panel"><h3>Weekly timetable load by department</h3>'+(S.depts.length?'<div class="ub">'+bars+'</div>':emptyBox('Add departments in Masters.'))+'<p class="note" style="margin-bottom:0">Share of the '+perWeek+' weekly slots per venue that have a class scheduled.</p></section>';
}

function freedCmp(a,b){return a.r.date.localeCompare(b.r.date)||(slotById(a.t.slotId)||{start:''}).start.localeCompare((slotById(b.t.slotId)||{start:''}).start)}
function autoFreed(){
  var out=[];
  for(var k=0;k<7;k++){var dd=addDays(today,k),w=dow(dd);if(w<1)continue;
    S.tt.forEach(function(t){if(t.day!==w-1||relRow(t.id,dd))return;var a=offAway(t,dd);if(a&&!a.weekend)out.push({r:{date:dd,reason:a.reason,note:'off day'},t:t})})}
  return out;
}
function chTargets(){
  var u=me(),dept=u.role==='hod'?hodDept(ui.chDept):ui.chDept,out=[];
  if(!dept||!ui.chFrom||!ui.chTo||ui.chTo<ui.chFrom)return out;
  var sl=slotList().map(function(x){return x.id}),a=sl.indexOf(ui.chSlotA),b=sl.indexOf(ui.chSlotB);if(a<0)a=0;if(b<0)b=sl.length-1;if(a>b){var tmp=a;a=b;b=tmp}
  var win=sl.slice(a,b+1);
  for(var d=ui.chFrom,n=0;d<=ui.chTo&&n<63;d=addDays(d,1),n++){var w=dow(d);if(w===0)continue;
    S.tt.forEach(function(t){
      if(t.day!==w-1||win.indexOf(t.slotId)<0)return;
      if(ui.chClass&&t.classId!==ui.chClass)return;
      var c=classById(t.classId);if(!c||c.deptId!==dept)return;
      if(relFor(t.id,d))return;
      out.push({t:t,date:d});
    });
  }
  return out;
}
function vChanges(){
  var u=me(),sl=slotList();
  if(!sl.length)return emptyBox('No time slots are defined yet.');
  if(u.role!=='hod'&&(!ui.chDept||!deptById(ui.chDept)))ui.chDept=S.depts.length?S.depts[0].id:null;
  var cs=slotOpts();
  if(!ui.chSlotA||!slotById(ui.chSlotA)||isBrk(ui.chSlotA))ui.chSlotA=cs.length?cs[0][0]:sl[0].id;
  if(!ui.chSlotB||!slotById(ui.chSlotB)||isBrk(ui.chSlotB))ui.chSlotB=cs.length?cs[cs.length-1][0]:sl[sl.length-1].id;
  var dept=u.role==='hod'?hodDept(ui.chDept):ui.chDept;
  if(ui.chClass&&(!classById(ui.chClass)||classById(ui.chClass).deptId!==dept))ui.chClass='';
  var cls=classesOf(dept),tg=chTargets();
  var f='<form class="panel" data-chform="1" novalidate><h3>Release scheduled classes</h3><p class="note" style="margin:0 0 12px">Use this when a class is somewhere else on a particular day: an industrial visit, a placement drive, a seminar, an exam. Their regular room shows as free on those dates, so anyone who is allowed to book can use it. The weekly timetable itself does not change.</p><div class="filters">'+
    ((u.role==='hod'&&myDepts().length<2)?'':'<label>Department<select data-set="chDept">'+S.depts.filter(function(d){return u.role!=='hod'||myDepts().indexOf(d.id)>-1}).map(function(d){return '<option value="'+d.id+'"'+(d.id===dept?' selected':'')+'>'+esc(d.name)+'</option>'}).join('')+'</select></label>')+
    '<label>Year and section<select name="cls" data-set="chClass"><option value="">All sections of the department</option>'+cls.map(function(c){return '<option value="'+c.id+'"'+(c.id===ui.chClass?' selected':'')+'>'+esc(classFull(c))+'</option>'}).join('')+'</select></label>'+
    '<label>From date<input type="date" name="from" value="'+ui.chFrom+'" data-set="chFrom" required></label>'+
    '<label>To date<input type="date" name="to" value="'+ui.chTo+'" data-set="chTo" required></label>'+
    '<label>From period<select data-set="chSlotA">'+slotOpts().map(function(o){return '<option value="'+o[0]+'"'+(o[0]===ui.chSlotA?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select></label>'+
    '<label>To period<select data-set="chSlotB">'+slotOpts().map(function(o){return '<option value="'+o[0]+'"'+(o[0]===ui.chSlotB?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select></label>'+
    '<label>Reason<select name="reason" data-set="chReason">'+REASONS.map(function(x){return '<option'+(x===ui.chReason?' selected':'')+'>'+x+'</option>'}).join('')+'</select></label>'+
    '<label>Note (where, who)<input type="text" name="note" maxlength="300" value="'+esc(ui.chNote)+'" data-set="chNote" placeholder="e.g. Visit to Infosys, Pune" style="min-width:220px"></label></div>'+
    '<p class="note" style="margin:12px 0"><b>'+tg.length+'</b> scheduled class'+(tg.length===1?'':'es')+' will be released'+(ui.chTo<ui.chFrom?'. The end date is before the start date.':(tg.length?' ('+tg.slice(0,3).map(function(x){var v=resById(x.t.resId),s=slotById(x.t.slotId);return esc(ttLabel(x.t))+' '+fmtDate(x.date).split(',')[0]+' '+(s?s.start:'')+' '+(v?esc(v.name):'')}).join('; ')+(tg.length>3?'; …':'')+')':'. Nothing is scheduled for this selection, or it is already released.'))+'</p>'+
    '<button class="btn primary" type="submit"'+(tg.length?'':' disabled')+'>Release '+tg.length+' class'+(tg.length===1?'':'es')+'</button></form>';
  var up=S.releases.filter(function(r){return r.date>=today}).map(function(r){var t=S.tt.filter(function(x){return x.id===r.ttId})[0];return t?{r:r,t:t}:null}).filter(Boolean).sort(function(a,b){return a.r.date.localeCompare(b.r.date)});
  var rows=up.map(function(x){var v=resById(x.t.resId),s=slotById(x.t.slotId);
    return '<tr><td class="mono" style="white-space:nowrap">'+fmtDate(x.r.date)+'</td><td class="mono" style="white-space:nowrap">'+(s?s.start+'–'+s.end:'')+'</td><td>'+(v?tcode(v.type)+esc(v.name):'Removed venue')+'</td><td>'+esc(ttLabel(x.t))+'<br><span class="note">'+esc(x.t.title)+'</span></td><td><b>'+esc(x.r.reason)+'</b>'+(x.r.note?'<br><span class="note">'+esc(x.r.note)+'</span>':'')+'</td><td class="note">'+esc(x.r.by)+'</td><td class="act">'+(canRelease(x.t)?'<button class="btn sm" data-act="unrel" data-id="'+x.r.id+'">Restore class</button>':'')+'</td></tr>'}).join('');
  var list='<section><h3 style="margin-bottom:10px">Upcoming released classes</h3>'+(up.length?'<div class="scroll"><table class="tbl"><thead><tr><th>Date</th><th>Time</th><th>Venue freed</th><th>Class</th><th>Reason</th><th>Released by</th><th></th></tr></thead><tbody>'+rows+'</tbody></table></div>':emptyBox('Nothing is released yet.'))+'</section>';
  return '<div class="head"><div><h2>Class changes</h2><p>Mark classes that will not use their regular room on a given date so the space can be reused. If every class of a section is released on a day, that day also shows as an off day in the Academic tracker calendar.</p></div></div>'+f+list;
}

function vAvail(){
  var sl=slotList(),date=ui.avDate;
  if(!sl.length)return emptyBox('No time slots are defined yet. Ask the administrator to add them in Masters.');
  var win=slotRange(ui.avFrom,ui.avTo).map(function(s){return s.id});
  var cap=+ui.avCap||0;
  var rs=S.resources.filter(function(r){return (!ui.avType||r.type===ui.avType)&&(!ui.avBld||r.buildingId===ui.avBld)&&(!ui.avFl||r.floorId===ui.avFl)&&r.capacity>=cap}).sort(function(a,b){return TYPES.indexOf(a.type)-TYPES.indexOf(b.type)||a.capacity-b.capacity});
  var free=rs.filter(function(r){return win.every(function(id){return !busyAt(r.id,date,id)})});
  var first=slotById(win[0]),last=slotById(win[win.length-1]);
  var filters='<div class="panel"><div class="filters">'+
    '<label>Date<input type="date" id="av-date" value="'+date+'" data-set="avDate"></label>'+
    '<div class="seg"><button class="btn sm" data-act="avday" data-n="-1">Prev day</button><button class="btn sm" data-act="avday" data-n="0">Today</button><button class="btn sm" data-act="avday" data-n="1">Next day</button></div>'+
    '<label>From<select id="av-from" data-set="avFrom">'+slotOpts().map(function(o){return '<option value="'+o[0]+'"'+(o[0]===ui.avFrom?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select></label>'+
    '<label>To<select id="av-to" data-set="avTo">'+slotOpts().map(function(o){return '<option value="'+o[0]+'"'+(o[0]===ui.avTo?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select></label>'+
    '<label>Venue type<select id="av-type" data-set="avType"><option value="">All types</option>'+TYPES.map(function(t){return '<option'+(t===ui.avType?' selected':'')+'>'+t+'</option>'}).join('')+'</select></label>'+
    '<label>Building<select id="av-bld" data-set="avBld"><option value="">All buildings</option>'+bldOpts().map(function(o){return '<option value="'+o[0]+'"'+(o[0]===ui.avBld?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select></label>'+
    '<label>Floor<select id="av-fl" data-set="avFl"><option value="">All floors</option>'+floorOpts().map(function(o){return '<option value="'+o[0]+'"'+(o[0]===ui.avFl?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select></label>'+
    '<label>Seats needed<input type="number" id="av-cap" min="0" step="10" placeholder="Any" value="'+esc(ui.avCap)+'" data-set="avCap" style="width:110px"></label>'+
    '</div></div>';
  var cards=free.length?'<div class="cards">'+free.map(function(r){
    return '<div class="card vfree"><h4>'+tcode(r.type)+esc(r.name)+'</h4><div class="meta">'+esc(r.type)+' · '+esc(locStr(r))+'</div><div><b class="mono">'+r.capacity+'</b> seats · '+dtag(r.deptId)+'</div><div class="meta">'+esc(r.equipment||'No equipment listed')+'</div>'+
      awayNote(r.id,date,win)+(canBook()?'<div><button class="btn primary sm" data-act="book" data-res="'+r.id+'" data-from="'+win[0]+'" data-to="'+win[win.length-1]+'">Book for this window</button></div>':'')+'</div>';
  }).join('')+'</div>':emptyBox('Nothing matches for the whole window. Try fewer periods, a smaller seat count or another date.');
  var head='<tr><th class="rh">Venue</th>'+sl.map(function(s){return '<th class="'+(win.indexOf(s.id)>-1?'hl':'')+'">'+esc(s.label)+'<small>'+s.start+'–'+s.end+'</small></th>'}).join('')+'</tr>';
  var body=rs.map(function(r){
    return '<tr><th class="rh">'+tcode(r.type)+esc(r.name)+'<small>'+r.capacity+' seats · '+(deptById(r.deptId)?deptById(r.deptId).code:'Central')+'</small></th>'+sl.map(function(s){
      if(s.isBreak)return '<td><div class="cell brk">Break</div></td>';
      var b=busyAt(r.id,date,s.id);
      if(!b){var aw=awayAt(r.id,date,s.id);return '<td><'+(canBook()?'button data-act="book" data-res="'+r.id+'" data-from="'+s.id+'" data-to="'+s.id+'" class="cell free vfree pick'+(aw?' rel':'')+'" title="Book '+esc(r.name)+' at '+s.start+(aw?' (class away: '+esc(classLabel(aw.t.classId)+', '+aw.rel.reason)+')':'')+'"':'div class="cell free vfree'+(aw?' rel':'')+'"'+(aw?' title="'+esc('Class away: '+classLabel(aw.t.classId)+', '+aw.rel.reason)+'"':''))+'><i>Free</i>'+(aw?'<em>'+esc(classLabel(aw.t.classId))+' away</em>':'')+'</'+(canBook()?'button':'div')+'></td>'}
      if(b.kind==='closed')return '<td><div class="cell brk" title="Off day: venues open once it is converted to a working day">Off day</div></td>';
      if(b.kind==='class'){var d=deptById(r.deptId);return '<td><div class="cell cls" style="--h:'+(d?d.h:200)+'" title="'+esc(b.e.title+(b.e.faculty?' · '+b.e.faculty:''))+'"><b>'+esc(ttLabel(b.e))+'</b><span>'+esc(b.e.title)+'</span></div></td>'}
      return '<td><div class="cell ev"><b>'+esc(b.ev.title)+'</b><span>'+(b.ev.status==='pending'?'Requested':'Event')+'</span></div></td>';
    }).join('')+'</tr>';
  }).join('');
  return '<div class="head"><div><h2>'+(me().role==='hod'||me().role==='admin'?'Availability':'Find a venue')+'</h2><p>Pick a date and a window of periods. Free means no class in the weekly timetable and no event booked.</p></div></div>'+filters+
    '<section><h3 style="margin-bottom:10px">'+free.length+' free from '+first.start+' to '+last.end+' on '+fmtDate(date)+'</h3>'+(isClosed(date)?'<p class="note">'+fmtDate(date)+' is an off day, so venues are closed. The administrator can convert it to a working day in the Academic tracker calendar.</p>':'')+cards+'</section>'+
    '<section><div class="head" style="margin-bottom:8px"><h3>Day view</h3>'+legend+'</div>'+(rs.length?'<div class="scroll"><table class="grid"><thead>'+head+'</thead><tbody>'+body+'</tbody></table></div>':emptyBox('No venue matches these filters.'))+'</section>';
}

function evRow(e){
  var r=resById(e.resId),k='ev:'+e.id,mine=e.by===me().name,lender=e.lentDeptId&&me().role==='hod'&&myDepts().indexOf(e.lentDeptId)>-1;
  var acts='';
  if(e.status==='pending'&&canApprove())acts+='<button class="btn sm primary" data-act="approve" data-id="'+e.id+'">Approve</button> <button class="btn sm" data-act="reject" data-id="'+e.id+'">Decline</button> ';
  if(canApprove()||mine||lender)acts+='<button class="btn sm danger" data-act="del" data-k="'+k+'">'+(ui.confirm===k?'Confirm cancel':'Cancel event')+'</button>';
  return '<tr><td class="mono" style="white-space:nowrap">'+fmtDate(e.date)+'</td><td class="mono" style="white-space:nowrap">'+timeRange(e.slotIds)+'</td><td>'+(r?tcode(r.type)+esc(r.name):'Removed venue')+'</td><td><b>'+esc(e.title)+'</b>'+(e.notes?'<br><span class="note">'+esc(e.notes)+'</span>':'')+'</td><td>'+esc(e.by)+(e.lentDeptId?'<br><span class="note">Lent by '+(deptById(e.lentDeptId)?esc(deptById(e.lentDeptId).code):'')+(e.lentBy?' · '+esc(e.lentBy):'')+'</span>':'')+'<br><span class="note">'+(e.attendees||'–')+' expected</span></td><td>'+statusBadge(e.status)+'</td><td class="act">'+acts+'</td></tr>';
}
/* ---------- lending a department's venue ---------- */
function hodOf(deptId){return S.users.filter(function(u){return u.role==='hod'&&deptIdsOf(u).indexOf(deptId)>-1})[0]||null}
function lendToHTML(cur){
  var u=me(),o='<option value="">Choose who it is for…</option>',ds=S.depts.filter(function(d){return myDepts().indexOf(d.id)<0}),hs=S.users.filter(function(x){return x.role==='hod'&&x.id!==u.id&&x.deptId&&myDepts().indexOf(x.deptId)<0});
  o+='<optgroup label="Department">'+ds.map(function(d){var h=hodOf(d.id);return '<option value="d:'+d.id+'"'+(cur==='d:'+d.id?' selected':'')+'>'+esc(d.code+' – '+d.name+(h?' (HoD: '+h.name+')':''))+'</option>'}).join('')+'</optgroup>';
  o+='<optgroup label="Head of department">'+hs.map(function(h){return '<option value="h:'+h.id+'"'+(cur==='h:'+h.id?' selected':'')+'>'+esc(h.name+' · '+deptLabel(deptIdsOf(h)))+'</option>'}).join('')+'</optgroup>';
  o+='<optgroup label="Someone else"><option value="x"'+(cur==='x'?' selected':'')+'>Faculty, guest or organisation (type the name below)</option></optgroup>';
  return '<select id="f-toWho" name="toWho">'+o+'</select>';
}
function openLend(resId,from,to,date){
  open('lend',{resId:resId,date:date||ui.lnDate,from:from||ui.lnFrom,to:to||ui.lnTo,toWho:'',forName:'',title:'',attendees:'',notes:''});
}
function vLend(){
  var u=me(),md=myDepts(),d=deptById(u.deptId),sl=slotList(),lbl=deptLabel(md);
  var head='<div class="head"><div><h2>Lend my venue</h2><p>When one of your department’s venues is free, book it for an outside guest, another department or a head of department without waiting for a request. It is confirmed straight away and the slot is blocked for everyone else.</p></div></div>';
  if(!d)return head+emptyBox('No department is linked to this account. Ask the administrator to set it in Masters → Users.');
  var own=S.resources.filter(function(r){return md.indexOf(r.deptId)>-1});
  if(!own.length)return head+emptyBox(esc(lbl)+' has no venues yet. The administrator can allocate venues in Masters → Allocation.');
  if(!sl.length)return head+emptyBox('No time slots are defined yet.');
  var date=ui.lnDate,win=slotRange(ui.lnFrom,ui.lnTo).map(function(s){return s.id});
  var rs=own.filter(function(r){return !ui.lnType||r.type===ui.lnType}).sort(function(a,b){return TYPES.indexOf(a.type)-TYPES.indexOf(b.type)||a.capacity-b.capacity});
  var free=rs.filter(function(r){return win.every(function(id){return !busyAt(r.id,date,id)})});
  var first=slotById(win[0]),last=slotById(win[win.length-1]);
  var opt=function(v){return slotOpts().map(function(o){return '<option value="'+o[0]+'"'+(o[0]===v?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')};
  var filters='<div class="panel"><div class="filters">'+
    '<label>Date<input type="date" id="ln-date" value="'+date+'" data-set="lnDate"></label>'+
    '<label>From<select id="ln-from" data-set="lnFrom">'+opt(ui.lnFrom)+'</select></label>'+
    '<label>To<select id="ln-to" data-set="lnTo">'+opt(ui.lnTo)+'</select></label>'+
    '<label>Venue type<select id="ln-type" data-set="lnType"><option value="">All types</option>'+TYPES.filter(function(t){return own.some(function(r){return r.type===t})}).map(function(t){return '<option'+(t===ui.lnType?' selected':'')+'>'+t+'</option>'}).join('')+'</select></label>'+
    '</div></div>';
  var cards;
  if(date<today)cards=emptyBox('That date has passed. Choose today or a later date.');
  else if(!win.length)cards=emptyBox('Choose a time that is not a break.');
  else cards=free.length?'<div class="cards">'+free.map(function(r){
    return '<div class="card vfree"><h4>'+tcode(r.type)+esc(r.name)+'</h4><div class="meta">'+esc(r.type)+' · '+esc(locStr(r))+'</div><div><b class="mono">'+r.capacity+'</b> seats'+(md.length>1?' · '+dtag(r.deptId):'')+'</div><div class="meta">'+esc(r.equipment||'No equipment listed')+'</div>'+awayNote(r.id,date,win)+'<div><button class="btn primary sm" data-act="lend" data-res="'+r.id+'">Lend this venue</button></div></div>';
  }).join('')+'</div>':emptyBox('None of '+esc(lbl)+'’s venues is free for the whole of that time. Try another time or date.');
  var out=S.events.filter(function(e){return md.indexOf(e.lentDeptId)>-1&&e.date>=today}).sort(function(a,b){return a.date.localeCompare(b.date)});
  var th='<thead><tr><th>Date</th><th>Time</th><th>Venue</th><th>Event</th><th>Lent to</th><th>Status</th><th></th></tr></thead>';
  var list='<section><h3 style="margin-bottom:10px">Lent out by '+esc(lbl)+'</h3>'+(out.length?'<div class="scroll"><table class="tbl">'+th+'<tbody>'+out.map(evRow).join('')+'</tbody></table></div>':emptyBox('Nothing lent out yet.'))+'</section>';
  var sub=(date>=today&&win.length)?'<h3 style="margin-bottom:10px">'+free.length+' of '+rs.length+' venue'+(rs.length===1?'':'s')+' free from '+first.start+' to '+last.end+' on '+fmtDate(date)+'</h3>':'';
  return head+filters+'<section>'+sub+cards+'</section>'+list;
}
function lentToPanel(){
  var u=me();if(u.role!=='hod'||!u.deptId)return '';
  var up=S.events.filter(function(e){return myDepts().indexOf(e.forDeptId)>-1&&e.date>=today}).sort(function(a,b){return a.date.localeCompare(b.date)}).slice(0,8);
  return '<section class="panel"><h3>Venues lent to your department</h3>'+(up.length?'<ul class="list">'+up.map(function(e){var r=resById(e.resId),ld=deptById(e.lentDeptId);return '<li><span><b>'+esc(e.title)+'</b><br><span class="note">'+esc(r?r.name:'Removed venue')+' · '+fmtDate(e.date)+' · <span class="mono">'+timeRange(e.slotIds)+'</span>'+(ld?' · lent by '+esc(ld.code):'')+'</span></span></li>'}).join('')+'</ul>':'<p class="note" style="margin:0">No other department has lent you a venue yet.</p>')+'</section>';
}


/* ---------- requesting a venue from another department ---------- */
function reqClass(q){return q.classId&&classById(q.classId)?classLabel(q.classId):'<span class="note">–</span>'}
function vrAlerts(){
  var u=me();if(!u||(u.role!=='hod'&&u.role!=='admin'))return [];
  var md=myDepts(),admin=u.role==='admin',out=[];
  S.vreqs.forEach(function(q){
    var owner=admin?!q.ownerDeptId:md.indexOf(q.ownerDeptId)>-1;
    if(owner&&q.status==='pending'&&q.date>=today)out.push({k:'pending',q:q});
    if((admin||owner)&&!q.ownerSeen&&(q.status==='released'||q.status==='cancelled'))out.push({k:q.status,q:q,side:'own'});
    if(q.requestedById===u.id&&!q.requesterSeen&&(q.status==='approved'||q.status==='rejected'))out.push({k:q.status,q:q,side:'req'});
  });
  return out.sort(function(a,b){return (a.k==='pending'?0:1)-(b.k==='pending'?0:1)||a.q.date.localeCompare(b.q.date)});
}
function alertsHTML(){
  var al=vrAlerts(),rem=trReminder()+sylReminder();if(!al.length)return rem?'<section class="alerts" aria-label="Reminders">'+rem+'</section>':'';
  var rows=al.map(function(a){
    var q=a.q,r=resById(q.resId),vn='<b>'+esc(r?r.name:'a venue')+'</b>',when=fmtDate(q.date)+', <span class="mono">'+timeRange(q.slotIds)+'</span>',cl=q.classId&&classById(q.classId)?' for <b>'+esc(classLabel(q.classId))+'</b>':'',cls,ic,txt,btn='';
    var dis='<button class="btn sm" data-act="vrseen" data-id="'+q.id+'" data-side="'+(a.side||'')+'">Dismiss</button>';
    if(a.k==='pending'){cls='a-warn';ic='!';txt='<b>'+esc(q.requestedBy)+'</b> ('+esc((deptById(q.fromDeptId)||{}).code||'')+') is asking for '+vn+cl+' on '+when+'.'+(q.reason?' <span class="note">“'+esc(q.reason)+'”</span>':'');btn='<button class="btn primary sm" data-act="vdecide" data-id="'+q.id+'" data-v="approved">Approve</button><button class="btn sm danger" data-act="vdecide" data-id="'+q.id+'" data-v="rejected">Reject</button>'}
    else if(a.k==='released'){cls='a-bad';ic='↩';txt='<b>'+esc(q.requestedBy)+'</b> released '+vn+cl+' on '+when+'. <b>It is free again.</b> Reason: '+esc(q.releaseNote||'programme changed');btn=dis}
    else if(a.k==='cancelled'){cls='a-info';ic='i';txt='<b>'+esc(q.requestedBy)+'</b> withdrew the request for '+vn+cl+' on '+when+'.';btn=dis}
    else if(a.k==='approved'){cls='a-ok';ic='✓';txt='Approved: '+vn+cl+' on '+when+' by <b>'+esc(q.decidedBy)+'</b>.'+(q.remarks?' Remarks: “'+esc(q.remarks)+'”':'');btn=dis}
    else{cls='a-bad';ic='✕';txt='Rejected: '+vn+cl+' on '+when+' by <b>'+esc(q.decidedBy)+'</b>. Remarks: “'+esc(q.remarks||'none')+'”';btn=dis}
    return '<div class="alert '+cls+'" role="alert"><span class="aic" aria-hidden="true">'+ic+'</span><div class="atx">'+txt+'</div><div class="aact">'+btn+'</div></div>';
  }).join('');
  var np=al.filter(function(a){return a.k==='pending'}).length;
  return '<section class="alerts" aria-label="Alerts">'+rem+'<div class="rowhead"><h3>'+(np?np+' venue request'+(np===1?'':'s')+' waiting for you':'Venue request updates')+'</h3><button class="link" data-act="gotoreq">Open venue requests</button></div>'+rows+'</section>';
}
function reqBadge(q){
  var st=q.status==='pending'&&q.date<today?'expired':q.status;
  var m={released:['b-no','Released'],pending:['b-wait','Awaiting decision'],approved:['b-ok','Approved'],rejected:['b-no','Rejected'],cancelled:['b-no','Cancelled'],expired:['b-no','Expired']}[st];
  return '<span class="badge '+m[0]+'">'+m[1]+'</span>';
}
function reqRemarks(q){
  if(q.status==='pending'||q.status==='cancelled')return '<span class="note">'+(q.status==='cancelled'?'Cancelled by the requester':'—')+'</span>';
  var relx=q.status==='released'?'<div><b>Released:</b> '+esc(q.releaseNote)+'</div>':'';
  return relx+'<div>'+(q.remarks?esc(q.remarks):'<span class="note">No remarks</span>')+'</div><div class="note">'+esc(q.decidedBy)+(q.decidedAt?' · '+esc(new Date(q.decidedAt).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})):'')+'</div>';
}
function reqVenue(q){var r=resById(q.resId);return r?'<b>'+esc(r.name)+'</b><div class="note">'+esc(r.type)+' · '+r.capacity+' seats</div>':'<span class="note">Removed venue</span>'}
function vVenues(){
  var pend=S.vreqs.filter(function(q){return q.status==='pending'&&q.date>=today&&myDepts().indexOf(q.ownerDeptId)>-1}).length;
  var v=ui.vrView||(pend?'inbox':'request');
  var nav='<div class="seg trnav" role="tablist" aria-label="Venue requests">'+[['request','Request a venue'],['inbox','Requests to decide'+(pend?' ('+pend+')':'')],['lend','Lend my venue']].map(function(x){return '<button class="btn'+(v===x[0]?' on':'')+'" role="tab" aria-selected="'+(v===x[0])+'" data-act="vrview" data-v="'+x[0]+'">'+x[1]+'</button>'}).join('')+'</div>';
  return nav+(v==='inbox'?vInbox():v==='lend'?vLend():vBorrow());
}
/* ---------- activity log (administrator) ---------- */
var AU_ENT={depts:'Department',classes:'Year & section',slots:'Period',buildings:'Building',floors:'Floor',resources:'Venue',users:'User',tt:'Timetable class',releases:'Class change',events:'Event / booking',vreqs:'Venue request',loads:'Load type',holidays:'Off day',wplans:'Weekly plan',unlocks:'Tracker unlock',cgroups:'Lab group',programmes:'Programme',terms:'Term',subjects:'Subject',syllabus:'Syllabus progress',sunlocks:'Syllabus unlock',session:'Sign-in'};
var AU_ACT={create:['b-ok','Added'],update:['b-wait','Changed'],delete:['b-no','Deleted'],login:['b-ok','Sign-in'],login_failed:['b-no','Failed sign-in'],logout:['b-wait','Sign-out'],denied:['b-no','Refused']};
function auQuery(offset,limit){
  var f=ui.auF,p=[];['q','user','entity','action','from','to'].forEach(function(k){if(f[k])p.push(k+'='+encodeURIComponent(f[k]))});
  p.push('limit='+limit,'offset='+offset);return '/api/audit?'+p.join('&');
}
function loadAudit(reset){
  if(ui.auBusy)return;ui.auBusy=true;ui.auErr='';if(reset){ui.auRows=[];ui.auTotal=0}render();
  api('GET',auQuery(reset?0:ui.auRows.length,50)).then(function(r){ui.auRows=reset?r.rows:ui.auRows.concat(r.rows);ui.auTotal=r.total;ui.auBusy=false;render()}).catch(function(e){ui.auBusy=false;ui.auErr=e.message;render()});
}
function auCsv(){
  api('GET',auQuery(0,1000)).then(function(r){
    var q=function(v){v=String(v==null?'':v);return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v};
    var out=[['When (IST)','User','Role','Action','What','Summary','Details'].join(',')];
    r.rows.forEach(function(x){out.push([auWhen(x.at),x.userName,x.role,(AU_ACT[x.action]||[0,x.action])[1],AU_ENT[x.entity]||x.entity,x.summary,JSON.stringify(x.detail)].map(q).join(','))});
    var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([out.join('\n')],{type:'text/csv'}));a.download='activity-log.csv';document.body.appendChild(a);a.click();setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},500);
    toast('Downloaded '+r.rows.length+' entr'+(r.rows.length===1?'y':'ies')+(r.total>r.rows.length?' (the newest 1000 of '+r.total+')':'')+'.');
  }).catch(function(e){toast(e.message,true)});
}
function auWhen(t){return new Date(t).toLocaleString('en-IN',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:'Asia/Kolkata'})}
function auDetail(x){
  var d=x.detail||{},h='';
  if(d.changes)h+='<table class="tbl"><thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead><tbody>'+Object.keys(d.changes).map(function(k){var c=d.changes[k];return '<tr><td class="mono">'+esc(k)+'</td><td>'+esc(auV(c[0]))+'</td><td>'+esc(auV(c[1]))+'</td></tr>'}).join('')+'</tbody></table>';
  if(d.device)h+='<div class="note">Device: '+esc(d.device)+'</div>';
  var rec=d.after||d.before;
  if(rec)h+='<div class="note" style="margin:6px 0 2px">'+(d.after?'Saved values':'Values before deletion')+(d.via?' · '+esc(d.via):'')+'</div><div class="mono" style="font-size:12px;word-break:break-word">'+Object.keys(rec).map(function(k){return esc(k)+': '+esc(auV(rec[k]))}).join(' · ')+'</div>';
  return h||'<span class="note">No further details.</span>';
}
function auV(v){return v===null||v===undefined||v===''?'–':Array.isArray(v)?v.join(', '):typeof v==='object'?JSON.stringify(v):String(v)}
function vAudit(){
  var head='<div class="head"><div><h2>Activity log</h2><p>Every change, sign-in, failed sign-in and refused change, with who did it and when. Entries cannot be edited or deleted and are kept for 18 months. Times are India time.</p></div></div>';
  if(me().role!=='admin')return head+emptyBox('Only administrators can read the activity log.');
  var f=ui.auF;
  var users=S.users.slice().sort(function(a,b){return a.name.localeCompare(b.name)});
  var filters='<div class="panel"><div class="filters">'+
    '<label>Search<input id="au-q" value="'+esc(f.q)+'" placeholder="Name, section, venue, value…"></label>'+
    '<label>User<select id="au-user"><option value="">Everyone</option>'+users.map(function(u){return '<option value="'+esc(u.id)+'"'+(f.user===u.id?' selected':'')+'>'+esc(u.name)+'</option>'}).join('')+'</select></label>'+
    '<label>What<select id="au-entity"><option value="">Everything</option>'+Object.keys(AU_ENT).map(function(k){return '<option value="'+k+'"'+(f.entity===k?' selected':'')+'>'+AU_ENT[k]+'</option>'}).join('')+'</select></label>'+
    '<label>Action<select id="au-action"><option value="">All actions</option>'+Object.keys(AU_ACT).map(function(k){return '<option value="'+k+'"'+(f.action===k?' selected':'')+'>'+AU_ACT[k][1]+'</option>'}).join('')+'</select></label>'+
    '<label>From<input type="date" id="au-from" value="'+esc(f.from)+'"></label><label>To<input type="date" id="au-to" value="'+esc(f.to)+'"></label>'+
    '<button class="btn primary sm" data-act="auapply">Search</button><button class="btn sm" data-act="aureset">Reset</button><button class="btn sm" data-act="aucsv">Download CSV</button></div></div>';
  var rows=ui.auRows.map(function(x){
    var a=AU_ACT[x.action]||['b-wait',x.action],open=ui.auOpen[x.id];
    return '<tr><td class="mono" style="white-space:nowrap">'+esc(auWhen(x.at))+'</td><td><b>'+esc(x.userName||'–')+'</b><div class="note">'+esc(ROLE[x.role]||x.role||'')+'</div></td><td><span class="badge '+a[0]+'">'+a[1]+'</span></td><td>'+(x.entity?'<span class="note">'+esc(AU_ENT[x.entity]||x.entity)+'</span><br>':'')+esc(x.summary)+(open?'<div style="margin-top:8px">'+auDetail(x)+'</div>':'')+'</td><td class="act"><button class="btn sm" data-act="auopen" data-id="'+x.id+'">'+(open?'Hide':'Details')+'</button></td></tr>';
  }).join('');
  var body=ui.auErr?'<p class="err">'+esc(ui.auErr)+'</p>':ui.auRows.length?'<div class="scroll"><table class="tbl"><thead><tr><th>When</th><th>User</th><th>Action</th><th>What happened</th><th></th></tr></thead><tbody>'+rows+'</tbody></table></div><p class="note" style="margin:8px 0">Showing '+ui.auRows.length+' of '+ui.auTotal+'.'+(ui.auRows.length<ui.auTotal?' <button class="btn sm" data-act="aumore">Show more</button>':'')+'</p>':emptyBox(ui.auBusy?'Loading…':'No entries match.');
  return head+filters+'<section>'+body+'</section>';
}
function vBorrow(){
  var u=me(),md=myDepts(),sl=slotList();
  var head='<div class="head"><div><h2>Request a venue</h2><p>Pick a date and time, see the venues of other departments (and the central pool) that are free, and send a request. The head of the owning department approves or rejects it with remarks. Nothing is booked until it is approved.</p></div></div>';
  if(!md.length)return head+emptyBox('No department is linked to this account. Ask the administrator to set it in Masters → Users.');
  if(!sl.length)return head+emptyBox('No time slots are defined yet.');
  var date=ui.rqDate,win=slotRange(ui.rqFrom,ui.rqTo).map(function(x){return x.id});
  var others=S.resources.filter(function(r){return !r.deptId||md.indexOf(r.deptId)<0});
  var owners=S.depts.filter(function(d){return md.indexOf(d.id)<0&&others.some(function(r){return r.deptId===d.id})});
  var rs=others.filter(function(r){return (!ui.rqType||r.type===ui.rqType)&&(!ui.rqDept||(ui.rqDept==='_c'?!r.deptId:r.deptId===ui.rqDept))}).sort(function(a,b){return TYPES.indexOf(a.type)-TYPES.indexOf(b.type)||a.capacity-b.capacity});
  var free=rs.filter(function(r){return win.every(function(id){return !busyAt(r.id,date,id)})});
  var opt=function(v){return slotOpts().map(function(o){return '<option value="'+o[0]+'"'+(o[0]===v?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')};
  var filters='<div class="panel"><div class="filters">'+
    '<label>Date<input type="date" value="'+date+'" min="'+today+'" data-set="rqDate"></label>'+
    '<label>From<select data-set="rqFrom">'+opt(ui.rqFrom)+'</select></label>'+
    '<label>To<select data-set="rqTo">'+opt(ui.rqTo)+'</select></label>'+
    '<label>Owner<select data-set="rqDept"><option value="">All departments</option>'+owners.map(function(d){return '<option value="'+d.id+'"'+(ui.rqDept===d.id?' selected':'')+'>'+esc(d.code+' – '+d.name)+'</option>'}).join('')+(others.some(function(r){return !r.deptId})?'<option value="_c"'+(ui.rqDept==='_c'?' selected':'')+'>Central pool</option>':'')+'</select></label>'+
    '<label>Venue type<select data-set="rqType"><option value="">All types</option>'+TYPES.filter(function(t){return others.some(function(r){return r.type===t})}).map(function(t){return '<option'+(t===ui.rqType?' selected':'')+'>'+t+'</option>'}).join('')+'</select></label>'+
    '</div></div>';
  var cards;
  if(date<today)cards=emptyBox('That date has passed. Choose today or a later date.');
  else if(!win.length)cards=emptyBox('Choose a time that is not a break.');
  else cards=free.length?'<div class="cards">'+free.map(function(r){
    var o=deptById(r.deptId),h=r.deptId?hodOf(r.deptId):null,sent=S.vreqs.some(function(q){return q.resId===r.id&&q.date===date&&q.status==='pending'&&q.requestedById===u.id});
    return '<div class="card vfree"><h4>'+tcode(r.type)+esc(r.name)+'</h4><div class="meta">'+esc(r.type)+' · '+esc(locStr(r))+'</div><div><b class="mono">'+r.capacity+'</b> seats · '+dtag(r.deptId)+'</div><div class="meta">'+esc(r.equipment||'No equipment listed')+'</div><div class="meta">Approver: '+(h?esc(h.name):o?'head of '+esc(o.code):'administrator')+'</div>'+awayNote(r.id,date,win)+'<div>'+(sent?'<span class="badge b-wait">Request already sent</span>':'<button class="btn primary sm" data-act="vreq" data-res="'+r.id+'">Request this venue</button>')+'</div></div>';
  }).join('')+'</div>':emptyBox('No venue of another department is free for the whole of that time. Try another time or date.');
  var sub=(date>=today&&win.length)?'<h3 style="margin-bottom:10px">'+free.length+' venue'+(free.length===1?'':'s')+' free from '+slotById(win[0]).start+' to '+slotById(win[win.length-1]).end+' on '+fmtDate(date)+'</h3>':'';
  var mine=S.vreqs.filter(function(q){return q.requestedById===u.id}).sort(function(a,b){return (b.createdAt||'').localeCompare(a.createdAt||'')});
  var rows=mine.map(function(q){var k='rq:'+q.id;return '<tr><td class="mono" style="white-space:nowrap">'+fmtDate(q.date)+'</td><td class="mono" style="white-space:nowrap">'+timeRange(q.slotIds)+'</td><td>'+reqVenue(q)+'</td><td>'+reqClass(q)+'</td><td>'+esc(q.title)+(q.reason?'<div class="note">'+esc(q.reason)+'</div>':'')+'</td><td>'+dtag(q.ownerDeptId)+'</td><td>'+reqBadge(q)+'</td><td>'+reqRemarks(q)+'</td><td>'+(q.status==='pending'?'<button class="btn sm danger" data-act="vcancel" data-id="'+q.id+'">'+(ui.confirm===k?'Confirm cancel':'Cancel request')+'</button>':(q.status==='approved'&&q.date>=today?'<button class="btn sm danger" data-act="vrelease" data-id="'+q.id+'">Release venue</button>':''))+'</td></tr>'}).join('');
  var list='<section><h3 style="margin-bottom:10px">My requests</h3>'+(mine.length?'<div class="scroll"><table class="tbl"><thead><tr><th>Date</th><th>Time</th><th>Venue</th><th>Year / section</th><th>Purpose</th><th>Owner</th><th>Status</th><th>Remarks</th><th></th></tr></thead><tbody>'+rows+'</tbody></table></div>':emptyBox('You have not requested a venue yet.'))+'</section>';
  return head+filters+'<section>'+sub+cards+'</section>'+list;
}
function vInbox(){
  var u=me(),admin=u.role==='admin',md=myDepts();
  var head='<div class="head"><div><h2>Venue requests</h2><p>'+(admin?'Requests for venues you can decide as administrator, including the central pool.':'Other departments asking to use venues of '+esc(deptLabel(md)||'your department')+'. Approving books the venue for them straight away; rejecting needs a remark.')+'</p></div></div>';
  var all=S.vreqs.filter(function(q){return admin||md.indexOf(q.ownerDeptId)>-1}).sort(function(a,b){return a.date.localeCompare(b.date)||(a.createdAt||'').localeCompare(b.createdAt||'')});
  var pend=all.filter(function(q){return q.status==='pending'&&q.date>=today}),hist=all.filter(function(q){return !(q.status==='pending'&&q.date>=today)}).reverse();
  var from=function(q){var d=deptById(q.fromDeptId);return esc(q.requestedBy)+(d?'<div class="note">'+esc(d.code+' – '+d.name)+'</div>':'')};
  var pc=pend.map(function(q){var r=resById(q.resId);return '<div class="card"><h4>'+esc(q.title)+'</h4><div class="meta">'+fmtDate(q.date)+' · <span class="mono">'+timeRange(q.slotIds)+'</span></div><div>'+reqVenue(q)+'</div><div class="meta">For <b>'+reqClass(q)+'</b></div><div class="meta">From '+from(q)+'</div>'+(q.attendees?'<div class="meta">'+q.attendees+' attendees</div>':'')+(q.reason?'<div class="meta">Reason: '+esc(q.reason)+'</div>':'')+(admin&&q.ownerDeptId?'<div class="meta">Owner: '+dtag(q.ownerDeptId)+'</div>':'')+'<div style="display:flex;gap:8px;margin-top:6px"><button class="btn primary sm" data-act="vdecide" data-id="'+q.id+'" data-v="approved">Approve</button><button class="btn sm danger" data-act="vdecide" data-id="'+q.id+'" data-v="rejected">Reject</button></div></div>'}).join('');
  var hr=hist.map(function(q){return '<tr><td class="mono" style="white-space:nowrap">'+fmtDate(q.date)+'</td><td class="mono" style="white-space:nowrap">'+timeRange(q.slotIds)+'</td><td>'+reqVenue(q)+'</td><td>'+from(q)+'</td><td>'+reqClass(q)+'</td><td>'+esc(q.title)+'</td><td>'+reqBadge(q)+'</td><td>'+reqRemarks(q)+'</td></tr>'}).join('');
  return head+'<section><h3 style="margin-bottom:10px">Waiting for your decision'+(pend.length?' ('+pend.length+')':'')+'</h3>'+(pend.length?'<div class="cards">'+pc+'</div>':emptyBox('No requests are waiting.'))+'</section>'+
    '<section><h3 style="margin-bottom:10px">History</h3>'+(hist.length?'<div class="scroll"><table class="tbl"><thead><tr><th>Date</th><th>Time</th><th>Venue</th><th>From</th><th>Year / section</th><th>Purpose</th><th>Status</th><th>Decision</th></tr></thead><tbody>'+hr+'</tbody></table></div>':emptyBox('Nothing decided yet.'))+'</section>';
}
function vreqModal(v){
  var r=resById(v.resId),md=myDepts();
  var ctx='<p class="ctx">'+(r?esc(r.name)+' · '+esc(r.type)+' · '+r.capacity+' seats · '+esc(locStr(r)):'')+'<br>'+fmtDate(v.date)+' · '+timeRange(slotRange(v.from,v.to).map(function(x){return x.id}))+'</p><p class="note" style="margin:0">Sent to '+(r&&r.deptId?'the head of '+esc((deptById(r.deptId)||{}).name||''):'the administrator')+'. The venue is booked only after approval.</p>';
  var mcl=S.classes.filter(function(c){return md.indexOf(c.deptId)>-1}).sort(function(a,b){return a.deptId.localeCompare(b.deptId)||a.year-b.year||a.section.localeCompare(b.section)});
  var body=fld('Year and section it is for',sel('classId',[['','Choose year and section']].concat(mcl.map(function(c){return [c.id,classFull(c)]})),v.classId||''))+
    fld('Purpose',tin('title',v.title,'required autocomplete="off" placeholder="Guest lecture, exam, workshop"'))+
    '<div class="frow">'+fld('Expected attendees',tin('attendees',v.attendees||'','type="number" min="1"'))+'</div>'+
    fld('Why do you need this venue?','<textarea id="f-reason" name="reason" rows="3" maxlength="500" placeholder="For example: our labs are full that day">'+esc(v.reason||'')+'</textarea>');
  return {title:'Request a venue',extra:ctx,body:body};
}
function vrelModal(v){
  var q=S.vreqs.filter(function(x){return x.id===v.id})[0];
  return {title:'Release venue',extra:q?'<p class="ctx"><b>'+esc(q.title)+'</b><br>'+(resById(q.resId)?esc(resById(q.resId).name)+' · ':'')+fmtDate(q.date)+' · '+timeRange(q.slotIds)+(q.classId?'<br>For '+esc(classLabel(q.classId)):'')+'</p><p class="note" style="margin:0">The booking is cancelled, the venue becomes free for everyone and its owner is alerted on the Overview page.</p>':'',
    body:fld('Why is it no longer needed? (required)','<textarea id="f-releaseNote" name="releaseNote" rows="3" maxlength="500" required placeholder="For example: the programme was moved to another date">'+esc(v.releaseNote||'')+'</textarea>')};
}
function vdecModal(v){
  var q=S.vreqs.filter(function(x){return x.id===v.id})[0],ok=v.decision==='approved';
  return {title:(ok?'Approve':'Reject')+' request',extra:q?'<p class="ctx"><b>'+esc(q.title)+'</b><br>'+fmtDate(q.date)+' · '+timeRange(q.slotIds)+'<br>From '+esc(q.requestedBy)+(q.classId?' for '+esc(classLabel(q.classId)):'')+'</p>':'',
    body:fld(ok?'Remarks (optional)':'Remarks (required, the requester will see them)','<textarea id="f-remarks" name="remarks" rows="3" maxlength="500" '+(ok?'':'required ')+'placeholder="'+(ok?'Any conditions, for example: leave the room tidy':'Why the venue cannot be lent')+'">'+esc(v.remarks||'')+'</textarea>')};
}

/* ---------- weekly tracker of academic and training hours ---------- */
function addD(s,n){var d=new Date(s+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)}
function mondayOf(s){var w=new Date(s+'T00:00:00Z').getUTCDay();return addD(s,-(w===0?6:w-1))}
function fmtShort(s){return new Date(s+'T00:00:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',timeZone:'UTC'})}
function fmtLong(s){return new Date(s+'T00:00:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})}
var DAYS3=['Mon','Tue','Wed','Thu','Fri'];
var rnd1=function(n){return Math.round(n*10)/10};
function loadList(){return S.loads.slice().sort(function(a,b){return LOAD_KINDS.indexOf(a.kind)-LOAD_KINDS.indexOf(b.kind)||a.name.localeCompare(b.name)})}
// Saturday and Sunday are off unless converted to a working day. A section's own entry beats a campus-wide one; 'working' beats 'off' at the same level.
function dayInfo(classId,date){
  var cover=S.holidays.filter(function(h){return !h.slotFrom&&h.dateFrom<=date&&date<=h.dateTo&&(!h.classId||h.classId===classId)});
  for(var lv=0;lv<2;lv++){
    var L=cover.filter(function(h){return lv===0?!!h.classId:!h.classId});
    var w=L.filter(function(h){return h.kind==='working'})[0];if(w)return {off:false,title:w.title,entry:w,own:lv===0};
    var o=L[0];if(o)return {off:true,title:o.title,entry:o,own:lv===0};
  }
  var wd=new Date(date+'T00:00:00Z').getUTCDay();
  return wd===0||wd===6?{off:true,title:wd===0?'Sunday':'Saturday',weekend:true}:{off:false,title:'Working day'};
}
function offFor(classId,date){var i=dayInfo(classId,date);return i.off?i:null}
function lastWorking(classId,week){for(var i=6;i>=0;i--){var d=addD(week,i);if(!tday(classId,d).off)return d}return null}
function planRow(classId,week,loadId){for(var i=0;i<S.wplans.length;i++){var r=S.wplans[i];if(r.classId===classId&&r.weekStart===week&&r.loadId===loadId)return r}return null}
function canEditTrack(classId){var u=me();if(u.role==='admin')return true;if(u.role!=='hod')return false;var c=classById(classId);return !!c&&myDepts().indexOf(c.deptId)>-1}
function sgn(n){return (n>0?'+':'−')+Math.abs(rnd1(n))}
function varCell(planned,actual,extra){
  if(actual===null||actual===undefined)return '<td class="vr-wait'+(extra||'')+'">Pending</td>';
  var d=rnd1(actual-planned);
  return d===0?'<td class="vr-ok'+(extra||'')+'">✓ On plan</td>':'<td class="vr-bad'+(extra||'')+'">'+sgn(d)+' hrs</td>';
}
function weekTotals(classId,week){
  var p=0,a=0,n=0,rows=S.wplans.filter(function(r){return r.classId===classId&&r.weekStart===week});
  rows.forEach(function(r){p+=r.planned;if(r.actual!==null&&r.actual!==undefined){a+=r.actual;n++;}});
  var diff=0;rows.forEach(function(r){if(r.actual!==null&&r.actual!==undefined)diff+=r.actual-r.planned});
  return {planned:rnd1(p),actual:rnd1(a),entered:n,diff:rnd1(diff)};
}
function cumulative(classId){
  var cut=mondayOf(today),d=0,n=0;
  S.wplans.forEach(function(r){if(r.classId===classId&&r.weekStart<=cut&&r.actual!==null&&r.actual!==undefined){d+=r.actual-r.planned;n++}});
  return {diff:rnd1(d),entered:n};
}
/* a week locks after the Monday that follows it; only the administrator can unlock it */
function wkDeadline(w){return addD(w,7)}
function unlockFor(cid,w){return S.unlocks.filter(function(x){return x.classId===cid&&x.weekStart===w&&x.until>=today})[0]||null}
function wkLocked(ids,w){return today>wkDeadline(w)&&ids.some(function(id){return !unlockFor(id,w)})}
function trReminder(){
  var u=me();if(!u||u.role!=='hod')return '';
  var out='';
  [mondayOf(today),addD(mondayOf(today),-7)].forEach(function(w){
    if(today>wkDeadline(w))return;
    var n=0;
    myDepts().forEach(function(did){tClassesOf(did).forEach(function(c){
      if(!ui.userId||wkLocked([c.id],w))return;
      var lw=lastWorking(c.id,w);if(lw&&today<lw)return;
      if(S.wplans.some(function(r){return r.classId===c.id&&r.weekStart===w&&r.planned>0&&(r.actual===null||r.actual===undefined)}))n++;
    })});
    if(n)out+='<div class="alert a-warn" role="alert"><span class="aic" aria-hidden="true">!</span><div class="atx">Week of <b>'+fmtShort(w)+' – '+fmtShort(addD(w,4))+'</b>: progress is still missing for <b>'+n+' section'+(n===1?'':'s')+'</b>. Update it by <b>Monday '+fmtShort(wkDeadline(w))+'</b>. After that the week locks and only the administrator can unlock it.</div><div class="aact"><button class="btn primary sm" data-act="trgo" data-w="'+w+'">Open tracker</button></div></div>';
  });
  return out;
}
function draftCount(){return Object.keys(ui.trDraft).length}
function trBarHTML(){
  var n=draftCount();if(!n)return '';
  return '<div class="savebar" role="status"><span><b>'+n+'</b> unsaved change'+(n===1?'':'s')+'. Nothing is saved until you press Save.</span><button class="btn primary" data-act="trsave">Save changes</button><button class="btn" data-act="trdiscard">Discard</button></div>';
}
function trBarUpdate(){var el=document.getElementById('trbar');if(el)el.innerHTML=trBarHTML()}
function trApplyDrafts(){
  var keys=Object.keys(ui.trDraft);
  for(var i=0;i<keys.length;i++){var p=keys[i].split('|'),raw=String(ui.trDraft[keys[i]]).trim(),tv;
    if(raw==='')tv=p[2]==='planned'?0:null;else{tv=Number(raw);if(!isFinite(tv)||tv<0||tv>100)return 'Enter hours between 0 and 100.';tv=Math.round(tv*10)/10}
    trIds(p[0]).forEach(function(oneId){
      var trow=planRow(oneId,p[3],p[1]);
      if(!trow){if(tv===null||(p[2]==='planned'&&tv===0))return;trow={id:uid('w'),classId:oneId,weekStart:p[3],loadId:p[1],planned:0,actual:null};S.wplans.push(trow)}
      trow[p[2]]=tv;
    });
  }
  return '';
}
function vTrackPlan(){
  var u=me(),isHod=u.role==='hod';
  var head='<div class="head"><div><h2>Academic tracker</h2><p>Plan the hours of each load type for every week, then record what was actually completed. The week runs Monday to Friday. Saturday and Sunday are off unless converted to working days.</p></div></div>';
  var depts=S.depts.filter(function(d){return (!isHod||myDepts().indexOf(d.id)>-1)&&tClassesOf(d.id).length});
  if(!depts.length)return head+trNav()+emptyBox(NOMAP(u));
  var loads=loadList();
  if(!loads.length)return head+trNav()+emptyBox('No load types yet. The administrator adds them in Masters → Load types.');
  if(!ui.trDept||!depts.some(function(d){return d.id===ui.trDept}))ui.trDept=depts[0].id;
  var cls=tClassesOf(ui.trDept);
  if(!cls.length)return head+trNav()+trControls(depts,cls)+emptyBox('This department has no years or sections yet. The administrator adds them in Masters → Years & sections.');
  if(!ui.trClass||(trIsGroup(ui.trClass)?!trIds(ui.trClass).length:!cls.some(function(c){return c.id===ui.trClass})))ui.trClass=cls[0].id;
  var ws=weeksOfMonth(ui.trMonth);
  if(ws.indexOf(ui.trWeek)<0)ui.trWeek=ws.indexOf(mondayOf(today))>-1?mondayOf(today):ws[0];
  var week=ui.trWeek,ids=trIds(ui.trClass),grp=trIsGroup(ui.trClass),cid=ids[0],glabel=grp?trGroupLabel(ui.trClass):classLabel(cid),edit=ids.every(canEditTrack);
  var wkend=[5,6].filter(function(i){return !tday(cid,addD(week,i)).off});
  var cellsN=5+wkend.length;
  var strip='<div class="dstrip" style="grid-template-columns:repeat('+cellsN+',minmax(0,1fr))">'+DAYS3.concat(wkend.map(function(i){return i===5?'Sat':'Sun'})).map(function(n,i){var di=i<5?i:wkend[i-5],d=addD(week,di),h=tday(cid,d);return '<div class="dcell'+(h.off?' off':' work')+'" title="'+esc(h.title)+'"><b>'+n+'</b> '+fmtShort(d)+'<span>'+esc(h.off?h.title:(h.marker||(h.entry?h.title:'Working day')))+'</span></div>'}).join('')+'</div>';
  var working=[0,1,2,3,4,5,6].filter(function(i){return !tday(cid,addD(week,i)).off}).length;
  // month plan: one row per week, one Plan/Actual pair per load type
  var n=ids.length;
  function wkOpen(w){var lw=lastWorking(cid,w);return !lw||today>=lw}
  var kinds=LOAD_KINDS.map(function(k){return {kind:k,L:loads.filter(function(l){return l.kind===k})}}).filter(function(g){return g.L.length});
  var flat=[];kinds.forEach(function(g,gi){g.L.forEach(function(l,li){flat.push({l:l,gi:gi,start:li===0})})});
  var h1='<th rowspan="3" class="wk0">Week</th>'+kinds.map(function(g,gi){return '<th colspan="'+g.L.length*2+'" class="wkh k'+(gi%2)+'">'+g.kind+' load</th>'}).join('')+'<th colspan="3" rowspan="2" class="wkh mon">Week total</th>';
  var h2=flat.map(function(f){return '<th colspan="2" class="lh'+(f.start?' gs':'')+'">'+esc(f.l.name)+'</th>'}).join('');
  var h3=flat.map(function(f){return '<th class="sub'+(f.start?' gs':'')+'">Plan</th><th class="sub">Actual</th>'}).join('')+'<th class="sub mon">Plan</th><th class="sub mon">Actual</th><th class="sub mon">vs plan</th>';
  var LM={};flat.forEach(function(f){LM[f.l.id]={p:0,a:0,d:0,n:0}});
  var gMP=0,gMA=0,gMD=0,gMN=0,rows='';
  ws.forEach(function(w){
    var open=wkOpen(w),isSel=w===week,cur=isSel?' cur':'',tp=0,ta=0,td=0,tn=0,tds='';
    var locked=wkLocked(ids,w),editW=edit&&(!locked||u.role==='admin');
    flat.forEach(function(f){
      var l=f.l,cv=cellVals(ids,w,l.id),psum=0,asum=0,dsum=0,anum=0;
      ids.forEach(function(id){var r=planRow(id,w,l.id),pp=r?r.planned:0,aa=r&&r.actual!==undefined&&r.actual!==null?r.actual:null;psum+=pp;if(aa!==null){asum+=aa;dsum+=aa-pp;anum++}});
      var pAvg=psum/n;tp+=pAvg;LM[l.id].p+=pAvg;
      if(anum){ta+=asum/n;td+=dsum/n;tn++;LM[l.id].a+=asum/n;LM[l.id].d+=dsum/n;LM[l.id].n++}
      var pc=editW?'<input class="hrs" type="text" inputmode="decimal" maxlength="4" autocomplete="off" value="'+(cv.pMixed?'':(cv.p?cv.p:''))+'" placeholder="'+(cv.pMixed?'mixed':'0')+'" data-tr="'+(grp?ui.trClass:cid)+'|'+l.id+'|planned|'+w+'" aria-label="Planned hours, '+esc(l.name)+', week of '+fmtShort(w)+'">':'<span class="mono">'+(cv.pMixed?'mixed':(cv.p||'–'))+'</span>';
      var tone=anum&&!cv.pMixed&&!cv.aMixed&&cv.a!==null?(rnd1(cv.a-cv.p)===0?' ok':' bad'):'';
      var ac=(editW&&!grp)?'<input class="hrs" type="text" inputmode="decimal" maxlength="4" autocomplete="off" value="'+(cv.a===null?'':cv.a)+'" placeholder="'+(open?'hrs':'–')+'"'+(open?'':' disabled title="Opens on the last working day of this week"')+' data-tr="'+cid+'|'+l.id+'|actual|'+w+'" aria-label="Actual hours, '+esc(l.name)+', week of '+fmtShort(w)+'">':'<span class="mono">'+(cv.aMixed?'mixed':(cv.a===null?'–':cv.a))+'</span>';
      tds+='<td class="wp'+(f.start?' gs':'')+cur+'">'+pc+'</td><td class="wa'+tone+cur+'">'+ac+(tone?'<small class="vb">'+(tone===' ok'?'✓':sgn(cv.a-cv.p))+'</small>':'')+'</td>';
    });
    gMP+=tp;gMA+=ta;gMD+=td;gMN+=tn;
    var chip=w===mondayOf(today)?'<span class="wchip now">This week</span>':addD(w,6)<today?'<span class="wchip">Past</span>':'<span class="wchip soon">Upcoming</span>';
    var ulk=ids.length===1?unlockFor(cid,w):null,adm=u.role==='admin';
    if(locked)chip+=' <span class="wchip lock" title="Closed on Monday '+fmtShort(wkDeadline(w))+'">🔒 Locked</span>'+(adm?' <button class="btn sm" data-act="wkunlock" data-w="'+w+'">Unlock</button>':'');
    else if(ulk)chip+=' <span class="wchip unl">Unlocked until '+fmtShort(ulk.until)+'</span>'+(adm?' <button class="btn sm" data-act="wklock" data-w="'+w+'">Lock again</button>':'');
    else if(today<=wkDeadline(w)&&addD(w,6)<today)chip+=' <span class="wchip due">Update by Mon '+fmtShort(wkDeadline(w))+'</span>';
    var tt=tn?(rnd1(td)===0?' ok':' bad'):'';
    rows+='<tr class="'+(isSel?'cur':'')+'"><td class="wk0"><button class="link" data-act="trwk" data-w="'+w+'">'+fmtShort(w)+' – '+fmtShort(addD(w,4))+'</button><div class="wchips">'+chip+'</div></td>'+tds+
      '<td class="mono mon">'+rnd1(tp)+'</td><td class="mono mon'+tt+'">'+(tn?rnd1(ta):'–')+'</td>'+varCell(0,tn?rnd1(td):null,' mon')+'</tr>';
  });
  var mt='',mv='';
  flat.forEach(function(f){var m=LM[f.l.id];mt+='<td class="mono'+(f.start?' gs':'')+'">'+rnd1(m.p)+'</td><td class="mono">'+(m.n?rnd1(m.a):'–')+'</td>';mv+=varCell(0,m.n?rnd1(m.d):null,f.start?' gs':'').replace('<td','<td colspan="2"')});
  rows+='<tr class="grand"><td class="wk0">Month total</td>'+mt+'<td class="mono mon">'+rnd1(gMP)+'</td><td class="mono mon">'+(gMN?rnd1(gMA):'–')+'</td>'+varCell(0,gMN?rnd1(gMD):null,' mon')+'</tr>';
  rows+='<tr class="sub"><td class="wk0">Month vs plan</td>'+mv+'<td colspan="3" class="mon"></td></tr>';
  rows=rows.replace(/<input class="hrs"([^>]*?) value="([^"]*)"([^>]*?) data-tr="([^"]+)"/g,function(m,a1,val,a2,key){var dirty=Object.prototype.hasOwnProperty.call(ui.trDraft,key);return '<input class="hrs'+(dirty?' dirty':'')+'"'+a1+' value="'+(dirty?esc(ui.trDraft[key]):val)+'"'+a2+' data-o="'+val+'" data-tr="'+key+'"'});
  var lw=lastWorking(cid,week),open=wkOpen(week);
  var note=grp?'Figures are the average per section. Hours you type under Plan are applied to every section in this group. Pick a single section to enter actual hours.':(edit?(open?'Enter what was actually completed in the week that has ended or is ending.':'Planned hours can be entered any time. Actual hours open on the last working day of each week.'):'You can view this plan. Only the department head or an administrator can change it.');
  var table='<div class="scroll"><table class="tbl trtbl trmonth trwk"><thead><tr>'+h1+'</tr><tr>'+h2+'</tr><tr>'+h3+'</tr></thead><tbody>'+rows+'</tbody></table></div><p class="note" style="margin:6px 0 0">'+note+' Progress for a week can be updated until the Monday after it. Then the week locks and only the administrator can unlock it. Green means the target was met exactly. Red shows how many hours over (+) or under (−) the plan. Click a week to see its days above.</p>';
  var sum=cls.map(function(c){
    var t=weekTotals(c.id,week),cu=cumulative(c.id);
    return '<tr'+(ids.indexOf(c.id)>-1?' class="cur"':'')+'><td><button class="link" data-act="trclass" data-id="'+c.id+'"><b>Year '+c.year+' · '+esc(c.section)+'</b></button></td><td class="mono">'+t.planned+'</td><td class="mono">'+(t.entered?t.actual:'–')+'</td>'+varCell(0,t.entered?t.diff:null)+varCell(0,cu.entered?cu.diff:null)+'</tr>';
  }).join('');
  var summary='<section><h3 style="margin-bottom:10px">All sections of '+esc(deptById(ui.trDept).code)+', week of '+fmtShort(week)+'</h3><div class="scroll"><table class="tbl trtbl"><thead><tr><th>Section</th><th>Planned (hrs)</th><th>Actual (hrs)</th><th>This week vs plan</th><th>Overall to date vs plan</th></tr></thead><tbody>'+sum+'</tbody></table></div></section>';
  var offs=S.holidays.filter(function(h){return (!h.classId||(classById(h.classId)&&classById(h.classId).deptId===ui.trDept))&&h.dateTo>=addD(today,-60)}).sort(function(a,b){return b.dateFrom.localeCompare(a.dateFrom)}).slice(0,15);
  var offTbl='<section><div class="rowhead"><h3>Off days and working days</h3>'+((isHod||u.role==='admin')?'<button class="btn sm" data-act="add" data-t="offday">Mark off or working day</button>':'')+'</div>'+trCalendar(cid,edit||u.role==='admin',glabel)+(offs.length?'<div class="scroll"><table class="tbl"><thead><tr><th>Dates</th><th>Type</th><th>Title</th><th>Applies to</th><th></th></tr></thead><tbody>'+offs.map(function(h){var k='off:'+h.id,own=h.classId?canEditTrack(h.classId):u.role==='admin';return '<tr><td class="mono" style="white-space:nowrap">'+(h.dateFrom===h.dateTo?fmtLong(h.dateFrom):fmtShort(h.dateFrom)+' – '+fmtLong(h.dateTo))+'</td><td>'+kindTag(h)+'</td><td>'+esc(h.title)+'</td><td>'+(h.classId?esc(classLabel(h.classId)):'<span class="dtag central">All departments</span>')+'</td><td class="act">'+(own?'<button class="btn sm danger" data-act="del" data-k="'+k+'">'+(ui.confirm===k?'Confirm delete':'Delete')+'</button>':'')+'</td></tr>'}).join('')+'</tbody></table></div>':emptyBox('No off days in the last two months or ahead.'))+'<p class="note" style="margin:6px 0 0">Saturdays and Sundays are off without any entry. To work on one, choose “Working day” when marking, or click the date in the calendar. The administrator sets days for everyone. Department heads set them for their own years and sections.</p></section>';
  var monthLabel=new Date(ui.trMonth+'-01T00:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'});
  var wk='<div class="panel"><div class="filters">'+trControlsHTML(depts,cls,ws)+'<button class="btn sm" data-act="trthis">This week</button></div>'+(edit&&!grp?'<div class="filters copyrow"><label>Copy this week’s planned hours to'+scopeHTML('D:'+ui.trDept,true,'tr-copy')+'</label><button class="btn sm" data-act="trcopy">Copy plan</button><span class="note">Copies the plan of '+esc(glabel)+' for '+fmtShort(week)+' – '+fmtShort(addD(week,4))+'. Actual hours are never copied.</span></div>':'')+'</div>';
  return head+trNav()+wk+'<div id="trbar">'+trBarHTML()+'</div><section><h3 style="margin-bottom:10px">'+esc(glabel)+' · '+fmtShort(week)+' – '+fmtLong(addD(week,4))+' <span class="note">· '+working+' working day'+(working===1?'':'s')+'</span></h3>'+strip+'</section><section><h3 style="margin-bottom:10px">Plan for '+monthLabel+'</h3>'+table+'</section>'+summary+offTbl;
}

function vTrack(){return ui.trView==='report'?vTrackReport():ui.trView==='board'?vTrackBoard():vTrackPlan()}
function NOMAP(u){return u.role==='admin'?'No department is mapped to the Academic tracker yet. Choose the departments, years and sections in Masters → Tracker mapping.':(u.role==='hod'&&!myDepts().length?'No department is linked to this account. Ask the administrator to set it in Masters → Users.':'No department is mapped to the Academic tracker yet. The administrator maps departments, years and sections in Masters → Tracker mapping.')}
function unmappedNote(){
  var u=me();if(!u||u.role!=='admin')return '';
  var un=S.depts.filter(function(d){var cl=classesOf(d.id);return cl.length&&!cl.some(function(c){return c.tracked})});
  var nc=S.depts.filter(function(d){return !classesOf(d.id).length});
  if(!un.length&&!nc.length)return '';
  return '<div class="alert a-info" role="note" style="margin:0 0 12px"><span class="aic" aria-hidden="true">i</span><div class="atx">'+(un.length?'<b>'+un.length+' department'+(un.length===1?' is':'s are')+' not shown in the tracker</b> because no year or section is mapped: '+un.map(function(d){return esc(d.code)}).join(', ')+'. ':'')+(nc.length?'<b>'+nc.length+' ha'+(nc.length===1?'s':'ve')+' no years or sections yet</b>: '+nc.map(function(d){return esc(d.code)}).join(', ')+'. Add them in Masters → Years &amp; sections. ':'')+'</div><div class="aact"><button class="btn primary sm" data-act="gomap">Map departments</button></div></div>';
}
function trNav(){
  return unmappedNote()+'<div class="seg trnav" role="tablist" aria-label="Tracker views">'+[['plan','Weekly plan'],['report','Progress report'],['board','Leaderboard']].map(function(v){return '<button class="btn'+(ui.trView===v[0]?' on':'')+'" role="tab" aria-selected="'+(ui.trView===v[0])+'" data-act="trview" data-v="'+v[0]+'">'+v[1]+'</button>'}).join('')+'</div>';
}
function pct(x){return x===null||x===undefined?'–':Math.round(x*100)+'%'}
function tone(x){return x===null?'':x>=0.95?'ok':x>=0.8?'mid':'bad'}
function meter(x){return '<span class="meter"><i class="'+tone(x)+'" style="width:'+(x===null?0:Math.round(x*100))+'%"></i></span>'}
function trIndex(){var m={};S.wplans.forEach(function(r){(m[r.classId]||(m[r.classId]=[])).push(r)});return m}
function periodWeeks(per){
  var cur=mondayOf(today);
  if(per&&per!=='all')return weeksOfMonth(per).filter(function(w){return w<=cur});
  var seen={};S.wplans.forEach(function(r){if(r.weekStart<=cur)seen[r.weekStart]=1});return Object.keys(seen).sort();
}
function trStats(cids,W,kind,idx){
  var ws={};W.forEach(function(w){ws[w]=1});
  var okLoad={};S.loads.forEach(function(l){if(!kind||l.kind===kind)okLoad[l.id]=1});
  var o={planned:0,actual:0,pp:0,abs:0,diff:0,closed:0,reported:0,byLoad:{},byWeek:{}};
  cids.forEach(function(cid){
    var per={},perL={};
    (idx[cid]||[]).forEach(function(r){
      if(!ws[r.weekStart]||!okLoad[r.loadId])return;
      var w=per[r.weekStart]||(per[r.weekStart]={p:0,rep:false});w.p+=r.planned;o.planned+=r.planned;
      var bw=o.byWeek[r.weekStart]||(o.byWeek[r.weekStart]={p:0,a:0,pp:0,abs:0});bw.p+=r.planned;
      var bl=o.byLoad[r.loadId]||(o.byLoad[r.loadId]={p:0,a:0,pp:0,abs:0,closed:0,reported:0});bl.p+=r.planned;
      var pl=perL[r.loadId+'|'+r.weekStart]||(perL[r.loadId+'|'+r.weekStart]={l:r.loadId,w:r.weekStart,p:0,rep:false});pl.p+=r.planned;
      if(r.actual!==null&&r.actual!==undefined){
        w.rep=true;pl.rep=true;var d=r.actual-r.planned;
        o.actual+=r.actual;o.pp+=r.planned;o.abs+=Math.abs(d);o.diff+=d;
        bw.a+=r.actual;bw.pp+=r.planned;bw.abs+=Math.abs(d);bl.a+=r.actual;bl.pp+=r.planned;bl.abs+=Math.abs(d);
      }
    });
    Object.keys(per).forEach(function(w){var lw=lastWorking(cid,w);if(per[w].p>0&&lw&&lw<today){o.closed++;if(per[w].rep)o.reported++}});
    Object.keys(perL).forEach(function(k){var x=perL[k],lw=lastWorking(cid,x.w);if(x.p>0&&lw&&lw<today){var b2=o.byLoad[x.l];b2.closed++;if(x.rep)b2.reported++}});
  });
  o.adh=o.pp>0?Math.max(0,1-o.abs/o.pp):null;
  o.rep=o.closed>0?o.reported/o.closed:null;
  o.score=(o.adh===null&&o.rep===null)?null:(o.adh===null?o.rep:(o.rep===null?o.adh:0.7*o.adh+0.3*o.rep));
  return o;
}
function periodSel(){
  var mo=monthOptions().filter(function(m){return m<=today.slice(0,7)});
  return '<label>Period<select data-set="rpPeriod"><option value="all"'+(ui.rpPeriod==='all'?' selected':'')+'>All weeks to date</option>'+mo.slice().reverse().map(function(m){return '<option value="'+m+'"'+(ui.rpPeriod===m?' selected':'')+'>'+new Date(m+'-01T00:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'})+'</option>'}).join('')+'</select></label>'+
    '<label>Hours<select data-set="rpKind"><option value="">Academic and training</option>'+LOAD_KINDS.map(function(k){return '<option value="'+k+'"'+(ui.rpKind===k?' selected':'')+'>'+k+' only</option>'}).join('')+'</select></label>';
}
function periodName(){return ui.rpPeriod==='all'?'all weeks to date':new Date(ui.rpPeriod+'-01T00:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'})}
function vTrackReport(){
  var head='<div class="head"><div><h2>Academic tracker</h2><p>How planned hours compare with completed hours, by section, load type and week.</p></div></div>';
  var depts=S.depts.filter(function(d){return tClassesOf(d.id).length});
  if(!depts.length)return head+trNav()+emptyBox(NOMAP(me()));
  if(!ui.rpDept||!depts.some(function(d){return d.id===ui.rpDept}))ui.rpDept=(depts.filter(function(d){return myDepts().indexOf(d.id)>-1})[0]||depts[0]).id;
  var d=deptById(ui.rpDept),cls=tClassesOf(d.id),idx=trIndex(),W=periodWeeks(ui.rpPeriod),K=ui.rpKind;
  var T=trStats(cls.map(function(c){return c.id}),W,K,idx);
  var ctl='<div class="panel"><div class="filters"><label>Department<select data-set="rpDept">'+depts.map(function(x){return '<option value="'+x.id+'"'+(x.id===d.id?' selected':'')+'>'+esc(x.code+' – '+x.name)+'</option>'}).join('')+'</select></label>'+periodSel()+'<button class="btn sm" data-act="rpcsv">Download CSV</button><button class="btn sm" data-act="rpprint">Print</button></div></div>';
  if(!W.length||!T.planned)return head+trNav()+ctl+emptyBox('No hours were planned for '+esc(d.code)+' in '+periodName()+'. Plans appear here once department heads enter them in the Weekly plan.');
  var net=rnd1(T.diff);
  var tiles='<div class="strip trtiles"><div><b>'+rnd1(T.pp)+'</b><span>Hours planned, reported weeks</span></div><div><b>'+rnd1(T.actual)+'</b><span>Hours completed</span></div><div><b class="'+tone(T.adh)+'">'+pct(T.adh)+'</b><span>Plan adherence</span></div><div><b>'+T.reported+'/'+T.closed+'</b><span>Weeks reported</span></div><div><b class="'+(net===0?'ok':'bad')+'">'+(T.pp?(net===0?'On plan':sgn(net)):'–')+'</b><span>Net against plan, hrs</span></div></div>';
  var sec=cls.map(function(c){var s2=trStats([c.id],W,K,idx);return {c:c,s:s2}});
  var secRows=sec.map(function(x){var s2=x.s,df=rnd1(s2.diff);return '<tr><td><b>Year '+x.c.year+' · '+esc(x.c.section)+'</b></td><td class="mono">'+(s2.pp?rnd1(s2.pp):'–')+'</td><td class="mono">'+(s2.pp?rnd1(s2.actual):'–')+'</td>'+(s2.pp?(df===0?'<td class="vr-ok">✓ On plan</td>':'<td class="vr-bad">'+sgn(df)+' hrs</td>'):'<td class="vr-wait">Pending</td>')+'<td>'+meter(s2.adh)+' <span class="mono">'+pct(s2.adh)+'</span></td><td class="mono">'+s2.reported+'/'+s2.closed+'</td></tr>'}).join('');
  var secTbl='<section><h3 style="margin-bottom:10px">By year and section</h3><div class="scroll"><table class="tbl trtbl"><thead><tr><th>Section</th><th>Planned (hrs)</th><th>Completed (hrs)</th><th>Against plan</th><th>Adherence</th><th>Weeks reported</th></tr></thead><tbody>'+secRows+'</tbody></table></div></section>';
  var cids=cls.map(function(c){return c.id});
  var vsCell=function(pp,df){return pp?(rnd1(df)===0?'<td class="vr-ok">✓ On plan</td>':'<td class="vr-bad">'+sgn(rnd1(df))+' hrs</td>'):'<td class="vr-wait">Pending</td>'};
  var ld='';
  LOAD_KINDS.filter(function(k){return !K||k===K}).forEach(function(kind){
    var L=loadList().filter(function(l){return l.kind===kind});if(!L.length)return;
    ld+='<tr class="kind"><th colspan="6">'+kind+' load</th></tr>';
    L.forEach(function(l){
      var b=T.byLoad[l.id];
      if(!b){ld+='<tr><td>'+esc(l.name)+'</td><td class="mono">–</td><td class="mono">–</td><td class="vr-wait">–</td><td><span class="note">Nothing planned</span></td><td class="mono">–</td></tr>';return}
      var ad=b.pp>0?Math.max(0,1-b.abs/b.pp):null;
      ld+='<tr><td>'+esc(l.name)+'</td><td class="mono">'+(b.pp?rnd1(b.pp):'–')+'</td><td class="mono">'+(b.pp?rnd1(b.a):'–')+'</td>'+vsCell(b.pp,b.a-b.pp)+'<td>'+meter(ad)+' <span class="mono">'+pct(ad)+'</span></td><td class="mono">'+(b.closed?b.reported+'/'+b.closed:'–')+'</td></tr>';
    });
    var kt=trStats(cids,W,kind,idx);
    ld+='<tr class="sub"><td>'+kind+' total</td><td class="mono">'+(kt.pp?rnd1(kt.pp):'–')+'</td><td class="mono">'+(kt.pp?rnd1(kt.actual):'–')+'</td>'+vsCell(kt.pp,kt.diff)+'<td>'+meter(kt.adh)+' <span class="mono">'+pct(kt.adh)+'</span></td><td class="mono">'+(kt.closed?kt.reported+'/'+kt.closed:'–')+'</td></tr>';
  });
  var ldTbl='<section><h3 style="margin-bottom:10px">By load type</h3><div class="scroll"><table class="tbl trtbl"><thead><tr><th>Load type</th><th>Planned (hrs)</th><th>Completed (hrs)</th><th>Against plan</th><th>Adherence</th><th>Weeks reported</th></tr></thead><tbody>'+ld+'</tbody></table></div><p class="note" style="margin:6px 0 0">Planned counts only the weeks that have actual hours entered, so it compares like with like: completed minus planned is the Against plan figure. Adherence is the share of planned hours delivered exactly. Weeks reported counts finished weeks, across all sections of '+esc(d.code)+', that have actual hours for that load type.</p></section>';
  var wk=Object.keys(T.byWeek).sort().slice(-10),mx=1;wk.forEach(function(w){mx=Math.max(mx,T.byWeek[w].p,T.byWeek[w].a)});
  var trend='<section><h3 style="margin-bottom:10px">Week by week</h3><div class="panel"><div class="trend">'+wk.map(function(w){var b=T.byWeek[w],ad=b.pp>0?Math.max(0,1-b.abs/b.pp):null;return '<div class="tcol" title="Week of '+fmtLong(w)+': planned '+rnd1(b.p)+', completed '+(b.pp?rnd1(b.a):'not yet')+'"><div class="bars"><i class="bp" style="height:'+Math.round(b.p/mx*100)+'%"></i><i class="ba '+(b.pp?tone(ad):'')+'" style="height:'+(b.pp?Math.round(b.a/mx*100):0)+'%"></i></div><small>'+fmtShort(w)+'</small><small class="mono">'+(b.pp?pct(ad):'–')+'</small></div>'}).join('')+'</div><p class="note" style="margin:8px 0 0"><span class="lg wk"></span>Planned <span class="lg work"></span>Completed, coloured by how close it came to plan. Hours are summed across all sections of '+esc(d.code)+'.</p></div></section>';
  return head+trNav()+ctl+'<h3 class="repttl">'+esc(d.name)+' · '+periodName()+(K?' · '+K+' hours':'')+'</h3>'+tiles+secTbl+ldTbl+trend+'<p class="note">Plan adherence is the share of planned hours that were delivered exactly: hours over or under the plan both count against it. Weeks reported counts finished weeks that have actual hours entered.</p>';
}
function vTrackBoard(){
  var head='<div class="head"><div><h2>Academic tracker</h2><p>Departments ranked on how closely they deliver planned hours, and how reliably they report them. Everyone can see every department.</p></div></div>';
  var depts=S.depts.filter(function(d){return tClassesOf(d.id).length});
  if(!depts.length)return head+trNav()+emptyBox(NOMAP(me()));
  var idx=trIndex(),W=periodWeeks(ui.rpPeriod),K=ui.rpKind,mine=myDepts();
  var ctl='<div class="panel"><div class="filters">'+periodSel()+'<span class="note" style="align-self:center;max-width:60ch">Score = 70% plan adherence + 30% weeks reported. Only weeks with planned hours count.</span></div></div>';
  var rows=depts.map(function(d){var cids=tClassesOf(d.id).map(function(c){return c.id});return {d:d,s:trStats(cids,W,K,idx),n:cids.length}});
  var ranked=rows.filter(function(r){return r.s.score!==null}).sort(function(a,b){return b.s.score-a.s.score||b.s.adh-a.s.adh});
  var unranked=rows.filter(function(r){return r.s.score===null});
  if(!ranked.length)return head+trNav()+ctl+emptyBox('No hours have been planned and reported for '+periodName()+' yet. The board fills in once department heads enter plans and actual hours.');
  var lead=ranked[0];
  var banner='<div class="leadband"><div class="trophy" aria-hidden="true">★</div><div><b>'+esc(lead.d.name)+'</b> leads '+(K?K.toLowerCase()+' hours':'the campus')+' for '+periodName()+' with a score of <b>'+pct(lead.s.score)+'</b>.</div></div>';
  var tbl='<div class="scroll"><table class="tbl trtbl board"><thead><tr><th>Rank</th><th>Department</th><th>Score</th><th>Plan adherence</th><th>Weeks reported</th><th>Net hours against plan</th><th>Sections</th></tr></thead><tbody>'+ranked.map(function(r,i){var own=mine.indexOf(r.d.id)>-1,df=rnd1(r.s.diff);return '<tr'+(own?' class="mine"':'')+'><td><span class="rk r'+(i<3?i+1:0)+'">'+(i+1)+'</span></td><td><b>'+esc(r.d.name)+'</b> <span class="tcode">'+esc(r.d.code)+'</span>'+(own?' <span class="badge b-ok">Your department</span>':'')+'</td><td class="score mono">'+pct(r.s.score)+'</td><td>'+meter(r.s.adh)+' <span class="mono">'+pct(r.s.adh)+'</span></td><td class="mono">'+(r.s.closed?r.s.reported+'/'+r.s.closed+' · '+pct(r.s.rep):'–')+'</td>'+(r.s.pp?(df===0?'<td class="vr-ok">✓ On plan</td>':'<td class="vr-bad">'+sgn(df)+' hrs</td>'):'<td class="vr-wait">–</td>')+'<td class="mono">'+r.n+'</td></tr>'}).join('')+'</tbody></table></div>';
  var un=unranked.length?'<p class="note">Not ranked yet, nothing planned for this period: '+unranked.map(function(r){return esc(r.d.code)}).join(', ')+'.</p>':'';
  var all=[];depts.forEach(function(d){tClassesOf(d.id).forEach(function(c){var s2=trStats([c.id],W,K,idx);if(s2.score!==null)all.push({d:d,c:c,s:s2})})});
  all.sort(function(a,b){return b.s.score-a.s.score||b.s.adh-a.s.adh});
  var top=all.slice(0,10),secTbl=top.length?'<section><h3 style="margin-bottom:10px">Top sections</h3><div class="scroll"><table class="tbl trtbl board"><thead><tr><th>Rank</th><th>Section</th><th>Score</th><th>Plan adherence</th><th>Weeks reported</th></tr></thead><tbody>'+top.map(function(r,i){var own=mine.indexOf(r.d.id)>-1;return '<tr'+(own?' class="mine"':'')+'><td><span class="rk r'+(i<3?i+1:0)+'">'+(i+1)+'</span></td><td><b>'+esc(r.d.code)+' · Year '+r.c.year+' '+esc(r.c.section)+'</b></td><td class="score mono">'+pct(r.s.score)+'</td><td>'+meter(r.s.adh)+' <span class="mono">'+pct(r.s.adh)+'</span></td><td class="mono">'+(r.s.closed?r.s.reported+'/'+r.s.closed:'–')+'</td></tr>'}).join('')+'</tbody></table></div></section>':'';
  return head+trNav()+ctl+banner+tbl+un+secTbl;
}
function rpCsv(){
  var d=deptById(ui.rpDept),idx=trIndex(),W=periodWeeks(ui.rpPeriod),K=ui.rpKind;
  var q=function(v){v=String(v);return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v};
  var out=[['Department','Year','Section','Planned hrs (reported weeks)','Completed hrs','Net vs plan hrs','Adherence %','Weeks reported','Weeks closed'].join(',')];
  tClassesOf(d.id).forEach(function(c){var t=trStats([c.id],W,K,idx);out.push([d.code,c.year,c.section,t.pp?rnd1(t.pp):'',t.pp?rnd1(t.actual):'',t.pp?rnd1(t.diff):'',t.adh===null?'':Math.round(t.adh*100),t.reported,t.closed].map(q).join(','))});
  var T2=trStats(tClassesOf(d.id).map(function(c){return c.id}),W,K,idx);
  out.push('','Load type,Kind,Planned hrs (reported weeks),Completed hrs,Net vs plan hrs,Adherence %,Weeks reported,Weeks closed');
  loadList().filter(function(l){return !K||l.kind===K}).forEach(function(l){var b=T2.byLoad[l.id];if(!b)return;out.push([l.name,l.kind,b.pp?rnd1(b.pp):'',b.pp?rnd1(b.a):'',b.pp?rnd1(b.a-b.pp):'',b.pp?Math.round(Math.max(0,1-b.abs/b.pp)*100):'',b.reported,b.closed].map(q).join(','))});
  var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([out.join('\n')],{type:'text/csv'}));a.download='academic-progress-'+d.code+'-'+ui.rpPeriod+'.csv';document.body.appendChild(a);a.click();setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},500);
}
function kindTag(h){return h.kind==='working'?'<span class="dtag work">Working day</span>':(h.slotFrom?'<span class="dtag">Part day</span> <span class="note">'+esc(holPeriods(h))+'</span>':'<span class="dtag">Off day</span>')}
function trCalendar(cid,canMark,lab){
  var m=ui.trMonth,first=m+'-01',start=mondayOf(first),y=+m.slice(0,4),mo=+m.slice(5,7),last=new Date(Date.UTC(y,mo,0)).toISOString().slice(0,10);
  var title=new Date(first+'T00:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'});
  var cells='',d=start;
  while(d<=last||new Date(d+'T00:00:00Z').getUTCDay()!==1){
    var inM=d.slice(0,7)===m,i=tday(cid,d),cls2='cal '+(i.off?(i.weekend?'weekend':(i.cc?'cc':(i.own?'off own':'off'))):(i.entry?'wk':(i.marker?'work part':'work')))+(inM?'':' out')+(d===today?' today':''),lab=i.marker||(i.weekend?'':i.title);
    cells+='<'+(canMark&&inM?'button':'div')+' class="'+cls2+'"'+(canMark&&inM?' data-act="calday" data-d="'+d+'" data-off="'+(i.off?1:0)+'"':'')+' title="'+esc(i.title)+'"><b>'+(+d.slice(8))+'</b><span>'+esc(lab)+'</span></'+(canMark&&inM?'button':'div')+'>';
    d=addD(d,1);if(d>last&&new Date(d+'T00:00:00Z').getUTCDay()===1)break;
  }
  var hd=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(function(n){return '<div class="calh">'+n+'</div>'}).join('');
  return '<div class="calbox"><div class="rowhead"><b>'+title+' · '+esc(lab||classLabel(cid))+'</b><span class="seg"><button class="btn sm" data-act="trmonth" data-n="-1">Previous</button><button class="btn sm" data-act="trmonth" data-n="0">This month</button><button class="btn sm" data-act="trmonth" data-n="1">Next</button></span></div><div class="calgrid">'+hd+cells+'</div><p class="note" style="margin:6px 0 0"><span class="lg work"></span>Working <span class="lg off"></span>Off day <span class="lg weekend"></span>Weekend <span class="lg wk"></span>Converted to working <span class="lg cc"></span>Class change <span class="lg part"></span>Part day'+(canMark?'. Click a date to mark it off, or to make an off day a working day.':'.')+'</p></div>';
}
function trIsGroup(sel){return sel==='ALL'||(typeof sel==='string'&&sel.indexOf('Y:')===0)}
function trIds(sel){var cl=tClassesOf(ui.trDept);if(sel==='ALL')return cl.map(function(c){return c.id});if(trIsGroup(sel)){var y=+sel.slice(2);return cl.filter(function(c){return c.year===y}).map(function(c){return c.id})}return [sel]}
function trScope(sel){return sel==='ALL'?'D:'+ui.trDept:trIsGroup(sel)?'Y:'+ui.trDept+':'+sel.slice(2):sel}
function trGroupLabel(sel){var d=deptById(ui.trDept);return sel==='ALL'?'All years and sections of '+(d?d.code:''):'Year '+sel.slice(2)+' · all sections'}
function weeksOfMonth(m){var first=m+'-01',last=new Date(Date.UTC(+m.slice(0,4),+m.slice(5,7),0)).toISOString().slice(0,10),r=[];for(var w=mondayOf(first);w<=last;w=addD(w,7)){if(addD(w,4)>=first)r.push(w)}return r}
function cellVals(ids,week,loadId){
  var ps=[],as=[];
  ids.forEach(function(id){var r=planRow(id,week,loadId);ps.push(r?r.planned:0);as.push(r&&r.actual!==undefined&&r.actual!==null?r.actual:null)});
  var pc=ps.every(function(x){return x===ps[0]}),ac=as.every(function(x){return x===as[0]});
  return {p:pc?ps[0]:null,a:ac?as[0]:null,pMixed:!pc,aMixed:!ac};
}
function monthOptions(){
  var r=[],b=new Date(today.slice(0,7)+'-01T00:00:00Z');
  for(var k=-6;k<=12;k++){var d=new Date(Date.UTC(b.getUTCFullYear(),b.getUTCMonth()+k,1)),v=d.toISOString().slice(0,7);r.push(v)}
  if(r.indexOf(ui.trMonth)<0){r.push(ui.trMonth);r.sort()}
  return r;
}
function trControlsHTML(depts,cls,ws){
  var years=yearsOf(cls),mo=monthOptions();
  return (depts.length>1?'<label>Department<select id="tr-dept" data-set="trDept">'+depts.map(function(d){return '<option value="'+d.id+'"'+(d.id===ui.trDept?' selected':'')+'>'+esc(d.code+' – '+d.name)+'</option>'}).join('')+'</select></label>':'')+
    '<label>Year and section<select id="tr-class" data-set="trClass"><optgroup label="Whole groups"><option value="ALL"'+(ui.trClass==='ALL'?' selected':'')+'>All years and sections</option>'+years.map(function(y){return '<option value="Y:'+y+'"'+(ui.trClass==='Y:'+y?' selected':'')+'>Year '+y+' · all sections</option>'}).join('')+'</optgroup><optgroup label="One section">'+cls.map(function(c){return '<option value="'+c.id+'"'+(c.id===ui.trClass?' selected':'')+'>Year '+c.year+' · Section '+esc(c.section)+'</option>'}).join('')+'</optgroup></select></label>'+
    (ws?'<label>Month<select id="tr-month" data-set="trMonth">'+mo.map(function(m){return '<option value="'+m+'"'+(m===ui.trMonth?' selected':'')+'>'+new Date(m+'-01T00:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'})+'</option>'}).join('')+'</select></label>'+
    '<label>Week<select id="tr-week" data-set="trWeek">'+ws.map(function(w,i){return '<option value="'+w+'"'+(w===ui.trWeek?' selected':'')+'>Week '+(i+1)+' · '+fmtShort(w)+' to '+fmtShort(addD(w,4))+'</option>'}).join('')+'</select></label>':'');
}
function trControls(depts,cls){return '<div class="panel"><div class="filters">'+trControlsHTML(depts,cls)+'</div></div>'}
function mTrack(){
  var rows=S.depts.map(function(d){
    var cl=classesOf(d.id);if(!cl.length)return '';
    var on=cl.filter(function(c){return c.tracked}).length;
    return '<tr><td><label class="chk"><input type="checkbox" data-trk="d:'+d.id+'"'+(on===cl.length?' checked':'')+'> <b>'+esc(d.name)+'</b> <span class="tcode">'+esc(d.code)+'</span></label><div class="note">'+(on?on+' of '+cl.length+' sections in the tracker':'Not in the tracker')+'</div></td><td>'+yearsOf(cl).map(function(y){return '<div class="yrow"><span class="yl">Year '+y+'</span>'+cl.filter(function(c){return c.year===y}).map(function(c){return '<label class="chip'+(c.tracked?' on':'')+'"><input type="checkbox" data-trk="c:'+c.id+'"'+(c.tracked?' checked':'')+'> '+esc(c.section)+'</label>'}).join('')+'</div>'}).join('')+'</td></tr>';
  }).join('');
  return '<div class="rowhead" style="margin-bottom:10px"><span class="note">'+S.classes.filter(function(c){return c.tracked}).length+' of '+S.classes.length+' sections are in the tracker.</span><span><button class="btn sm primary" data-act="maptrk" data-v="all">Map every department</button> <button class="btn sm" data-act="maptrk" data-v="none">Clear all</button></span></div><div class="scroll"><table class="tbl"><thead><tr><th>Department</th><th>Years and sections shown in the Academic tracker</th></tr></thead><tbody>'+rows+'</tbody></table></div>'+(S.classes.length?'':noMatch(0,'Add years and sections first in Masters → Years & sections.'));
}
function mLoads(){
  var L=loadList().filter(function(l){return hit(mfv('loads','q'),[l.name,l.kind])&&(!mfv('loads','kind')||l.kind===mfv('loads','kind'))});
  return mfBar('loads',[mfTxt('loads','Search','Load type name'),mfSel('loads','kind','Kind',LOAD_KINDS.map(function(k){return [k,k]}))],L.length,S.loads.length)+'<div class="scroll"><table class="tbl"><thead><tr><th>Load type</th><th>Kind</th><th>Weekly plans using it</th><th></th></tr></thead><tbody>'+
  L.map(function(l){var k='load:'+l.id;return '<tr><td><b>'+esc(l.name)+'</b></td><td><span class="badge '+(l.kind==='Academic'?'b-ok':'b-wait')+'">'+l.kind+'</span></td><td class="mono">'+S.wplans.filter(function(r){return r.loadId===l.id}).length+'</td><td class="act"><button class="btn sm" data-act="edit" data-t="load" data-id="'+l.id+'">Edit</button><button class="btn sm danger" data-act="del" data-k="'+k+'">'+(ui.confirm===k?'Confirm delete':'Delete')+'</button></td></tr>'}).join('')+'</tbody></table></div>'+(L.length?'':noMatch(S.loads.length,'No load types yet. Add theory, lab, aptitude training and so on.'));
}
function mOffdays(){
  var L=S.holidays.slice().sort(function(a,b){return b.dateFrom.localeCompare(a.dateFrom)}).filter(function(h){return hit(mfv('offdays','q'),[h.title,h.classId?classLabel(h.classId):'all departments',h.by||''])&&(!mfv('offdays','scope')||(mfv('offdays','scope')==='all'?!h.classId:!!h.classId))});
  return mfBar('offdays',[mfTxt('offdays','Search','Title or section'),mfSel('offdays','scope','Applies to',[['all','Whole campus'],['class','A year and section']])],L.length,S.holidays.length)+'<div class="scroll"><table class="tbl"><thead><tr><th>Dates</th><th>Days</th><th>Type</th><th>Title</th><th>Applies to</th><th>Added by</th><th></th></tr></thead><tbody>'+
  L.map(function(h){var k='off:'+h.id,n=Math.round((Date.parse(h.dateTo)-Date.parse(h.dateFrom))/864e5)+1;return '<tr><td class="mono" style="white-space:nowrap">'+(h.dateFrom===h.dateTo?fmtLong(h.dateFrom):fmtShort(h.dateFrom)+' – '+fmtLong(h.dateTo))+'</td><td class="mono">'+n+'</td><td>'+kindTag(h)+'</td><td><b>'+esc(h.title)+'</b></td><td>'+(h.classId?esc(classLabel(h.classId)):'<span class="dtag central">All departments</span>')+'</td><td class="note">'+esc(h.by||'')+'</td><td class="act"><button class="btn sm" data-act="edit" data-t="offday" data-id="'+h.id+'">Edit</button><button class="btn sm danger" data-act="del" data-k="'+k+'">'+(ui.confirm===k?'Confirm delete':'Delete')+'</button></td></tr>'}).join('')+'</tbody></table></div>'+(L.length?'':noMatch(S.holidays.length,'No off days yet. Add central holidays such as Gandhi Jayanti, with a date range for more than one day.'));
}
function yearsOf(cl){var r=[];cl.forEach(function(c){if(r.indexOf(c.year)<0)r.push(c.year)});return r.sort(function(a,b){return a-b})}
function scopeIds(sc){
  if(sc===''||sc==null)return [null];
  if(sc.indexOf('D:')===0)return tClassesOf(sc.slice(2)).map(function(c){return c.id});
  if(sc.indexOf('Y:')===0){var pp=sc.split(':');return tClassesOf(pp[1]).filter(function(c){return c.year===+pp[2]}).map(function(c){return c.id})}
  return [sc];
}
function scopeHTML(val,noCampus,id){
  var u=me(),admin=u.role==='admin',o='';
  if(admin&&!noCampus)o+='<option value=""'+(val===''?' selected':'')+'>All departments (whole campus)</option>';
  var ds=S.depts.filter(function(d){return admin||myDepts().indexOf(d.id)>-1});
  ds.forEach(function(d){var cl=tClassesOf(d.id);if(!cl.length)return;
    o+='<optgroup label="'+esc(d.code+' – '+d.name)+'"><option value="D:'+d.id+'"'+(val==='D:'+d.id?' selected':'')+'>All years and sections of '+esc(d.code)+'</option>'+yearsOf(cl).map(function(yr){return '<option value="Y:'+d.id+':'+yr+'"'+(val==='Y:'+d.id+':'+yr?' selected':'')+'>Year '+yr+' · all sections</option>'}).join('')+cl.map(function(c){return '<option value="'+c.id+'"'+(val===c.id?' selected':'')+'>Year '+c.year+' · Section '+esc(c.section)+'</option>'}).join('')+'</optgroup>'});
  return '<select id="'+(id||'f-scope')+'" name="scope">'+o+'</select>';
}

function vEvents(){

  var upc=S.events.filter(function(e){return e.date>=today}).sort(function(a,b){return a.date.localeCompare(b.date)});
  var past=S.events.filter(function(e){return e.date<today}).sort(function(a,b){return b.date.localeCompare(a.date)});
  var th='<thead><tr><th>Date</th><th>Time</th><th>Venue</th><th>Event</th><th>Requested by</th><th>Status</th><th></th></tr></thead>';
  return '<div class="head"><div><h2>Events</h2><p>'+(canApprove()?'Approve or decline requests. Pending requests already hold their slots.':'Events booked across campus. Requests from stakeholders are confirmed by the head of institute.')+'</p></div></div>'+
    '<section><h3 style="margin-bottom:10px">Upcoming</h3>'+(upc.length?'<div class="scroll"><table class="tbl">'+th+'<tbody>'+upc.map(evRow).join('')+'</tbody></table></div>':emptyBox('No upcoming events. Find a free venue in '+(canBook()?'Availability':'the Availability tab')+'.'))+'</section>'+
    (past.length?'<section><button class="btn sm" data-act="togglePast">'+(ui.evShowPast?'Hide':'Show')+' '+past.length+' past event'+(past.length>1?'s':'')+'</button>'+(ui.evShowPast?'<div class="scroll" style="margin-top:10px"><table class="tbl">'+th+'<tbody>'+past.map(evRow).join('')+'</tbody></table></div>':'')+'</section>':'');
}

function vTimetable(){
  var u=me(),sl=slotList();
  var deptId=u.role==='admin'?ui.ttDept:hodDept(ui.ttDept);
  var d=deptById(deptId);
  var head='<div class="head"><div><h2>'+(u.role==='admin'?'Department timetables':'Timetable · '+(d?esc(d.name):''))+'</h2><p>Click a cell to add or edit a class. The system blocks a second class for the same venue, faculty member or section in one period.</p></div>'+
    ((u.role==='admin'||myDepts().length>1)?'<label class="fld" style="min-width:240px">Department<select id="tt-dept" data-set="ttDept">'+deptOpts().filter(function(o){return u.role==='admin'||myDepts().indexOf(o[0])>-1}).map(function(o){return '<option value="'+o[0]+'"'+(o[0]===deptId?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select></label>':'')+'</div>';
  if(!d)return head+emptyBox('No department is linked to this account. Ask the administrator to set it in Masters → Users.');
  var rs=S.resources.filter(function(r){return r.deptId===d.id});
  if(!rs.length)return head+emptyBox(esc(d.code)+' has no venues yet. The administrator can allocate lecture theatres and labs in Masters → Allocation.');
  if(!ui.ttRes||rs.every(function(r){return r.id!==ui.ttRes}))ui.ttRes=rs[0].id;
  if(!sl.length)return head+emptyBox('No time slots are defined yet.');
  var modes='<div class="seg"><button class="btn sm'+(ui.ttMode==='week'?' on':'')+'" data-act="mode" data-v="week">Weekly, one venue</button><button class="btn sm'+(ui.ttMode==='day'?' on':'')+'" data-act="mode" data-v="day">Daily, all venues</button></div> <button class="btn primary sm" data-act="fullday">Allot a full day</button> <button class="btn sm" data-act="lunch" data-id="'+d.id+'">'+(lunchText(d)?'Lunch break for '+esc(d.code)+': '+esc(lunchText(d)):'Set lunch break for '+esc(d.code))+'</button>';
  var nb=sl.filter(function(x){return !x.isBreak&&!isLunch(d.id,x.id)}).length;
  var grid='',summary='';
  var mk=function(r,day,s){
    if(s.isBreak)return '<td><div class="cell brk">'+esc(s.label)+'</div></td>';
    if(isLunch(d.id,s.id))return '<td><div class="cell brk">Lunch</div></td>';
    var e=S.tt.filter(function(t){return t.resId===r.id&&t.day===day&&t.slotId===s.id})[0];
    return e?'<td><button class="cell cls edit" style="--h:'+d.h+'" data-act="ttcell" data-id="'+e.id+'" data-res="'+r.id+'" data-day="'+day+'" data-slot="'+s.id+'"><b>'+esc(ttLabel(e))+'</b><span>'+esc(e.title)+'</span>'+(e.faculty?'<span>'+esc(e.faculty)+'</span>':'')+'</button></td>'
      :'<td><button class="cell free edit" data-act="ttcell" data-res="'+r.id+'" data-day="'+day+'" data-slot="'+s.id+'" aria-label="Add class '+DAYF[day]+' '+esc(s.label)+'"><i>+ Add</i></button></td>';
  };
  var tm=function(s){return '<th class="tm">'+esc(s.label)+'<small>'+s.start+'–'+s.end+'</small></th>'};
  if(ui.ttMode==='week'){
    var r=resById(ui.ttRes),used=S.tt.filter(function(t){return t.resId===r.id}).length;
    grid='<div class="seg">'+rs.map(function(x){return '<button class="btn sm'+(x.id===r.id?' on':'')+'" data-act="ttres" data-v="'+x.id+'">'+esc(x.name)+'</button>'}).join('')+'</div>'+
      '<div class="scroll"><table class="grid"><thead><tr><th class="tm">Period</th>'+DAYS.map(function(x,i){return '<th>'+DAYF[i]+'</th>'}).join('')+'</tr></thead><tbody>'+
      sl.map(function(s){return '<tr>'+tm(s)+DAYS.map(function(x,i){return mk(r,i,s)}).join('')+'</tr>'}).join('')+'</tbody></table></div>';
    summary=esc(r.name)+' · '+esc(r.type)+' · '+r.capacity+' seats · '+used+' of '+(6*nb)+' weekly slots in use';
  } else {
    var used2=S.tt.filter(function(t){return rs.some(function(r){return r.id===t.resId})&&t.day===ui.ttDay}).length;
    grid='<div class="seg">'+DAYF.map(function(x,i){return '<button class="btn sm'+(i===ui.ttDay?' on':'')+'" data-act="ttday" data-v="'+i+'">'+x+'</button>'}).join('')+'</div>'+
      '<div class="scroll"><table class="grid"><thead><tr><th class="tm">Period</th>'+rs.map(function(x){return '<th>'+esc(x.name)+'<small>'+x.capacity+' seats</small></th>'}).join('')+'</tr></thead><tbody>'+
      sl.map(function(s){return '<tr>'+tm(s)+rs.map(function(x){return mk(x,ui.ttDay,s)}).join('')+'</tr>'}).join('')+'</tbody></table></div>';
    summary=DAYF[ui.ttDay]+' · '+used2+' of '+(rs.length*nb)+' venue-periods scheduled';
  }
  return head+'<div class="filters" style="justify-content:space-between;align-items:center">'+modes+'<span class="note">'+summary+'</span></div>'+grid;
}

/* ---------- list filters ---------- */
function mfv(t,f){return ui.mf[t+'.'+f]||''}
var hit=function(q,arr){q=(q||'').trim().toLowerCase();return !q||arr.join(' ').toLowerCase().indexOf(q)>-1};
var mfTxt=function(t,label,ph){return '<label class="fld"><span>'+label+'</span><input type="search" id="mf-'+t+'-q" data-mf="'+t+'.q" value="'+esc(mfv(t,'q'))+'" placeholder="'+esc(ph||'Type to filter')+'" autocomplete="off"></label>'};
var mfSel=function(t,f,label,opts){return '<label class="fld"><span>'+label+'</span><select id="mf-'+t+'-'+f+'" data-mf="'+t+'.'+f+'">'+[['','All']].concat(opts).map(function(o){return '<option value="'+esc(o[0])+'"'+(String(o[0])===mfv(t,f)?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select></label>'};
function mfBar(t,parts,shown,total){
  var on=Object.keys(ui.mf).some(function(k){return k.indexOf(t+'.')===0&&ui.mf[k]});
  return '<div class="panel mfbar"><div class="filters">'+parts.join('')+(on?'<button class="btn sm" data-act="mfclear" data-t="'+t+'">Clear filters</button>':'')+'<span class="note">'+shown+' of '+total+' shown</span></div></div>';
}
var bldOpts=function(){return S.buildings.slice().sort(function(a,b){return a.name.localeCompare(b.name)}).map(function(b){return [b.id,b.name]})};
var floorOpts=function(){return floorList().map(function(f){return [f.id,f.name]})};
var allocOpts=function(){return [['none','Central pool (unallocated)']].concat(S.depts.map(function(d){return [d.id,d.code+' – '+d.name]}))};
function resFilter(t){
  return S.resources.filter(function(r){
    var b=bldById(r.buildingId),f=floorById(r.floorId);
    return hit(mfv(t,'q'),[r.name,r.equipment||'',r.type,b?b.name:'',f?f.name:''])&&(!mfv(t,'type')||r.type===mfv(t,'type'))&&(!mfv(t,'bld')||r.buildingId===mfv(t,'bld'))&&(!mfv(t,'fl')||r.floorId===mfv(t,'fl'))&&(!mfv(t,'dept')||(mfv(t,'dept')==='none'?!r.deptId:r.deptId===mfv(t,'dept')));
  });
}
function resBar(t,L){return mfBar(t,[mfTxt(t,'Search','Name, equipment, building'),mfSel(t,'type','Type',TYPES.map(function(x){return [x,x]})),mfSel(t,'bld','Building',bldOpts()),mfSel(t,'fl','Floor',floorOpts()),mfSel(t,'dept','Allocated to',allocOpts())],L.length,S.resources.length)}
var noMatch=function(total,empty){return total?emptyBox('Nothing matches these filters.'):emptyBox(empty)};

function mDepts(){
  var L=S.depts.filter(function(d){return hit(mfv('depts','q'),[d.name,d.code])});
  return mfBar('depts',[mfTxt('depts','Search','Name or code')],L.length,S.depts.length)+'<div class="scroll"><table class="tbl"><thead><tr><th>Code</th><th>Department</th><th>Venues</th><th>Users</th><th>Lunch break</th><th></th></tr></thead><tbody>'+
  L.map(function(d){var k='dept:'+d.id;return '<tr><td>'+dtag(d.id)+'</td><td>'+esc(d.name)+'</td><td class="mono">'+S.resources.filter(function(r){return r.deptId===d.id}).length+'</td><td class="mono">'+S.users.filter(function(x){return deptIdsOf(x).indexOf(d.id)>-1}).length+'</td><td class="note">'+(lunchText(d)?esc(lunchText(d)):'<span class="muted">Not set</span>')+' <button class="link" data-act="lunch" data-id="'+d.id+'">Set</button></td><td class="act"><button class="btn sm" data-act="edit" data-t="dept" data-id="'+d.id+'">Edit</button><button class="btn sm danger" data-act="del" data-k="'+k+'">'+(ui.confirm===k?'Confirm delete':'Delete')+'</button></td></tr>'}).join('')+'</tbody></table></div>'+(L.length?'':noMatch(S.depts.length,'No departments yet.'));
}
function mBuildings(){
  var L=S.buildings.filter(function(b){return hit(mfv('bld','q'),[b.name])});
  return mfBar('bld',[mfTxt('bld','Search','Building name')],L.length,S.buildings.length)+'<div class="scroll"><table class="tbl"><thead><tr><th>Building</th><th>Venues</th><th></th></tr></thead><tbody>'+
  L.map(function(b){var k='bld:'+b.id;return '<tr><td><b>'+esc(b.name)+'</b></td><td class="mono">'+S.resources.filter(function(r){return r.buildingId===b.id}).length+'</td><td class="act"><button class="btn sm" data-act="edit" data-t="building" data-id="'+b.id+'">Edit</button><button class="btn sm danger" data-act="del" data-k="'+k+'">'+(ui.confirm===k?'Confirm delete':'Delete')+'</button></td></tr>'}).join('')+'</tbody></table></div>'+(L.length?'':noMatch(S.buildings.length,'No buildings yet. Add one before creating venues.'));
}
function mFloors(){
  var L=floorList().filter(function(f){return hit(mfv('floors','q'),[f.name,String(f.level)])});
  return mfBar('floors',[mfTxt('floors','Search','Floor name or level')],L.length,S.floors.length)+'<div class="scroll"><table class="tbl"><thead><tr><th>Floor</th><th>Level</th><th>Venues</th><th></th></tr></thead><tbody>'+
  L.map(function(f){var k='floor:'+f.id;return '<tr><td><b>'+esc(f.name)+'</b></td><td class="mono">'+f.level+'</td><td class="mono">'+S.resources.filter(function(r){return r.floorId===f.id}).length+'</td><td class="act"><button class="btn sm" data-act="edit" data-t="floor" data-id="'+f.id+'">Edit</button><button class="btn sm danger" data-act="del" data-k="'+k+'">'+(ui.confirm===k?'Confirm delete':'Delete')+'</button></td></tr>'}).join('')+'</tbody></table></div>'+(L.length?'':noMatch(S.floors.length,'No floors yet. Add one before creating venues.'));
}
function mClasses(){
  var rows=S.classes.slice().sort(function(a,b){return ((deptById(a.deptId)||{}).code||'').localeCompare((deptById(b.deptId)||{}).code||'')||a.year-b.year||a.section.localeCompare(b.section)});
  rows=rows.filter(function(c){return hit(mfv('classes','q'),[classLabel(c.id),c.section])&&(!mfv('classes','dept')||c.deptId===mfv('classes','dept'))&&(!mfv('classes','year')||String(c.year)===mfv('classes','year'))});
  return mfBar('classes',[mfTxt('classes','Search','e.g. CSE 3A'),mfSel('classes','dept','Department',S.depts.map(function(d){return [d.id,d.code+' – '+d.name]})),mfSel('classes','year','Year',[1,2,3,4,5,6].map(function(y){return [String(y),'Year '+y]}))],rows.length,S.classes.length)+'<div class="scroll"><table class="tbl"><thead><tr><th>Department</th><th>Year</th><th>Section</th><th>Label</th><th>Students</th><th>Lab groups</th><th>Periods / week</th><th></th></tr></thead><tbody>'+
  rows.map(function(c){var k='cls:'+c.id,gs=groupsOf(c.id);return '<tr><td>'+dtag(c.deptId)+'</td><td class="mono">Year '+c.year+'</td><td class="mono">'+esc(c.section)+'</td><td><b>'+esc(classLabel(c.id))+'</b></td><td class="mono">'+(c.strength||'–')+'</td><td>'+(gs.length?gs.map(function(g){var gk='grp:'+g.id;return '<span class="gchip">'+esc(g.name)+(g.strength?' <small>'+g.strength+'</small>':'')+'<button class="gx" data-act="del" data-k="'+gk+'" title="Remove '+esc(g.name)+'">'+(ui.confirm===gk?'sure?':'×')+'</button></span>'}).join(' '):'<span class="muted">None</span>')+' <button class="btn sm" data-act="split" data-id="'+c.id+'">'+(gs.length?'Add':'Split')+'</button></td><td class="mono">'+(function(){var u={};S.tt.forEach(function(t){if(t.classId===c.id)u[t.day+'|'+t.slotId]=1});return Object.keys(u).length})()+'</td><td class="act"><button class="btn sm" data-act="edit" data-t="class" data-id="'+c.id+'">Edit</button><button class="btn sm danger" data-act="del" data-k="'+k+'">'+(ui.confirm===k?'Confirm delete':'Delete')+'</button></td></tr>'}).join('')+'</tbody></table></div>'+(rows.length?'':noMatch(S.classes.length,'No years or sections yet. Add them so department heads can pick them in the timetable.'));
}
function vClasses(){
  var u=me(),head='<div class="head"><div><h2>Rooms by year and section</h2><p>See which classrooms and labs each year and section uses, and its full week.</p></div>';
  if(!S.depts.length)return head+'</div>'+emptyBox('No departments yet.');
  if(!ui.clDept||!deptById(ui.clDept))ui.clDept=(u.role==='hod'&&deptById(u.deptId))?u.deptId:S.depts[0].id;
  var d=deptById(ui.clDept),cl=classesOf(d.id),sl=slotList();
  head+='<label class="fld" style="min-width:240px">Department<select id="cl-dept" data-set="clDept">'+deptOpts().map(function(o){return '<option value="'+o[0]+'"'+(o[0]===ui.clDept?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select></label></div>';
  if(!cl.length)return head+emptyBox(esc(d.code)+' has no years or sections yet. The administrator adds them in Masters → Years & sections.');
  if(!ui.clId||!cl.some(function(c){return c.id===ui.clId}))ui.clId=cl[0].id;
  var rows=cl.map(function(c){
    var ent=S.tt.filter(function(t){return t.classId===c.id}),cnt={};
    ent.forEach(function(t){cnt[t.resId]=(cnt[t.resId]||0)+1});
    var ids=Object.keys(cnt).sort(function(a,b){return cnt[b]-cnt[a]}),main=ids.filter(function(id){var r=resById(id);return r&&r.type==='Lecture theatre'})[0];
    return '<tr'+(c.id===ui.clId?' style="background:var(--accent-soft)"':'')+'><td><button class="btn sm'+(c.id===ui.clId?' on':'')+'" data-act="clsel" data-v="'+c.id+'">'+esc(classLabel(c.id))+'</button></td><td>'+(main?'<b>'+esc(resById(main).name)+'</b><br><span class="note">'+esc(locStr(resById(main)))+'</span>':'<span class="muted">–</span>')+'</td><td><div class="chips">'+(ids.length?ids.map(function(id){var r=resById(id);return '<span class="chip">'+esc(r?r.name:'?')+' ×'+cnt[id]+'</span>'}).join(''):'<span class="muted">No classes scheduled</span>')+'</div></td><td class="mono">'+ent.length+'</td></tr>';
  }).join('');
  var c=classById(ui.clId);
  var grid='<div class="scroll"><table class="grid"><thead><tr><th class="tm">Period</th>'+DAYF.map(function(n){return '<th>'+n+'</th>'}).join('')+'</tr></thead><tbody>'+sl.map(function(s){
    return '<tr><th class="tm">'+esc(s.label)+'<small>'+s.start+'–'+s.end+'</small></th>'+DAYF.map(function(n,i){
      if(s.isBreak||isLunch(d.id,s.id))return '<td><div class="cell brk">'+(s.isBreak?'Break':'Lunch')+'</div></td>';
      var es=S.tt.filter(function(t){return t.classId===c.id&&t.day===i&&t.slotId===s.id});
      return '<td>'+(es.length?es.map(function(e){var r=resById(e.resId);return '<div class="cell cls" style="--h:'+d.h+'" title="'+esc(r?locStr(r):'')+'"><b>'+(e.groupId?esc((grpById(e.groupId)||{}).name||'')+' · ':'')+esc(e.title)+'</b>'+(e.faculty?'<span>'+esc(e.faculty)+'</span>':'')+'<span>Room: '+esc(r?r.name:'?')+'</span></div>'}).join(''):'<div class="cell free"><i>–</i></div>')+'</td>'}).join('')+'</tr>'}).join('')+'</tbody></table></div>';
  return head+'<div class="scroll"><table class="tbl"><thead><tr><th>Year and section</th><th>Main classroom</th><th>All rooms used (periods per week)</th><th>Periods</th></tr></thead><tbody>'+rows+'</tbody></table></div>'+
    '<section><h3 style="margin-bottom:10px">Week of '+esc(classFull(c))+'</h3>'+grid+'</section>';
}
function mSlots(){
  var L=slotList().filter(function(x){return hit(mfv('slots','q'),[x.label,x.start,x.end])&&(!mfv('slots','kind')||(mfv('slots','kind')==='break'?x.isBreak:!x.isBreak))});
  return mfBar('slots',[mfTxt('slots','Search','Label or time'),mfSel('slots','kind','Kind',[['period','Periods'],['break','Breaks']])],L.length,S.slots.length)+'<div class="scroll"><table class="tbl"><thead><tr><th>Label</th><th>Start</th><th>End</th><th>Minutes</th><th></th></tr></thead><tbody>'+
  L.map(function(s){var k='slot:'+s.id;return '<tr><td><b>'+esc(s.label)+'</b>'+(s.isBreak?' <span class="badge b-wait">Break</span>':'')+'</td><td class="mono">'+s.start+'</td><td class="mono">'+s.end+'</td><td class="mono">'+(toMin(s.end)-toMin(s.start))+'</td><td class="act"><button class="btn sm" data-act="edit" data-t="slot" data-id="'+s.id+'">Edit</button><button class="btn sm danger" data-act="del" data-k="'+k+'">'+(ui.confirm===k?'Confirm delete':'Delete')+'</button></td></tr>'}).join('')+'</tbody></table></div>'+(L.length?'':noMatch(S.slots.length,'No time slots yet.'));
}
function mRes(){
  var L=resFilter('res');
  return resBar('res',L)+'<div class="scroll"><table class="tbl"><thead><tr><th>Venue</th><th>Type</th><th>Building</th><th>Floor</th><th>Seats</th><th>Equipment</th><th>Allocated to</th><th></th></tr></thead><tbody>'+
  L.map(function(r){var k='res:'+r.id;return '<tr><td><b>'+esc(r.name)+'</b></td><td>'+tcode(r.type)+esc(r.type)+'</td><td>'+esc((bldById(r.buildingId)||{}).name||'–')+'</td><td>'+esc((floorById(r.floorId)||{}).name||'–')+'</td><td class="mono">'+r.capacity+'</td><td>'+esc(r.equipment)+'</td><td>'+dtag(r.deptId)+'</td><td class="act"><button class="btn sm" data-act="edit" data-t="resource" data-id="'+r.id+'">Edit</button><button class="btn sm danger" data-act="del" data-k="'+k+'">'+(ui.confirm===k?'Confirm delete':'Delete')+'</button></td></tr>'}).join('')+'</tbody></table></div>'+(L.length?'':noMatch(S.resources.length,'No venues yet.'));
}
function mUsers(){
  var L=S.users.filter(function(u){return hit(mfv('users','q'),[u.name,u.email||''])&&(!mfv('users','role')||u.role===mfv('users','role'))&&(!mfv('users','dept')||(mfv('users','dept')==='none'?!u.deptId:deptIdsOf(u).indexOf(mfv('users','dept'))>-1))});
  return mfBar('users',[mfTxt('users','Search','Name or email'),mfSel('users','role','Role',Object.keys(ROLE).map(function(k){return [k,ROLE[k]]})),mfSel('users','dept','Department',[['none','No department']].concat(S.depts.map(function(d){return [d.id,d.code+' – '+d.name]})))],L.length,S.users.length)+'<div class="scroll"><table class="tbl"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Department</th><th></th></tr></thead><tbody>'+
  L.map(function(u){var k='user:'+u.id;return '<tr><td><b>'+esc(u.name)+'</b></td><td>'+esc(u.email)+'</td><td>'+ROLE[u.role]+'</td><td>'+(u.deptId?deptIdsOf(u).map(function(i){return dtag(i)}).join(' '):'<span class="muted">–</span>')+'</td><td class="act"><button class="btn sm" data-act="edit" data-t="user" data-id="'+u.id+'">Edit</button><button class="btn sm danger" data-act="del" data-k="'+k+'">'+(ui.confirm===k?'Confirm delete':'Delete')+'</button></td></tr>'}).join('')+'</tbody></table></div>'+(L.length?'':noMatch(S.users.length,'No users yet.'));
}
function mAlloc(){
  var chips=S.depts.map(function(d){return '<span>'+dtag(d.id)+' <b class="mono">'+S.resources.filter(function(r){return r.deptId===d.id}).length+'</b></span>'}).join(' ')+' <span><span class="dtag central">Central pool</span> <b class="mono">'+S.resources.filter(function(r){return !r.deptId}).length+'</b></span>';
  var L=resFilter('alloc');
  return resBar('alloc',L)+'<p class="note" style="margin:0">A venue allocated to a department can be timetabled by that department head. Central pool venues have no timetable and stay open for events.</p><div class="chips" style="gap:14px">'+chips+'</div>'+
  '<div class="scroll"><table class="tbl"><thead><tr><th>Venue</th><th>Type</th><th>Seats</th><th>Classes per week</th><th>Allocated to</th></tr></thead><tbody>'+
  L.map(function(r){return '<tr><td><b>'+esc(r.name)+'</b></td><td>'+tcode(r.type)+esc(r.type)+'</td><td class="mono">'+r.capacity+'</td><td class="mono">'+S.tt.filter(function(t){return t.resId===r.id}).length+'</td><td><select id="alloc-'+r.id+'" data-alloc="'+r.id+'" aria-label="Allocate '+esc(r.name)+'">'+deptOpts('Central pool (no department)').map(function(o){return '<option value="'+o[0]+'"'+(o[0]===(r.deptId||'')?' selected':'')+'>'+esc(o[1])+'</option>'}).join('')+'</select></td></tr>'}).join('')+'</tbody></table></div>'+(L.length?'':noMatch(S.resources.length,'No venues yet.'));
}
function vMasters(){
  var subs=[['depts','Departments'],['classes','Years & sections'],['prog','Programmes'],['term','Academic session'],['subj','Subjects'],['slots','Time slots'],['bld','Buildings'],['floors','Floors'],['res','Venues'],['users','Users'],['alloc','Allocation'],['track','Tracker mapping'],['loads','Load types'],['offdays','Off days']];
  var add={depts:['dept','Add department'],classes:['class','Add year & sections'],slots:['slot','Add time slot'],bld:['building','Add building'],floors:['floor','Add floor'],res:['resource','Add venue'],users:['user','Add user'],loads:['load','Add load type'],offdays:['offday','Add off day'],prog:['prog','Add programme'],term:['term','Add term'],subj:['subj','Add subject']}[ui.mtab];
  var body={depts:mDepts,classes:mClasses,slots:mSlots,bld:mBuildings,floors:mFloors,res:mRes,users:mUsers,alloc:mAlloc,track:mTrack,loads:mLoads,offdays:mOffdays,prog:mProg,term:mTerm,subj:mSubj}[ui.mtab]();
  var blurb2={prog:'Programmes and how many semesters each one runs. A department is linked to one programme, and its years cannot go beyond it.',term:'The academic session runs in two terms: odd (semesters 1, 3, 5, 7) and even (2, 4, 6, 8). The current term decides each section\'s semester and the dates of the fortnights.',subj:'The subject master: each subject belongs to a programme and a semester (so a year), and to one department or to all of them. The syllabus tracker is built from it.',track:'Choose which departments, years and sections take part in the Academic tracker. Only mapped ones appear in the weekly plan, the progress report and the leaderboard.',loads:'Types of teaching and training hours that department heads plan and track every week, such as theory, laboratory or aptitude training.',offdays:'Central holidays for every department. Use a date range for more than one day. Department heads mark their own sections’ off days in the Academic tracker. Saturdays and Sundays are off by default; add a working day to override.'};
  var blurb={depts:'Departments that own venues and timetables.',classes:'Years and sections of each department. Department heads pick them from a dropdown when they schedule a class.',slots:'The periods of a college day. Timetables and bookings use these.',bld:'Buildings and blocks. They appear as a dropdown when you create a venue.',floors:'Floors, ordered by level. They appear as a dropdown when you create a venue.',res:'Inventory of lecture theatres, computer labs, seminar halls and auditoriums.',users:'Everyone who signs in, with a role and, for department heads, a department.',alloc:'Assign each venue to a department or leave it in the central pool.'}[ui.mtab];
  return '<div class="head"><div><h2>Masters</h2><p>'+(blurb2[ui.mtab]||blurb)+'</p></div>'+(ui.mtab==='subj'?'<button class="btn" data-act="subimp">Import list</button>':'')+(ui.mtab==='classes'?'<button class="btn" data-act="split" data-id="">Split all sections into groups</button>':'')+(add?'<button class="btn primary" data-act="add" data-t="'+add[0]+'">'+add[1]+'</button>':'')+'</div>'+
    '<div class="seg">'+subs.map(function(s){return '<button class="btn sm'+(ui.mtab===s[0]?' on':'')+'" data-act="mtab" data-v="'+s[0]+'">'+s[1]+'</button>'}).join('')+'</div>'+body;
}

/* ---------- modal ---------- */
function moveSection(v){
  var cur=resById(v.resId),dep=cur&&deptById(cur.deptId),day=+v.mvDay,slot=v.mvSlot;
  var rs=S.resources.filter(function(r){return r.deptId===(cur&&cur.deptId)});
  var free=rs.filter(function(r){return !S.tt.some(function(t){return t.id!==v.id&&t.resId===r.id&&t.day===day&&t.slotId===slot})});
  var others=S.tt.filter(function(t){return t.id!==v.id&&t.day===day&&t.slotId===slot});
  var fac=(v.faculty||'').trim().toLowerCase(),cg=splitCG(v.classId),cid=cg[0];
  var fc=fac&&others.filter(function(t){return t.faculty&&t.faculty.toLowerCase()===fac})[0];
  var cc=cid&&others.filter(function(t){return grpClash(t,cid,cg[1])})[0];
  var s=slotById(slot),moved=day!==v.day||slot!==v.slotId;
  var list;
  if(fc)list='<p class="err">'+esc(v.faculty)+' already teaches in '+esc(resById(fc.resId).name)+' at this time. Pick another period.</p>';
  else if(cc)list='<p class="err">'+esc(ttLabel(cc))+' already has a class in '+esc(resById(cc.resId).name)+' at this time. Pick another period.</p>';
  else if(!free.length)list='<p class="note" style="margin:0">No '+esc(dep?dep.code:'department')+' venue is free in '+DAYF[day]+' '+(s?esc(s.label):'')+'. Try another day or period.</p>';
  else list='<div class="venlist" role="radiogroup" aria-label="Free venues">'+free.map(function(r){
    return '<label class="ven"><input type="radio" name="moveTo" value="'+r.id+'"'+(r.id===v.moveTo?' checked':'')+'><span><b>'+esc(r.name)+'</b>'+(r.id===v.resId?' <span class="badge b-ok">Current venue</span>':'')+'<br><span class="note">'+tcode(r.type)+esc(r.type)+' · '+r.capacity+' seats · '+esc(locStr(r))+'</span></span></label>'}).join('')+'</div>';
  return '<fieldset class="move"><legend>Move this class</legend><p class="note" style="margin:0">Choose a new day and period, then pick one of the free '+esc(dep?dep.code:'')+' venues. '+(moved?'<b>Moving from '+DAYF[v.day]+' '+esc(slotById(v.slotId).label)+'.</b>':'Leave as is to keep the class where it is.')+'</p>'+
    '<div class="frow">'+fld('Day',sel('mvDay',DAYF.map(function(n,i){return [i,n]}),day).replace('<select ','<select data-mv="1" '))+fld('Period',sel('mvSlot',slotOpts(),slot).replace('<select ','<select data-mv="1" '))+'</div>'+list+'</fieldset>';
}
function modalHTML(){
  var m=ui.modal;if(!m)return '';
  var v=m.vals||{},title='',body='',extra='';
  switch(m.type){
    case 'dept':title=(v.id?'Edit':'Add')+' department';
      body=fld('Department name',tin('name',v.name,'required autocomplete="off"'))+fld('Short code',tin('code',v.code,'required maxlength="6" autocomplete="off"'))+fld('Programme',sel('programmeId',[['','Not set']].concat(S.programmes.map(function(p){return [p.id,p.code+' · '+p.semesters+' semesters']})),v.programmeId||''));break;
    case 'class':title=(v.id?'Edit':'Add')+' year and section';
      body=fld('Department',sel('deptId',deptOpts(),v.deptId||(S.depts[0]||{}).id))+'<div class="frow">'+fld('Year',sel('year',[1,2,3,4,5,6].map(function(y){return [y,'Year '+y]}),v.year||1))+fld(v.id?'Section':'Sections',tin('section',v.section,'required placeholder="A, B, C" autocomplete="off"'))+'</div>'+fld('Students per section (optional)',tin('strength',v.strength||'','type="number" min="0"'))+(v.id?'':'<p class="note" style="margin:0">Enter several sections separated by commas to add them together.</p>');break;
    case 'building':title=(v.id?'Edit':'Add')+' building';
      body=fld('Building name',tin('name',v.name,'required autocomplete="off"'));break;
    case 'floor':title=(v.id?'Edit':'Add')+' floor';
      body=fld('Floor name',tin('name',v.name,'required placeholder="4th floor" autocomplete="off"'))+fld('Level (0 = ground, -1 = basement)',tin('level',v.level==null?'':v.level,'type="number" step="1" required'));break;
    case 'slot':title=(v.id?'Edit':'Add')+' time slot';
      body=fld('Label',tin('label',v.label,'required maxlength="14"'))+'<div class="frow">'+fld('Start',tin('start',v.start||'09:00','type="time" required'))+fld('End',tin('end',v.end||'10:00','type="time" required'))+'</div><label class="chk"><input type="checkbox" name="isBreak" value="1"'+(v.isBreak?' checked':'')+'> This is a break (lunch). No classes or events can be placed in it.</label>';break;
    case 'resource':title=(v.id?'Edit':'Add')+' venue';
      body=fld('Name',tin('name',v.name,'required'))+'<div class="frow">'+fld('Type',sel('type',TYPES.map(function(t){return [t,t]}),v.type||TYPES[0]))+fld('Seats',tin('capacity',v.capacity||'','type="number" min="1" required'))+'</div>'+'<div class="frow">'+fld('Building',sel('buildingId',S.buildings.map(function(b){return [b.id,b.name]}),v.buildingId||(S.buildings[0]||{}).id))+fld('Floor',sel('floorId',floorList().map(function(f){return [f.id,f.name]}),v.floorId||(floorList()[0]||{}).id))+'</div>'+fld('Equipment',tin('equipment',v.equipment))+fld('Allocated to',sel('deptId',deptOpts('Central pool (no department)'),v.deptId||''));break;
    case 'split':{var sc0=v.classId?classById(v.classId):null;title=sc0?'Lab groups for '+classLabel(sc0.id):'Split all sections into lab groups';
      extra='<p class="ctx">Groups are named <b>G1, G2…</b> and shown as <b>'+(sc0?classLabel(sc0.id):'CSE-2-A')+'-G1</b>. The section\'s students are divided evenly. Existing groups are kept.</p>';
      body=fld('Number of groups',sel('count',[['2','2 groups (G1, G2)'],['3','3 groups'],['4','4 groups']],v.count||'2'))+(sc0?'':fld('Apply to',sel('deptId',[['','All departments']].concat(S.depts.map(function(d){return [d.id,d.code+' – '+d.name]})),v.deptId||'')));break}
    case 'prog':title=(v.id?'Edit':'Add')+' programme';
      body='<div class="frow">'+fld('Short name',tin('code',v.code,'required maxlength="16" placeholder="B.Tech" autocomplete="off"'))+fld('Semesters',tin('semesters',v.semesters||'','type="number" min="1" max="12" required placeholder="8"'))+'</div>'+fld('Full name',tin('name',v.name,'required maxlength="120" placeholder="Bachelor of Technology" autocomplete="off"'));break;
    case 'term':title=(v.id?'Edit':'Add')+' term';
      extra='<p class="ctx">Odd terms run semesters 1, 3, 5, 7 and even terms 2, 4, 6, 8. Fortnights are counted from the Monday of the start date.</p>';
      body='<div class="frow">'+fld('Session',tin('session',v.session,'required maxlength="7" placeholder="2026-27" autocomplete="off"'))+fld('Term',sel('kind',[['odd','Odd semesters'],['even','Even semesters']],v.kind||'odd'))+'</div><div class="frow">'+fld('Starts',tin('startDate',v.startDate||today,'type="date" required'))+fld('Ends',tin('endDate',v.endDate||addD(today,125),'type="date" required'))+'</div>';break;
    case 'subj':{var sp=progById(v.programmeId)||S.programmes[0]||{id:'',code:'',semesters:8},maps=v.maps&&v.maps.length?v.maps:[{deptId:'',semester:''}],dOpts=[['','Choose department'],['common','Common to all departments']].concat(progDepts(sp.id).map(function(d){return [d.id,d.code+' – '+d.name]})),smOpts=[['','Semester']];
      for(var q1=1;q1<=sp.semesters;q1++)smOpts.push([q1,'Semester '+q1]);
      title=(v.id?'Edit':'Add')+' subject';
      extra='<p class="ctx">A subject is entered once and can be taught in several departments and semesters. Add a row for each place it is taught.</p>';
      body='<div class="frow">'+fld('Code',tin('code',v.code,'required maxlength="24" autocomplete="off"'))+fld('Type',sel('type',[['Theory','Theory'],['Lab','Lab'],['Training','Training']],v.type||'Theory'))+'</div>'+fld('Subject name',tin('name',v.name,'required maxlength="160" autocomplete="off"'))+
        '<div class="frow">'+fld('Programme',sel('programmeId',S.programmes.map(function(p){return [p.id,p.code]}),sp.id).replace('<select ','<select data-mre="1" '))+fld('Units / modules',tin('units',v.units||5,'type="number" min="1" max="30" required'))+'</div>'+
        '<div class="maps"><div class="mapshead"><b>Taught in</b><span class="note">Departments of '+esc(sp.code)+' only</span></div>'+maps.map(function(m,i){return '<div class="maprow">'+sel('md'+i,dOpts,m.deptId||'').replace('<select ','<select aria-label="Department" ')+sel('ms'+i,smOpts,m.semester||'').replace('<select ','<select aria-label="Semester" ')+'<button type="button" class="btn sm" data-act="mapdel" data-i="'+i+'" aria-label="Remove this row">×</button></div>'}).join('')+
        '<div class="mapbtns"><button type="button" class="btn sm" data-act="mapadd">+ Add row</button><button type="button" class="btn sm" data-act="mapall">Same semester in all '+esc(sp.code)+' departments</button></div></div>';break}
    case 'subimp':{var ip=progById(v.programmeId)||S.programmes[0]||{id:'',code:''};title='Import subjects';
      extra='<p class="ctx">One subject per line: <b>code, name, semester, type, units</b>. A subject taught in several semesters can list them like <b>1/2</b>. Type and units are optional (Theory and 5). A code that already exists is not duplicated: it is just mapped to the new department and semester.</p>';
      body='<div class="frow">'+fld('Programme',sel('programmeId',S.programmes.map(function(p){return [p.id,p.code]}),ip.id).replace('<select ','<select data-mre="1" '))+fld('Map to',sel('deptId',[['all','All departments of '+ip.code],['common','Common to all departments']].concat(progDepts(ip.id).map(function(d){return [d.id,d.code+' – '+d.name]})),v.deptId||'all'))+'</div>'+fld('Default semester',tin('semester',v.semester||'','type="number" min="1" max="12" placeholder="Used when a line has none"'))+
        fld('Subjects','<textarea id="f-text" name="text" rows="9" placeholder="CS301, Data Structures, 3, Theory, 5&#10;MA101, Engineering Mathematics, 1/2, Theory, 6">'+esc(v.text||'')+'</textarea>');break}
    case 'syunlock':{var uc=classById(v.classId);title='Unlock fortnight';extra='<p class="ctx">'+esc(uc?classLabel(uc.id):'')+' · '+esc(fnLabel(curTerm(),v.fn))+'</p><p class="note" style="margin:0">The head can update the figures until the date you choose. After that the fortnight locks again by itself.</p>';body=fld('Unlocked until',tin('until',v.until,'type="date" required'))+fld('Reason (optional)',tin('note',v.note,'autocomplete="off" placeholder="Late entry, corrected figures"'));break}
    case 'load':title=(v.id?'Edit':'Add')+' load type';
      body=fld('Name',tin('name',v.name,'required maxlength="60" placeholder="Theory lectures"'))+fld('Kind',sel('kind',LOAD_KINDS.map(function(k){return [k,k]}),v.kind||'Academic'));break;
    case 'offday':title=(v.id?'Edit':'Mark')+' off day';
      extra='<p class="ctx">'+(me().role==='admin'?'Choose “All departments” for a central holiday, or one year and section.':'The off day applies to the years and sections you choose.')+' Use the last day to cover more than one day. Saturdays and Sundays are already off; choose Working day to override that.</p>';
      body=fld('Title',tin('title',v.title,'required maxlength="120" placeholder="Gandhi Jayanti"'))+'<div class="frow">'+fld('First day',tin('dateFrom',v.dateFrom||today,'type="date" required'))+fld('Last day',tin('dateTo',v.dateTo||v.dateFrom||today,'type="date" required'))+'</div>'+fld('This is',sel('kind',[['off','Off day (no classes)'],['working','Working day (turn an off day into a working day)']],v.kind||'off'))+'<div class="frow">'+fld('From period',sel('slotFrom',[['','Whole day']].concat(slotList().filter(function(x){return !x.isBreak}).map(function(x){return [x.id,x.label+' · '+x.start]})),v.slotFrom||''))+fld('To period',sel('slotTo',[['','Whole day']].concat(slotList().filter(function(x){return !x.isBreak}).map(function(x){return [x.id,x.label+' · '+x.end]})),v.slotTo||''))+'</div><p class="note" style="margin:-4px 0 8px">Leave both on Whole day for a full day off. Choose periods to free only part of the day. Periods apply to off days, not working days.</p>'+fld('Applies to',scopeHTML(v.scope!==undefined?v.scope:(v.classId||(me().role==='admin'?'':'D:'+ui.trDept))));break;
    case 'user':title=(v.id?'Edit':'Add')+' user';
      body=fld('Full name',tin('name',v.name,'required'))+fld('Email (used to sign in)',tin('email',v.email,'type="email" required autocomplete="off"'))+fld(v.id?'New password (leave empty to keep the current one)':'Password',tin('password','','type="password" minlength="8" autocomplete="new-password"'+(v.id?'':' required')))+'<div class="frow">'+fld('Role',sel('role',Object.keys(ROLE).map(function(k){return [k,ROLE[k]]}),v.role||'stakeholder'))+fld('Main department (department heads)',sel('deptId',deptOpts('None'),v.deptId||''))+'</div>'+'<fieldset class="move"><legend>Also manages (department heads only)</legend><div class="chips">'+S.depts.map(function(dx){return '<label class="chk"><input type="checkbox" name="moreDeptIds" value="'+dx.id+'"'+((v.moreDeptIds||[]).indexOf(dx.id)>-1?' checked':'')+'> '+esc(dx.code)+'</label>'}).join('')+'</div><p class="note" style="margin:6px 0 0">A head can build timetables, set lunch breaks, mark classes away and lend venues for every department ticked here, as well as the main one.</p></fieldset>';break;
    case 'tt':{var r=resById(v.resId),s=slotById(v.slotId);title=(v.id?'Edit':'Add')+' class';
      extra='<p class="ctx"><b>'+esc(r?r.name:'')+'</b> · '+DAYF[v.day]+' · '+(s?esc(s.label)+' '+s.start+'–'+s.end:'')+'</p>';
      body=fld('Subject or session',tin('title',v.title,'required autocomplete="off"'))+'<div class="frow">'+fld('Faculty (optional)',tin('faculty',v.faculty,'autocomplete="off"'))+fld('Year and section (or lab group)',(function(){var dc=r?classesOf(r.deptId):[];return dc.length?sel('classId',cgOptions(dc),v.classId?(v.groupId&&v.classId.indexOf(':')<0?cgVal(v):v.classId):(!v.id&&dc.some(function(c){return c.id===ui.lastClass})?ui.lastClass:'')):'<span class="err">No years or sections exist for this department. Add them in Masters → Years & sections.</span>'})())+'</div>'+(v.id?moveSection(v)+(v.classId&&me().role!=='stakeholder'?'<p class="note" style="margin:0">Class away on a particular day? <button type="button" class="btn sm" data-act="gochange" data-cls="'+esc(v.classId)+'">Release this class for a date</button></p>':''):'');break}
    case 'lunch':{var ld=deptById(v.id);title='Lunch break · '+(ld?esc(ld.code):'');
      extra='<p class="ctx">Tick the period or periods when '+(ld?esc(ld.name):'this department')+' has lunch. Its classes cannot be scheduled then, and its venues show as free for other uses. Other departments are not affected.</p>';
      var lv=[].concat(v.lunch||[]).map(String);
      body='<fieldset class="days"><legend>Lunch periods</legend>'+slotOpts().map(function(o){return '<label class="chk"><input type="checkbox" name="lunch" value="'+o[0]+'"'+(lv.indexOf(String(o[0]))>-1?' checked':'')+'> '+esc(o[1])+'</label>'}).join('')+'</fieldset>';break}
    case 'fullday':{title='Allot a full day';
      var fdD=deptById(me().role==='admin'?ui.ttDept:hodDept(ui.ttDept)),fdRs=S.resources.filter(function(x){return fdD&&x.deptId===fdD.id}),fdCl=fdD?classesOf(fdD.id):[];
      var fdDays=[].concat(v.days||[]).map(String);
      extra='<p class="ctx">One subject and one section for several periods in a row, on one or more days. Periods that are already taken, and breaks, are skipped.</p>';
      body=fld('Venue',sel('resId',fdRs.map(function(x){return [x.id,x.name+' ('+x.capacity+' seats)']}),v.resId))+
        '<fieldset class="days"><legend>Days</legend>'+DAYF.map(function(n,i){return '<label class="chk"><input type="checkbox" name="days" value="'+i+'"'+(fdDays.indexOf(String(i))>-1?' checked':'')+'> '+n+'</label>'}).join('')+'</fieldset>'+
        '<div class="frow">'+fld('From period',sel('from',slotOpts(),v.from))+fld('To period',sel('to',slotOpts(),v.to))+'</div>'+
        fld('Year and section (or lab group)',sel('classId',cgOptions(fdCl),v.classId||''))+
        fld('Subject or session',tin('title',v.title,'required autocomplete="off"'))+fld('Faculty (optional)',tin('faculty',v.faculty,'autocomplete="off"'));break}
    case 'lend':{var du=deptById(me().deptId),ownAll=S.resources.filter(function(r){return myDepts().indexOf(r.deptId)>-1}),lwin=slotRange(v.from,v.to),
        ownR=(v.date&&v.date>=today&&lwin.length)?ownAll.filter(function(r){return lwin.every(function(sx){return !busyAt(r.id,v.date,sx.id)})}):[],
        r3;
      if(!ownR.some(function(r){return r.id===v.resId}))v.resId=ownR.length?ownR[0].id:'';
      r3=resById(v.resId);title='Lend a venue';
      extra='<p class="ctx">Booked for someone else from '+(du?esc(du.name):'your department')+'’s venues. It is confirmed immediately.'+(r3?' '+esc(r3.type)+' · '+r3.capacity+' seats · '+esc(locStr(r3)):'')+'</p>';
      var lsel=function(n,val){return sel(n,slotOpts(),val).replace('<select ','<select data-lendref="1" ')};
      body='<div class="frow">'+fld('Date',tin('date',v.date,'type="date" required data-lendref="1"'))+fld('Expected attendees',tin('attendees',v.attendees||'','type="number" min="1"'))+'</div><div class="frow">'+fld('From',lsel('from',v.from))+fld('To',lsel('to',v.to))+'</div>'+
        fld('Venue (only venues free at that time)',ownR.length?sel('resId',ownR.map(function(r){return [r.id,r.name+' ('+r.capacity+' seats)']}),v.resId):'<p class="err" style="margin:0">None of '+(myDepts().length?esc(deptLabel(myDepts())):'your')+' venues is free for that whole time. Change the date or time.</p>')+
        fld('Lend to',lendToHTML(v.toWho))+fld('Name, only if “Someone else”',tin('forName',v.forName,'autocomplete="off"'))+fld('Purpose',tin('title',v.title,'required autocomplete="off" placeholder="Guest lecture, exam, workshop"'))+fld('Notes',tin('notes',v.notes,'placeholder="Equipment, seating, contact person"'));break}
    case 'vreq':{var vq=vreqModal(v);title=vq.title;extra=vq.extra;body=vq.body;break}
    case 'vdec':{var vd=vdecModal(v);title=vd.title;extra=vd.extra;body=vd.body;break}
    case 'wkunlock':{title='Unlock week';extra='<p class="ctx">'+esc(trGroupLabel?(trIsGroup(ui.trClass)?trGroupLabel(ui.trClass):classLabel(v.ids[0])):classLabel(v.ids[0]))+' · week of '+fmtShort(v.w)+' – '+fmtShort(addD(v.w,4))+'</p><p class="note" style="margin:0">The head can update the plan and progress until the date you choose. After that the week locks again by itself.</p>';body=fld('Unlocked until',tin('until',v.until,'type="date" required'))+fld('Reason (optional)',tin('note',v.note,'autocomplete="off" placeholder="Late entry, corrected figures"'));break}
    case 'vrel':{var vl=vrelModal(v);title=vl.title;extra=vl.extra;body=vl.body;break}
    case 'book':{var r2=resById(v.resId);title='Book '+(r2?r2.name:'venue');
      extra='<p class="ctx">'+(r2?esc(r2.type)+' · '+r2.capacity+' seats · '+esc(locStr(r2)):'')+'</p>';
      body=fld('Event title',tin('title',v.title,'required autocomplete="off"'))+'<div class="frow">'+fld('Date',tin('date',v.date,'type="date" required'))+fld('Expected attendees',tin('attendees',v.attendees||'','type="number" min="1"'))+'</div><div class="frow">'+fld('From',sel('from',slotOpts(),v.from))+fld('To',sel('to',slotOpts(),v.to))+'</div>'+fld('Organiser',tin('by',v.by,'required'+(me().role==='stakeholder'?' readonly':'')))+fld('Notes',tin('notes',v.notes,'placeholder="Equipment, speakers, seating"'));
      if(!canApprove())extra+='<p class="note" style="margin:0">Your request is sent to the head of institute. The slots are held until it is approved or declined.</p>';break}
  }
  var del=m.type==='tt'&&v.id?'<button type="button" class="btn danger" data-act="ttdel" data-id="'+v.id+'" style="margin-right:auto">Delete class</button>':'';
  return '<div class="overlay" data-act="closeModal"><form class="modal" data-form="'+m.type+'" role="dialog" aria-modal="true" aria-label="'+esc(title)+'" novalidate><h2>'+esc(title)+'</h2>'+(m.err?'<p class="err" role="alert">'+esc(m.err)+'</p>':'')+extra+body+'<div class="mfoot">'+del+'<button type="button" class="btn" data-act="closeModal">Cancel</button><button type="submit" class="btn primary">'+(m.type==='book'?(canApprove()?'Confirm booking':'Send request'):m.type==='lend'?'Lend venue':m.type==='vreq'?'Send request':m.type==='vdec'?(v.decision==='approved'?'Approve':'Reject'):m.type==='vrel'?'Release venue':m.type==='wkunlock'?'Unlock week':'Save')+'</button></div></form></div>';
}

/* ---------- render ---------- */
var brandSvg='<svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true"><g fill="none" stroke="var(--accent)" stroke-width="1.5"><rect x="1" y="1" width="28" height="28" rx="3"/><path d="M1 10h28M1 20h28M10 1v28M20 1v28"/></g><rect x="11" y="11" width="8" height="8" fill="var(--accent)"/><rect x="2" y="2" width="7" height="7" fill="var(--accent)" opacity=".35"/><rect x="21" y="21" width="7" height="7" fill="var(--accent)" opacity=".35"/></svg>';
function vLogin(){
  return '<div class="login"><form class="panel" data-login="1" novalidate><h2>Sign in</h2><p class="note" style="margin:0">Use the email address and password your administrator gave you.</p>'+
    (ui.loginErr?'<p class="err" role="alert">'+esc(ui.loginErr)+'</p>':'')+
    fld('Email','<input id="login-email" name="email" type="email" autocomplete="username" required>')+
    fld('Password','<input id="login-password" name="password" type="password" autocomplete="current-password" required>')+
    '<button type="submit" class="btn primary"'+(ui.loginBusy?' disabled':'')+'>'+(ui.loginBusy?'Signing in…':'Sign in')+'</button></form></div>';
}
function render(){
  var head=document.getElementById('topbar'),brand='<div class="brand">'+brandSvg+'<div><h1>Campus Resource Planner</h1><small>Lecture theatres, labs, seminar halls and auditoriums</small></div></div>';
  var y=window.scrollY;
  if(ui.booting){head.classList.add('gated');document.getElementById('side').innerHTML='';document.getElementById('shell').className='shell nosb';head.innerHTML='<div class="bar">'+brand+'</div>';document.getElementById('main').innerHTML='<div class="empty">Loading…</div>';document.getElementById('modalRoot').innerHTML='';document.getElementById('foot').innerHTML='';return}
  if(!ui.userId){head.classList.add('gated');document.getElementById('side').innerHTML='';document.getElementById('shell').className='shell nosb';head.innerHTML='<div class="bar">'+brand+'</div>';document.getElementById('main').innerHTML=vLogin();document.getElementById('modalRoot').innerHTML='';document.getElementById('foot').innerHTML='';return}
  ensure();
  var u=me(),tabs=tabsFor(u.role);
  if(!tabs.some(function(t){return t[0]===ui.tab}))ui.tab=tabs[0][0];
  head.classList.remove('gated');
  head.innerHTML='<div class="bar"><button class="burger" data-act="navtoggle" aria-label="Menu"><span></span><span></span><span></span></button>'+brand+
    '<div class="who"><span id="sync" class="syncwrap"></span><span class="me" title="'+esc(u.email)+'"><b>'+esc(u.name)+'</b> · '+ROLE[u.role]+'</span><button class="btn sm" data-act="logout">Sign out</button><button class="btn sm" data-act="logoutall" title="Sign out on every device where you are signed in">Sign out everywhere</button></div></div>'+
    '';
  var side=document.getElementById('side');side.innerHTML=navHTML(u.role);document.getElementById('shell').className='shell'+(ui.navDrawer?' drawer':'');
  var viewFn={dash:function(){return '<div class="head"><div><h2>Available venues</h2><p>See which venues are free on a day and time.</p></div></div>'+vDashAvail()},overview:vOverview,avail:vAvail,events:vEvents,venues:vVenues,inbox:vInbox,audit:vAudit,track:vTrack,syl:vSyl,timetable:vTimetable,classes:vClasses,changes:vChanges,masters:vMasters}[ui.tab];
  var viewHtml;
  try{viewHtml=viewFn()}catch(err){viewHtml='<div class="panel" role="alert"><h3>This screen could not be shown</h3><p class="note">'+esc(String(err&&err.message||err))+'</p><p class="note">Press Ctrl+F5 to reload. If it keeps happening, send this message to the administrator.</p></div>';if(window.console)console.error(err)}
  document.getElementById('main').innerHTML=viewHtml;
  document.getElementById('modalRoot').innerHTML=modalHTML();
  document.getElementById('foot').innerHTML='<span>Signed in as '+esc(u.email||u.name)+' · version '+APP_BUILD+'</span>';
  updateSync();
  window.scrollTo(0,y);
  if(ui.modal&&!ui.modal.focused){var f=document.querySelector('.modal input,.modal select');if(f)f.focus();ui.modal.focused=true}
}

/* ---------- actions ---------- */
var tmr;
function toast(msg,bad){var t=document.getElementById('toast');t.textContent=msg;t.className='toast show'+(bad?' bad':'');clearTimeout(tmr);tmr=setTimeout(function(){t.className='toast'},3800)}
function syncModal(){
  var m=ui.modal,fm=document.querySelector('form.modal');if(!m||!fm)return null;
  var fd={};new FormData(fm).forEach(function(val,key){fd[key]=val});
  var v=Object.assign({},m.vals);Object.keys(fd).forEach(function(k){if(!/^(md|ms)\d+$/.test(k))v[k]=fd[k]});
  if(m.type==='subj'){var maps=[];for(var i=0;('md'+i) in fd;i++)maps.push({deptId:fd['md'+i],semester:fd['ms'+i]});v.maps=maps}
  m.vals=v;m.err='';m.focused=true;return v;
}
function open(type,vals){ui.modal={type:type,vals:vals||{},err:''};ui.confirm=null;render()}
function fail(msg,fd){ui.modal.vals=Object.assign({},ui.modal.vals,fd);ui.modal.err=msg;ui.modal.focused=true;render();var e=document.querySelector('.modal .err');if(e)e.scrollIntoView({block:'nearest'})}
function done(msg){ui.modal=null;save();render();toast(msg)}

function openBook(resId,from,to){
  var u=me();open('book',{resId:resId,date:ui.avDate,from:from,to:to,title:'',by:u.name,attendees:'',notes:''});
}

function submitForm(type,d){
  var base=ui.modal.vals,v=Object.assign({},base,d),i,o;
  if(type==='dept'){
    v.name=(v.name||'').trim();v.code=(v.code||'').trim().toUpperCase();
    if(!v.name||!v.code)return fail('Enter a name and a short code.',d);
    if(S.depts.some(function(x){return x.id!==v.id&&x.code===v.code}))return fail('Another department already uses the code '+v.code+'.',d);
    var pg=progById(v.programmeId||'');
    if(pg&&v.id&&S.classes.some(function(c){return c.deptId===v.id&&c.year>progYears(pg)}))return fail(pg.code+' runs '+progYears(pg)+' years. Remove the later years from this department first.',d);
    if(v.id){o=deptById(v.id);o.name=v.name;o.code=v.code;o.programmeId=pg?pg.id:null}else S.depts.push({id:uid('d_'),name:v.name,code:v.code,h:(S.depts.length*67+205)%360,programmeId:pg?pg.id:null});
    return done('Department saved.');
  }
  if(type==='class'){
    if(!deptById(v.deptId))return fail('Choose a department.',d);
    var yr=parseInt(v.year,10),secs=String(v.section||'').split(',').map(function(x){return x.trim().toUpperCase()}).filter(Boolean),stn=parseInt(v.strength,10)||0;
    if(!secs.length)return fail('Enter a section such as A.',d);
    var cpg=progOf(v.deptId);if(cpg&&yr>progYears(cpg))return fail(cpg.code+' runs '+cpg.semesters+' semesters ('+progYears(cpg)+' years), so year '+yr+' is not allowed.',d);
    if(v.id&&secs.length>1)return fail('Edit one section at a time.',d);
    for(i=0;i<secs.length;i++){if(S.classes.some(function(x){return x.id!==v.id&&x.deptId===v.deptId&&x.year===yr&&x.section===secs[i]}))return fail(deptById(v.deptId).code+'-'+yr+'-'+secs[i]+' already exists.',d)}
    if(v.id){o=classById(v.id);if(o.deptId!==v.deptId&&S.tt.some(function(t){return t.classId===o.id}))return fail('This section has timetable classes. Clear them before moving it to another department.',d);o.deptId=v.deptId;o.year=yr;o.section=secs[0];o.strength=stn}
    else secs.forEach(function(sec){S.classes.push({id:uid('c'),deptId:v.deptId,year:yr,section:sec,strength:stn})});
    return done(secs.length>1?secs.length+' sections added.':'Year and section saved.');
  }
  if(type==='building'){
    v.name=(v.name||'').trim();
    if(!v.name)return fail('Enter a building name.',d);
    if(S.buildings.some(function(x){return x.id!==v.id&&x.name.toLowerCase()===v.name.toLowerCase()}))return fail(v.name+' already exists.',d);
    if(v.id)bldById(v.id).name=v.name;else S.buildings.push({id:uid('b'),name:v.name});
    return done('Building saved.');
  }
  if(type==='floor'){
    v.name=(v.name||'').trim();var lv=parseInt(v.level,10);
    if(!v.name)return fail('Enter a floor name.',d);
    if(isNaN(lv))return fail('Enter the floor level as a number.',d);
    if(S.floors.some(function(x){return x.id!==v.id&&(x.name.toLowerCase()===v.name.toLowerCase()||x.level===lv)}))return fail('A floor with this name or level already exists.',d);
    if(v.id){o=floorById(v.id);o.name=v.name;o.level=lv}else S.floors.push({id:uid('f'),name:v.name,level:lv});
    return done('Floor saved.');
  }
  if(type==='split'){
    var cn=parseInt(v.count,10)||2,tg=v.classId?[classById(v.classId)]:S.classes.filter(function(c){return !v.deptId||c.deptId===v.deptId}),made=0;
    tg.forEach(function(c){if(c)made+=splitSection(c.id,cn)});
    if(!made)return fail('Nothing to add. Those sections already have '+cn+' or more groups.',d);
    return done(made+' group'+(made===1?'':'s')+' created.');
  }
  if(type==='prog'){
    v.code=(v.code||'').trim();v.name=(v.name||'').trim();var sm=parseInt(v.semesters,10);
    if(!v.code||!v.name)return fail('Enter a short name and a full name.',d);
    if(!(sm>=1&&sm<=12))return fail('Semesters must be from 1 to 12.',d);
    if(S.programmes.some(function(x){return x.id!==v.id&&x.code.toLowerCase()===v.code.toLowerCase()}))return fail('A programme called '+v.code+' already exists.',d);
    if(v.id&&S.subjects.some(function(x){return x.programmeId===v.id&&x.semester>sm}))return fail('Some subjects are in a semester beyond '+sm+'. Move or delete them first.',d);
    if(v.id&&S.depts.some(function(x){return x.programmeId===v.id&&S.classes.some(function(c){return c.deptId===x.id&&c.year>Math.ceil(sm/2)})}))return fail('A department of this programme has a year beyond '+Math.ceil(sm/2)+'. Remove it first.',d);
    if(v.id){o=progById(v.id);o.code=v.code;o.name=v.name;o.semesters=sm}else S.programmes.push({id:uid('p_'),code:v.code,name:v.name,semesters:sm});
    return done('Programme saved.');
  }
  if(type==='term'){
    v.session=(v.session||'').trim();
    if(!/^\d{4}-\d{2}$/.test(v.session))return fail('Write the session as 2026-27.',d);
    if(!v.startDate||!v.endDate||v.endDate<v.startDate)return fail('The term must end after it starts.',d);
    if(S.terms.some(function(x){return x.id!==v.id&&x.session===v.session&&x.kind===v.kind}))return fail('That session already has an '+v.kind+' term.',d);
    var cl=S.terms.filter(function(x){return x.id!==v.id&&x.startDate<=v.endDate&&x.endDate>=v.startDate})[0];
    if(cl)return fail('That overlaps the '+cl.kind+' term of '+cl.session+'.',d);
    if(v.id){o=S.terms.filter(function(x){return x.id===v.id})[0];o.session=v.session;o.kind=v.kind;o.startDate=v.startDate;o.endDate=v.endDate}else S.terms.push({id:uid('t_'),session:v.session,kind:v.kind,startDate:v.startDate,endDate:v.endDate});
    return done('Term saved.');
  }
  if(type==='subj'){
    v.code=(v.code||'').trim();v.name=(v.name||'').trim();var un=parseInt(v.units,10),spg=progById(v.programmeId),rows=[],seen={};
    if(!v.code||!v.name)return fail('Enter a code and a name.',d);
    if(!spg)return fail('Choose a programme.',d);
    if(!(un>=1&&un<=30))return fail('Units must be from 1 to 30.',d);
    var raw=[];for(var ri=0;('md'+ri) in v;ri++)raw.push({deptId:v['md'+ri],semester:v['ms'+ri]});d.maps=raw;
    for(var mi=0;('md'+mi) in v;mi++){
      var md=v['md'+mi],ms=parseInt(v['ms'+mi],10);
      if(!md&&!v['ms'+mi])continue;
      if(!md||!ms)return fail('Row '+(mi+1)+': choose both a department and a semester, or remove the row.',d);
      if(ms<1||ms>spg.semesters)return fail(spg.code+' has semesters 1 to '+spg.semesters+'.',d);
      if(md!=='common'&&!progDepts(spg.id).some(function(x){return x.id===md}))return fail('Row '+(mi+1)+': that department is not in '+spg.code+'.',d);
      var kk=md+'|'+ms;if(!seen[kk]){seen[kk]=1;rows.push({deptId:md==='common'?null:md,semester:ms})}
    }
    if(!rows.length)return fail('Add at least one department and semester where this subject is taught.',d);
    if(S.subjects.some(function(x){return x.id!==v.id&&x.programmeId===spg.id&&x.code.toLowerCase()===v.code.toLowerCase()}))return fail('That code already exists for '+spg.code+'. Edit that subject and add a row instead.',d);
    var sb;if(v.id){sb=S.subjects.filter(function(x){return x.id===v.id})[0];sb.code=v.code;sb.name=v.name;sb.programmeId=spg.id;sb.type=v.type;sb.units=un}else{sb={id:uid('sb'),code:v.code,name:v.name,programmeId:spg.id,type:v.type,units:un};S.subjects.push(sb)}
    var old=subjMaps(sb.id),keep={};
    rows.forEach(function(r){var m=old.filter(function(o){return (o.deptId||null)===r.deptId&&o.semester===r.semester})[0];if(m)keep[m.id]=1;else S.smaps.push({id:uid('sm'),subjectId:sb.id,deptId:r.deptId,semester:r.semester})});
    S.smaps=S.smaps.filter(function(m){return m.subjectId!==sb.id||keep[m.id]||old.every(function(o){return o.id!==m.id})});
    return done('Subject saved with '+rows.length+' mapping'+(rows.length===1?'':'s')+'.');
  }
  if(type==='subimp'){
    var im=importSubjects(v);if(im.err)return fail(im.err,d);
    if(!im.newSubs.length&&!im.newMaps.length)return fail('Nothing to add. Everything in the list is already mapped.',d);
    im.newSubs.forEach(function(x){S.subjects.push(x)});im.newMaps.forEach(function(x){S.smaps.push(x)});
    return done(im.newSubs.length+' new subject'+(im.newSubs.length===1?'':'s')+', '+im.newMaps.length+' mapping'+(im.newMaps.length===1?'':'s')+' added'+(im.had?'; '+im.had+' were already mapped':'')+'.');
  }
  if(type==='syunlock'){
    if(!v.until||v.until<today)return fail('Choose today or a later date.',d);
    var ex2=S.sunlocks.filter(function(x){return x.classId===v.classId&&x.fortnight===v.fn})[0];
    if(ex2){ex2.until=v.until;ex2.note=(v.note||'').trim()}else S.sunlocks.push({id:uid('k'),classId:v.classId,fortnight:v.fn,until:v.until,note:(v.note||'').trim(),by:me().name});
    return done('Fortnight unlocked until '+fmtLong(v.until)+'.');
  }
  if(type==='load'){
    v.name=(v.name||'').trim();
    if(!v.name)return fail('Enter a name such as Theory lectures.',d);
    if(LOAD_KINDS.indexOf(v.kind)<0)return fail('Choose Academic or Training.',d);
    if(S.loads.some(function(l){return l.id!==v.id&&l.name.toLowerCase()===v.name.toLowerCase()}))return fail('A load type with that name already exists.',d);
    if(v.id){o=S.loads.filter(function(l){return l.id===v.id})[0];o.name=v.name;o.kind=v.kind}else S.loads.push({id:uid('l'),name:v.name,kind:v.kind});
    return done('Load type saved.');
  }
  if(type==='offday'){
    v.title=(v.title||'').trim();
    if(!v.title)return fail('Enter a title such as Gandhi Jayanti or Working Saturday.',d);
    if(!v.dateFrom||!v.dateTo)return fail('Choose the first and last day.',d);
    if(v.dateTo<v.dateFrom)return fail('The last day cannot be before the first day.',d);
    if((Date.parse(v.dateTo)-Date.parse(v.dateFrom))/864e5>366)return fail('An off-day range can be at most one year.',d);
    var sc=v.scope||'',ids=scopeIds(sc);
    v.kind=v.kind==='working'?'working':'off';
    v.slotFrom=v.slotFrom||null;v.slotTo=v.slotTo||null;
    if(v.kind==='working'){v.slotFrom=null;v.slotTo=null}
    if(!!v.slotFrom!==!!v.slotTo)return fail('Choose both periods, or leave both on Whole day.',d);
    if(v.slotFrom){var slx=slotList().map(function(x){return x.id});if(slx.indexOf(v.slotFrom)>slx.indexOf(v.slotTo)){var swp=v.slotFrom;v.slotFrom=v.slotTo;v.slotTo=swp}}
    if(sc===''&&me().role!=='admin')return fail('Choose the years and sections this off day applies to.',d);
    if(!ids.length)return fail('That department has no years or sections yet.',d);
    if(v.id){o=S.holidays.filter(function(h){return h.id===v.id})[0];o.title=v.title;o.dateFrom=v.dateFrom;o.dateTo=v.dateTo;o.kind=v.kind;o.slotFrom=v.slotFrom;o.slotTo=v.slotTo;o.classId=ids[0];if(ids.length>1)ids.slice(1).forEach(function(cid){S.holidays.push({id:uid('h'),dateFrom:v.dateFrom,dateTo:v.dateTo,title:v.title,classId:cid,kind:v.kind,slotFrom:v.slotFrom,slotTo:v.slotTo,by:me().name})})}
    else ids.forEach(function(cid){S.holidays.push({id:uid('h'),dateFrom:v.dateFrom,dateTo:v.dateTo,title:v.title,classId:cid,kind:v.kind,slotFrom:v.slotFrom,slotTo:v.slotTo,by:me().name})});
    return done(v.kind==='working'?'Working day saved.':'Off day saved.');
  }
  if(type==='slot'){
    v.label=(v.label||'').trim();
    if(!v.label)return fail('Enter a label such as P1.',d);
    if(!v.start||!v.end||toMin(v.end)<=toMin(v.start))return fail('The end time must be after the start time.',d);
    var clash=S.slots.filter(function(s){return s.id!==v.id&&toMin(s.start)<toMin(v.end)&&toMin(v.start)<toMin(s.end)})[0];
    if(clash)return fail('This overlaps '+clash.label+' ('+clash.start+'–'+clash.end+').',d);
    var brk=!!d.isBreak;
    if(brk&&v.id&&(S.tt.some(function(t){return t.slotId===v.id})||S.events.some(function(e){return e.slotIds.indexOf(v.id)>-1})))return fail('This period already has classes or events. Remove them before marking it as a break.',d);
    if(v.id){o=slotById(v.id);o.label=v.label;o.start=v.start;o.end=v.end;o.isBreak=brk}else S.slots.push({id:uid('s'),label:v.label,start:v.start,end:v.end,isBreak:brk});
    return done('Time slot saved.');
  }
  if(type==='resource'){
    v.name=(v.name||'').trim();var cap=parseInt(v.capacity,10);
    if(!v.name)return fail('Enter a venue name.',d);
    if(!(cap>0))return fail('Enter the number of seats.',d);
    if(!bldById(v.buildingId)||!floorById(v.floorId))return fail('Choose a building and a floor. Add them in Masters if the lists are empty.',d);
    if(S.resources.some(function(x){return x.id!==v.id&&x.name.toLowerCase()===v.name.toLowerCase()}))return fail('A venue named '+v.name+' already exists.',d);
    var dep=v.deptId||null;
    if(v.id){o=resById(v.id);
      if(o.deptId!==dep){var n=S.tt.filter(function(t){return t.resId===o.id}).length;if(n)return fail(o.name+' has '+n+' timetable classes for its current department. Clear them before moving it.',d)}
      o.name=v.name;o.type=v.type;o.buildingId=v.buildingId;o.floorId=v.floorId;o.capacity=cap;o.equipment=(v.equipment||'').trim();o.deptId=dep;
    } else S.resources.push({id:uid('r'),name:v.name,type:v.type,buildingId:v.buildingId,floorId:v.floorId,capacity:cap,equipment:(v.equipment||'').trim(),deptId:dep});
    return done('Venue saved.');
  }
  if(type==='user'){
    d.moreDeptIds=[].concat(d.moreDeptIds||[]).filter(Boolean);v.moreDeptIds=d.moreDeptIds;
    v.name=(v.name||'').trim();v.email=(v.email||'').trim().toLowerCase();var pw=d.password||'';
    delete d.password;delete v.password;
    if(!v.name)return fail('Enter the user’s name.',d);
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email))return fail('Enter a valid email address. It is the user’s sign-in name.',d);
    if(S.users.some(function(x){return x.id!==v.id&&x.email.toLowerCase()===v.email}))return fail('Another user already has that email address.',d);
    if(!v.id&&pw.length<8)return fail('Set a password of at least 8 characters.',d);
    if(pw&&(pw.length<8||pw.length>72))return fail('A password must be 8 to 72 characters.',d);
    if(v.role==='hod'&&!v.deptId)return fail('A department head needs a department.',d);
    if(v.id&&base.role==='admin'&&v.role!=='admin'&&S.users.filter(function(x){return x.role==='admin'}).length<2)return fail('Keep at least one administrator.',d);
    var dp=v.role==='hod'?(v.deptId||null):null,more=v.role==='hod'?v.moreDeptIds.filter(function(x){return x!==dp&&deptById(x)}):[];
    if(v.id){o=S.users.filter(function(x){return x.id===v.id})[0];o.name=v.name;o.email=v.email;o.role=v.role;o.deptId=dp;o.moreDeptIds=more;if(pw)o.password=pw}else{var nu={id:uid('u'),name:v.name,email:v.email,role:v.role,deptId:dp,moreDeptIds:more,password:pw};S.users.push(nu)}
    return done('User saved.');
  }
  if(type==='lunch'){
    var lids=[].concat(d.lunch||[]),ldp=deptById(v.id);
    if(!ldp)return fail('Department not found.',d);
    var clash2=S.tt.filter(function(t){var c=classById(t.classId);return c&&c.deptId===ldp.id&&lids.indexOf(t.slotId)>-1}).length;
    if(clash2)return fail(ldp.code+' already has '+clash2+' class'+(clash2===1?'':'es')+' in those periods. Remove or move them first.',d);
    ldp.lunchSlots=lids;
    return done(lids.length?'Lunch break saved for '+ldp.code+'.':'Lunch break cleared for '+ldp.code+'.');
  }
  if(type==='fullday'){
    v.title=(v.title||'').trim();v.faculty=(v.faculty||'').trim();var cg0=splitCG(v.classId);v.classId=cg0[0];v.groupId=cg0[1];
    var days=[].concat(v.days||[]).map(Number).filter(function(x){return x>=0&&x<=5});
    if(!v.resId||!resById(v.resId))return fail('Choose a venue.',d);
    if(!days.length)return fail('Tick at least one day.',d);
    if(!v.classId||!classById(v.classId))return fail('Choose the year and section from the list.',d);
    if(!v.title)return fail('Enter the subject or session.',d);
    var cdept=classById(v.classId).deptId;
    var win=slotRange(v.from,v.to).filter(function(x){return !isLunch(cdept,x.id)});
    if(!win.length)return fail('Choose the periods.',d);
    var added=0,skipped=0;
    days.forEach(function(day){win.forEach(function(sl){
      var taken=S.tt.some(function(t){return t.day===day&&t.slotId===sl.id&&(t.resId===v.resId||grpClash(t,v.classId,v.groupId)||(v.faculty&&t.faculty&&t.faculty.toLowerCase()===v.faculty.toLowerCase()))});
      if(taken){skipped++;return}
      S.tt.push({id:uid('t'),resId:v.resId,day:day,slotId:sl.id,title:v.title,faculty:v.faculty,classId:v.classId,groupId:v.groupId||''});added++;
    })});
    if(!added)return fail('Nothing was added. Every selected period is already taken.',d);
    ui.lastClass=v.classId;ui.ttRes=v.resId;
    return done(added+' period'+(added===1?'':'s')+' added'+(skipped?', '+skipped+' skipped because they were already taken':'')+'.');
  }
  if(type==='tt'){
    v.title=(v.title||'').trim();v.faculty=(v.faculty||'').trim();var cg1=splitCG(v.classId);v.classId=cg1[0];v.groupId=cg1[1];
    if(!v.title)return fail('Enter the subject or session.',d);
    if(!v.classId||!classById(v.classId))return fail('Choose the year and section from the list.',d);
    var ed=!!v.id,day=ed?+v.mvDay:+v.day,slotId=ed?v.mvSlot:v.slotId,resId=ed?(d.moveTo||''):v.resId;
    if(ed&&!resId)return fail('Choose a venue from the free list.',d);
    if(isLunch(classById(v.classId).deptId,slotId))return fail('That period is the lunch break of '+deptById(classById(v.classId).deptId).code+'. Choose another period.',d);
    if(S.tt.some(function(t){return t.id!==v.id&&t.resId===resId&&t.day===day&&t.slotId===slotId}))return fail(resById(resId).name+' is not free at that time.',d);
    var others=S.tt.filter(function(t){return t.id!==v.id&&t.day===day&&t.slotId===slotId});
    var fc=v.faculty&&others.filter(function(t){return t.faculty&&t.faculty.toLowerCase()===v.faculty.toLowerCase()})[0];
    if(fc)return fail(v.faculty+' already teaches in '+resById(fc.resId).name+' in this period.',d);
    var cc=others.filter(function(t){return grpClash(t,v.classId,v.groupId)})[0];
    if(cc)return fail(ttLabel(cc)+' already has a class in '+resById(cc.resId).name+' in this period.',d);
    if(v.id){o=S.tt.filter(function(t){return t.id===v.id})[0];var mv=o.resId!==resId||o.day!==day||o.slotId!==slotId;if(o.day!==day||o.slotId!==slotId)S.releases=S.releases.filter(function(r){return r.ttId!==o.id});o.title=v.title;o.faculty=v.faculty;o.classId=v.classId;o.groupId=v.groupId||'';ui.lastClass=v.classId;o.resId=resId;o.day=day;o.slotId=slotId;if(mv){ui.ttRes=resId;ui.ttDay=day;return done('Moved to '+resById(resId).name+', '+DAYF[day]+' '+slotById(slotId).label+'.')}}else S.tt.push({id:uid('t'),resId:resId,day:day,slotId:slotId,title:v.title,faculty:v.faculty,classId:v.classId,groupId:v.groupId||''});ui.lastClass=v.classId;
    return done('Class saved.');
  }
  if(type==='lend'){
    var u0=me(),lr=resById(v.resId);
    v.title=(v.title||'').trim();
    if(!lr||myDepts().indexOf(lr.deptId)<0)return fail('No venue of yours is free at that time. Change the date or time.',d);
    if(!v.title||!v.date)return fail('Enter the purpose and the date.',d);
    if(v.date<today)return fail('Choose today or a later date.',d);
    if(!v.toWho)return fail('Choose who the venue is lent to.',d);
    var who=String(v.toWho),byTxt='',fdept=null;
    if(who.indexOf('d:')===0){var dd=deptById(who.slice(2));if(!dd||myDepts().indexOf(dd.id)>-1)return fail('Choose a different department.',d);byTxt='Department of '+dd.name+' ('+dd.code+')';fdept=dd.id}
    else if(who.indexOf('h:')===0){var hh=S.users.filter(function(x){return x.id===who.slice(2)})[0];if(!hh||!hh.deptId||myDepts().indexOf(hh.deptId)>-1)return fail('Choose another department head.',d);var hd=deptById(hh.deptId);byTxt=hh.name+(hd?' (HoD, '+hd.code+')':'');fdept=hh.deptId}
    else{byTxt=(v.forName||'').trim();if(!byTxt)return fail('Type the name of the person or organisation.',d)}
    var sp=slotRange(v.from,v.to),lat=parseInt(v.attendees,10)||0;
    if(!sp.length)return fail('Choose a time that is not a break.',d);
    if(lat>lr.capacity)return fail(lr.name+' seats '+lr.capacity+'. Reduce attendees or pick a larger venue.',d);
    for(i=0;i<sp.length;i++){var bb=busyAt(lr.id,v.date,sp[i].id);
      if(bb)return fail(lr.name+' is not free in '+sp[i].label+' on '+fmtDate(v.date)+' ('+busyWhy(bb,v.date)+').',d)}
    S.events.push({id:uid('e'),resId:lr.id,date:v.date,slotIds:sp.map(function(s){return s.id}),title:v.title,by:byTxt,attendees:lat,notes:(v.notes||'').trim(),status:'confirmed',forDeptId:fdept,lentDeptId:lr.deptId,lentBy:u0.name});
    return done('Lent '+lr.name+' to '+byTxt+'.');
  }
  if(type==='vreq'){
    var qr=resById(v.resId),qs=slotRange(v.from,v.to),mdq=myDepts();
    v.title=(v.title||'').trim();v.reason=(v.reason||'').trim();
    if(!qr||mdq.indexOf(qr.deptId)>-1)return fail('Choose a venue of another department.',d);
    if(!v.classId||!classById(v.classId)||mdq.indexOf(classById(v.classId).deptId)<0)return fail('Choose the year and section the venue is for.',d);
    if(!v.title)return fail('Enter the purpose.',d);
    if(!v.reason)return fail('Tell the owner why you need this venue.',d);
    if(v.date<today)return fail('Choose today or a later date.',d);
    if(!qs.length)return fail('Choose a time that is not a break.',d);
    var qa=parseInt(v.attendees,10)||0;
    if(qa>qr.capacity)return fail(qr.name+' seats '+qr.capacity+'. Reduce attendees or pick a larger venue.',d);
    for(i=0;i<qs.length;i++){var qb=busyAt(qr.id,v.date,qs[i].id);if(qb)return fail(qr.name+' is not free in '+qs[i].label+' on '+fmtDate(v.date)+' ('+busyWhy(qb,v.date)+').',d)}
    S.vreqs.push({id:uid('q'),resId:qr.id,date:v.date,slotIds:qs.map(function(x){return x.id}),title:v.title,attendees:qa,reason:v.reason,fromDeptId:classById(v.classId).deptId,classId:v.classId,ownerDeptId:qr.deptId||null,releaseNote:'',releasedAt:'',ownerSeen:false,requesterSeen:true,requestedBy:me().name,requestedById:me().id,status:'pending',remarks:'',decidedBy:'',decidedAt:'',createdAt:new Date().toISOString(),eventId:''});
    return done('Request sent. You will see the decision under My requests.');
  }
  if(type==='wkunlock'){
    if(!v.until||v.until<today)return fail('Choose today or a later date.',d);
    var wi=[].concat(v.ids||[]);
    wi.forEach(function(cid3){var ex=S.unlocks.filter(function(x){return x.classId===cid3&&x.weekStart===v.w})[0];
      if(ex){ex.until=v.until;ex.note=(v.note||'').trim()}else S.unlocks.push({id:uid('k'),classId:cid3,weekStart:v.w,until:v.until,note:(v.note||'').trim(),by:me().name})});
    return done('Week unlocked until '+fmtLong(v.until)+'.');
  }
  if(type==='vrel'){
    var rq2=S.vreqs.filter(function(x){return x.id===v.id})[0];v.releaseNote=(v.releaseNote||'').trim();
    if(!rq2||rq2.status!=='approved')return fail('Only an approved request can be released.',d);
    if(!v.releaseNote)return fail('Please say why the venue is being released.',d);
    rq2.status='released';rq2.releaseNote=v.releaseNote;rq2.releasedAt=new Date().toISOString();rq2.ownerSeen=false;
    return done('Venue released. Its owner has been alerted.');
  }
  if(type==='vdec'){
    var dq=S.vreqs.filter(function(x){return x.id===v.id})[0];v.remarks=(v.remarks||'').trim();
    if(!dq||dq.status!=='pending')return fail('This request is no longer pending.',d);
    if(v.decision==='rejected'&&!v.remarks)return fail('Please give a remark when rejecting a request.',d);
    if(v.decision==='approved'){var dr=resById(dq.resId);for(i=0;i<dq.slotIds.length;i++){var db2=busyAt(dq.resId,dq.date,dq.slotIds[i]);if(db2)return fail((dr?dr.name:'The venue')+' is no longer free ('+busyWhy(db2,dq.date)+'). Reject the request instead.',d)}}
    dq.status=v.decision;dq.remarks=v.remarks;dq.decidedBy=me().name;dq.decidedAt=new Date().toISOString();dq.requesterSeen=false;
    return done(v.decision==='approved'?'Approved. The venue is now booked for '+dq.requestedBy+'.':'Request rejected.');
  }
  if(type==='book'){
    v.title=(v.title||'').trim();v.by=me().role==='stakeholder'?me().name:(v.by||'').trim();
    if(!v.title||!v.by||!v.date)return fail('Enter a title, a date and the organiser.',d);
    if(v.date<today)return fail('Choose today or a later date.',d);
    var span=slotRange(v.from,v.to),r=resById(v.resId),att=parseInt(v.attendees,10)||0;
    if(att>r.capacity)return fail(r.name+' seats '+r.capacity+'. Reduce attendees or pick a larger venue.',d);
    for(i=0;i<span.length;i++){var b=busyAt(r.id,v.date,span[i].id);
      if(b)return fail(r.name+' is not free in '+span[i].label+' on '+fmtDate(v.date)+' ('+busyWhy(b,v.date)+').',d)}
    S.events.push({id:uid('e'),resId:r.id,date:v.date,slotIds:span.map(function(s){return s.id}),title:v.title,by:v.by,attendees:att,notes:(v.notes||'').trim(),status:canApprove()?'confirmed':'pending'});
    ui.avDate=v.date;
    return done(canApprove()?'Booked '+r.name+'.':'Request sent for approval.');
  }
}

/* ---------- programmes, terms, subjects and the syllabus tracker ---------- */
function curTerm(){
  var t=S.terms.filter(function(x){return x.startDate<=today&&today<=x.endDate})[0];if(t)return t;
  var past=S.terms.filter(function(x){return x.startDate<=today}).sort(function(a,b){return b.startDate.localeCompare(a.startDate)});
  return past[0]||S.terms.slice().sort(function(a,b){return a.startDate.localeCompare(b.startDate)})[0]||null;
}
function progById(id){return S.programmes.filter(function(p){return p.id===id})[0]||null}
function progOf(deptId){var d=deptById(deptId);return d?progById(d.programmeId):null}
function progYears(p){return p?Math.ceil(p.semesters/2):6}
function semOf(c,term){term=term||curTerm();if(!term)return null;var p=progOf(c.deptId),s=term.kind==='odd'?2*c.year-1:2*c.year;return p&&s<=p.semesters?s:null}
function subjectsFor(c,sem){var d=deptById(c.deptId);if(!d||!sem||!d.programmeId)return [];var ids={};S.smaps.forEach(function(m){if(m.semester===sem&&(!m.deptId||m.deptId===d.id))ids[m.subjectId]=1});return S.subjects.filter(function(x){return ids[x.id]&&x.programmeId===d.programmeId}).sort(function(a,b){return a.code.localeCompare(b.code)})}
function subjMaps(id){return S.smaps.filter(function(m){return m.subjectId===id})}
function progDepts(pid){return S.depts.filter(function(d){return d.programmeId===pid})}
function mapText(id){var by={};subjMaps(id).forEach(function(m){(by[m.semester]||(by[m.semester]=[])).push(m.deptId?(deptById(m.deptId)||{code:'?'}).code:'Common')});var ks=Object.keys(by).map(Number).sort(function(a,b){return a-b});return ks.length?ks.map(function(k){return '<span class="mapchip"><b>Sem '+k+'</b> '+esc(by[k].sort().join(', '))+'</span>'}).join(' '):'<span class="muted">Not mapped yet</span>'}
function dayDiff(a,b){return Math.round((Date.parse(b)-Date.parse(a))/864e5)}
function fortnightsOf(t){var out=[],f=mondayOf(t.startDate);while(f<=t.endDate&&f<=today){out.push(f);f=addD(f,14)}return out}
function fnNo(t,f){return dayDiff(mondayOf(t.startDate),f)/14+1}
function fnLabel(t,f){return 'Fortnight '+fnNo(t,f)+' · '+fmtShort(f)+' – '+fmtShort(addD(f,13))}
function fnDeadline(f){return addD(f,14)}
function syUnlock(cid,f){return S.sunlocks.filter(function(x){return x.classId===cid&&x.fortnight===f&&x.until>=today})[0]||null}
function syLocked(cid,f){return today>fnDeadline(f)&&!syUnlock(cid,f)}
function syRow(cid,sid,f){return S.syllabus.filter(function(r){return r.classId===cid&&r.subjectId===sid&&r.fortnight===f})[0]||null}
function syLast(cid,sid,upto,strict){return S.syllabus.filter(function(r){return r.classId===cid&&r.subjectId===sid&&(strict?r.fortnight<upto:r.fortnight<=upto)}).sort(function(a,b){return b.fortnight.localeCompare(a.fortnight)})[0]||null}
/* share of the term that has passed at the end of fortnight f (or today, while it is running): the pace a section should be at */
function syExpected(t,f){var end=addD(f,13);if(end>today)end=today;var span=dayDiff(t.startDate,t.endDate)+1,el=dayDiff(t.startDate,end)+1;return Math.max(0,Math.min(100,Math.round(el*100/span)))}
var SY_TOL=10;
function sylView(){return me().role==='head'?'report':(ui.sylView||'update')}
function vSyl(){return sylView()==='report'?vSylReport():vSylUpdate()}
function syNoTerm(){return emptyBox(me().role==='admin'?'No academic session is set. Add the current term in Masters → Academic session.':'The administrator has not set the current term yet.')}
function vSylUpdate(){
  var u=me(),isHod=u.role==='hod',t=curTerm();
  var head='<div class="head"><div><h2>Fortnightly syllabus update</h2><p>Every fortnight, record how much of each subject has been covered. Enter the figures so far (not just this fortnight): units completed and the percentage of the whole syllabus. The update is due by the Monday after the fortnight ends, then it locks.</p></div></div>';
  if(!t)return head+syNoTerm();
  var depts=S.depts.filter(function(d){return (!isHod||myDepts().indexOf(d.id)>-1)&&d.programmeId&&tClassesOf(d.id).some(function(c){return semOf(c,t)})});
  if(!depts.length)return head+emptyBox(u.role==='admin'?'No department is ready yet. Give each department a programme in Masters → Departments, and map its years and sections in Tracker mapping.':'Your department has no programme or mapped year and section yet. Ask the administrator to set it up.');
  var fns=fortnightsOf(t);
  if(!fns.length)return head+emptyBox('The '+t.kind+' term of '+esc(t.session)+' starts on '+fmtLong(t.startDate)+'. Updates open with its first fortnight.');
  if(!ui.syDept||!depts.some(function(d){return d.id===ui.syDept}))ui.syDept=depts[0].id;
  var cls=tClassesOf(ui.syDept).filter(function(c){return semOf(c,t)});
  if(!ui.syClass||!cls.some(function(c){return c.id===ui.syClass}))ui.syClass=cls[0].id;
  if(!ui.syFn||fns.indexOf(ui.syFn)<0)ui.syFn=fns[fns.length-1];
  var c=classById(ui.syClass),sem=semOf(c,t),subs=subjectsFor(c,sem),f=ui.syFn,adm=u.role==='admin',locked=syLocked(c.id,f),edit=canEditTrack(c.id)&&(!locked||adm),ulk=syUnlock(c.id,f);
  var ctl='<div class="panel"><div class="filters"><label>Department<select data-set="syDept">'+depts.map(function(d){return '<option value="'+d.id+'"'+(d.id===ui.syDept?' selected':'')+'>'+esc(d.code+' – '+d.name)+'</option>'}).join('')+'</select></label>'+
    '<label>Year and section<select data-set="syClass">'+cls.map(function(x){return '<option value="'+x.id+'"'+(x.id===c.id?' selected':'')+'>'+esc(classLabel(x.id))+' · semester '+semOf(x,t)+'</option>'}).join('')+'</select></label>'+
    '<label>Fortnight<select data-set="syFn">'+fns.slice().reverse().map(function(x){return '<option value="'+x+'"'+(x===f?' selected':'')+'>'+esc(fnLabel(t,x))+'</option>'}).join('')+'</select></label></div></div>';
  var chip='Due by <b>Monday '+fmtShort(fnDeadline(f))+'</b>';
  if(locked)chip+=' <span class="wchip lock">🔒 Locked</span>'+(adm?' <button class="btn sm" data-act="syunlock">Unlock</button>':'');
  else if(ulk)chip+='<br><span class="wchip now">Unlocked until '+fmtShort(ulk.until)+'</span>'+(adm?' <button class="btn sm" data-act="sylock">Lock again</button>':'');
  var info='<p class="note" style="margin:6px 0">'+esc(classFull(c))+' · semester '+sem+' · '+(t.kind==='odd'?'odd':'even')+' term '+esc(t.session)+' · '+chip+'</p>';
  if(!subs.length)return head+ctl+info+emptyBox('No subjects are set for '+esc(progOf(c.deptId).code)+' semester '+sem+'. The administrator adds them in Masters → Subjects.');
  var exp=syExpected(t,f),filled=0;
  var rows=subs.map(function(s){
    var r=syRow(c.id,s.id,f),last=syLast(c.id,s.id,f,true),show=r||null;if(r)filled++;
    var auto=!r||r.pct===Math.round(r.unitsDone*100/s.units);
    var pc=r?r.pct:(last?last.pct:0),bh=r&&r.pct<exp-SY_TOL;
    return '<tr><td class="mono">'+esc(s.code)+'</td><td><b>'+esc(s.name)+'</b>'+(s.deptId?'':' <span class="badge b-wait">Common</span>')+'</td><td>'+s.type+'</td><td class="mono">'+s.units+'</td>'+
      '<td class="note">'+(last?last.unitsDone+' of '+s.units+' · '+last.pct+'%':'–')+'</td>'+
      '<td><input class="sy2" type="number" inputmode="numeric" min="0" max="'+s.units+'" data-syu="'+s.id+'" data-tot="'+s.units+'" value="'+(r?r.unitsDone:'')+'" placeholder="'+(last?last.unitsDone:'0')+'"'+(edit?'':' disabled')+' aria-label="Units completed for '+esc(s.code)+'"></td>'+
      '<td><input class="sy3" type="number" inputmode="numeric" min="0" max="100" data-syp="'+s.id+'" data-auto="'+(auto?1:0)+'" value="'+(r?r.pct:'')+'" placeholder="'+(last?last.pct:'0')+'"'+(edit?'':' disabled')+' aria-label="Percent covered for '+esc(s.code)+'"></td>'+
      '<td class="mono'+(bh?' bad':'')+'">'+exp+'%'+(bh?' <span class="badge b-no">Behind</span>':'')+'</td>'+
      '<td><input class="syr" type="text" maxlength="300" data-syr="'+s.id+'" value="'+esc(r?r.remark:'')+'" placeholder="Remark (optional)"'+(edit?'':' disabled')+'></td></tr>'}).join('');
  var foot=edit?'<div class="syfoot"><button class="btn primary" data-act="sysave">Save this fortnight</button><span class="note">'+filled+' of '+subs.length+' subjects updated. Leave a subject blank to skip it.</span></div>':(isHod||adm?'<p class="note">This fortnight is locked. Ask the administrator to unlock it for a late update.</p>':'');
  return head+ctl+info+'<div class="scroll"><table class="tbl sytbl"><thead><tr><th>Code</th><th>Subject</th><th>Type</th><th>Units</th><th>Last fortnight</th><th>Units done</th><th>% covered</th><th title="Share of the term that has passed">Expected</th><th>Remark</th></tr></thead><tbody>'+rows+'</tbody></table></div>'+foot;
}
function sySave(){
  var t=curTerm(),c=classById(ui.syClass),f=ui.syFn;if(!t||!c)return;
  var subs=subjectsFor(c,semOf(c,t)),out=[],err='';
  subs.forEach(function(s){
    if(err)return;
    var ue=document.querySelector('[data-syu="'+s.id+'"]'),pe=document.querySelector('[data-syp="'+s.id+'"]'),re=document.querySelector('[data-syr="'+s.id+'"]');if(!ue||!pe||!re)return;
    var uv=ue.value.trim(),pv=pe.value.trim(),rv=re.value.trim(),ex=syRow(c.id,s.id,f);
    if(uv===''&&pv===''&&rv==='')return;
    var u=uv===''?null:Number(uv),p=pv===''?null:Number(pv);
    if((u!==null&&(!isFinite(u)||u<0||u>s.units||Math.floor(u)!==u))||(p!==null&&(!isFinite(p)||p<0||p>100||Math.floor(p)!==p))){err=s.code+': units must be a whole number from 0 to '+s.units+' and the percentage from 0 to 100.';return}
    if(u===null&&p===null){u=ex?ex.unitsDone:0;p=ex?ex.pct:0}
    else if(u===null)u=Math.min(s.units,Math.floor(p*s.units/100));
    else if(p===null)p=Math.round(u*100/s.units);
    out.push({s:s,u:u,p:p,r:rv,ex:ex});
  });
  if(err)return toast(err,true);
  var n=0;
  out.forEach(function(x){
    if(x.ex){if(x.ex.unitsDone!==x.u||x.ex.pct!==x.p||x.ex.remark!==x.r){x.ex.unitsDone=x.u;x.ex.pct=x.p;x.ex.remark=x.r;n++}}
    else{S.syllabus.push({id:uid('sy'),classId:c.id,subjectId:x.s.id,fortnight:f,unitsDone:x.u,pct:x.p,remark:x.r});n++}
  });
  if(!n)return toast(out.length?'Nothing changed.':'Enter units or a percentage for at least one subject.',true);
  save();render();toast('Saved '+n+' subject'+(n===1?'':'s')+' for '+classLabel(c.id)+'.');
}
function syReportRows(cids,t,f){
  var out=[],exp=syExpected(t,f);
  cids.forEach(function(cid){var c=classById(cid);subjectsFor(c,semOf(c,t)).forEach(function(s){
    var r=syLast(cid,s.id,f),pct=r?r.pct:0,fresh=!!syRow(cid,s.id,f);
    out.push({c:c,s:s,r:r,pct:pct,done:r?r.unitsDone:0,exp:exp,gap:pct-exp,fresh:fresh,state:!r?'none':(pct-exp<-2*SY_TOL?'far':pct-exp<-SY_TOL?'behind':'ok')});
  })});
  return out;
}
function syScope(){
  var u=me(),t=curTerm(),depts=S.depts.filter(function(d){return d.programmeId&&(u.role!=='hod'||myDepts().indexOf(d.id)>-1)&&tClassesOf(d.id).some(function(c){return semOf(c,t)})});
  if(ui.syRepDept!=='all'&&!depts.some(function(d){return d.id===ui.syRepDept}))ui.syRepDept='all';
  var use=ui.syRepDept==='all'?depts:depts.filter(function(d){return d.id===ui.syRepDept}),cids=[];
  use.forEach(function(d){tClassesOf(d.id).forEach(function(c){if(semOf(c,t))cids.push(c.id)})});
  return {depts:depts,cids:cids};
}
function vSylReport(){
  var t=curTerm(),head='<div class="head"><div><h2>Syllabus coverage report</h2><p>Coverage of every subject against the pace expected for this point in the term. A section is flagged when its coverage is more than '+SY_TOL+' points behind. The expected pace is the share of the term that has passed.</p></div></div>';
  if(!t)return head+syNoTerm();
  var fns=fortnightsOf(t);
  if(!fns.length)return head+emptyBox('The term starts on '+fmtLong(t.startDate)+'. The report opens with its first fortnight.');
  if(ui.syRepDept===undefined)ui.syRepDept='all';
  var sc=syScope();
  if(!sc.depts.length)return head+emptyBox('No department has a programme and mapped years and sections yet.');
  if(!ui.syRepFn||fns.indexOf(ui.syRepFn)<0)ui.syRepFn=fns[fns.length-1];
  var f=ui.syRepFn,rows=syReportRows(sc.cids,t,f),only=ui.syRepOnly==='1';
  var behind=rows.filter(function(r){return r.state==='behind'||r.state==='far'}),secBehind={},secAll={};
  rows.forEach(function(r){secAll[r.c.id]=1;if(r.state==='behind'||r.state==='far')secBehind[r.c.id]=1});
  var avg=rows.length?Math.round(rows.reduce(function(a,r){return a+r.pct},0)/rows.length):0,fresh=rows.filter(function(r){return r.fresh}).length;
  var tiles='<div class="strip trtiles"><div><b>'+avg+'%</b><span>Average coverage</span></div><div><b>'+syExpected(t,f)+'%</b><span>Expected by now</span></div><div><b class="'+(behind.length?'bad':'ok')+'">'+behind.length+'</b><span>Subjects behind pace</span></div><div><b class="'+(Object.keys(secBehind).length?'bad':'ok')+'">'+Object.keys(secBehind).length+'/'+Object.keys(secAll).length+'</b><span>Sections behind</span></div><div><b>'+fresh+'/'+rows.length+'</b><span>Updated this fortnight</span></div></div>';
  var ctl='<div class="panel"><div class="filters"><label>Department<select data-set="syRepDept"><option value="all">All departments</option>'+sc.depts.map(function(d){return '<option value="'+d.id+'"'+(d.id===ui.syRepDept?' selected':'')+'>'+esc(d.code+' – '+d.name)+'</option>'}).join('')+'</select></label>'+
    '<label>As of<select data-set="syRepFn">'+fns.slice().reverse().map(function(x){return '<option value="'+x+'"'+(x===f?' selected':'')+'>'+esc(fnLabel(t,x))+'</option>'}).join('')+'</select></label>'+
    '<label class="chk"><input type="checkbox" data-sycheck="1"'+(only?' checked':'')+'> Only subjects behind pace</label><button class="btn sm" data-act="sycsv">Download CSV</button><button class="btn sm" data-act="rpprint">Print</button></div></div>';
  var L=(only?behind:rows).slice().sort(function(a,b){return a.gap-b.gap||classLabel(a.c.id).localeCompare(classLabel(b.c.id))});
  var STT={ok:['b-ok','On pace'],behind:['b-wait','Behind'],far:['b-no','Far behind'],none:['b-no','Not started']};
  var tb=L.map(function(r){var st=STT[r.state];return '<tr><td><b>'+esc(classLabel(r.c.id))+'</b></td><td class="mono">'+esc(r.s.code)+'</td><td>'+esc(r.s.name)+'</td><td class="mono">'+r.done+'/'+r.s.units+'</td>'+
    '<td><div class="syb"><span style="width:'+r.pct+'%"></span><i style="left:'+r.exp+'%"></i></div></td><td class="mono"><b>'+r.pct+'%</b></td><td class="mono">'+r.exp+'%</td><td class="mono '+(r.gap<-SY_TOL?'bad':'')+'">'+(r.gap>0?'+':'')+r.gap+'</td><td><span class="badge '+st[0]+'">'+st[1]+'</span></td><td class="note">'+(r.r?'Fortnight '+fnNo(t,r.r.fortnight)+(r.r.remark?' · '+esc(r.r.remark):''):'No update yet')+'</td></tr>'}).join('');
  return head+ctl+tiles+(L.length?'<div class="scroll"><table class="tbl sytbl"><thead><tr><th>Section</th><th>Code</th><th>Subject</th><th>Units</th><th>Coverage <span class="note">(tick = expected)</span></th><th>Covered</th><th>Expected</th><th>Gap</th><th>Status</th><th>Latest update</th></tr></thead><tbody>'+tb+'</tbody></table></div>':emptyBox(only?'Every subject is on pace.':'No subjects are set for these sections yet.'));
}
function syCsv(){
  var t=curTerm();if(!t||!ui.syRepFn)return;var sc=syScope(),rows=syReportRows(sc.cids,t,ui.syRepFn);
  var out=[['Section','Semester','Subject code','Subject','Units','Units done','Covered %','Expected %','Gap','Status','Latest fortnight','Remark'].join(',')];
  var q=function(x){return '"'+String(x==null?'':x).replace(/"/g,'""')+'"'};
  rows.forEach(function(r){out.push([classLabel(r.c.id),semOf(r.c,t),r.s.code,r.s.name,r.s.units,r.done,r.pct,r.exp,r.gap,r.state==='ok'?'On pace':r.state==='none'?'Not started':r.state==='far'?'Far behind':'Behind',r.r?r.r.fortnight:'',r.r?r.r.remark:''].map(q).join(','))});
  var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([out.join('\n')],{type:'text/csv'}));a.download='syllabus-coverage-'+ui.syRepFn+'.csv';document.body.appendChild(a);a.click();a.remove();
}
/* reminder on the Overview: fortnights that are ending or over and not yet fully reported */
function sylReminder(){
  var u=me();if(!u||u.role!=='hod')return '';
  var t=curTerm();if(!t)return '';var out='';
  fortnightsOf(t).forEach(function(f){
    if(today<addD(f,11)||today>fnDeadline(f))return;
    var n=0;
    myDepts().forEach(function(did){tClassesOf(did).forEach(function(c){
      var sem=semOf(c,t);if(!sem||syLocked(c.id,f))return;
      if(subjectsFor(c,sem).some(function(s){return !syRow(c.id,s.id,f)}))n++;
    })});
    if(n)out+='<div class="alert a-warn" role="alert"><span class="aic" aria-hidden="true">!</span><div class="atx">Syllabus progress for <b>'+fmtShort(f)+' – '+fmtShort(addD(f,13))+'</b> is incomplete for <b>'+n+' section'+(n===1?'':'s')+'</b>. Update it by <b>Monday '+fmtShort(fnDeadline(f))+'</b>, after which it locks.</div><button class="btn sm" data-act="gosyl" data-fn="'+f+'">Update now</button></div>';
  });
  return out;
}
/* masters: programmes, academic session and subjects */
function mProg(){
  var L=S.programmes.slice().sort(function(a,b){return a.code.localeCompare(b.code)});
  return '<div class="scroll"><table class="tbl"><thead><tr><th>Programme</th><th>Name</th><th>Semesters</th><th>Years</th><th>Departments</th><th>Subjects</th><th></th></tr></thead><tbody>'+
  L.map(function(p){var k='prog:'+p.id,ds=S.depts.filter(function(d){return d.programmeId===p.id});return '<tr><td><b>'+esc(p.code)+'</b></td><td>'+esc(p.name)+'</td><td class="mono">'+p.semesters+'</td><td class="mono">'+progYears(p)+'</td><td class="note">'+(ds.length?esc(ds.map(function(d){return d.code}).join(', ')):'<span class="muted">None yet</span>')+'</td><td class="mono">'+S.subjects.filter(function(s){return s.programmeId===p.id}).length+'</td><td class="act"><button class="btn sm" data-act="edit" data-t="prog" data-id="'+p.id+'">Edit</button><button class="btn sm danger" data-act="del" data-k="'+k+'">'+(ui.confirm===k?'Confirm delete':'Delete')+'</button></td></tr>'}).join('')+'</tbody></table></div>'+(L.length?'':emptyBox('No programmes yet. Add B.Tech (8 semesters), BCA (6), MCA (4), MBA (4).'))+
  '<p class="note" style="margin:8px 0 0">Link each department to its programme in Masters → Departments. A year and section cannot go beyond the programme length.</p>';
}
function termStatus(x){return x.startDate>today?['b-wait','Upcoming']:x.endDate<today?['','Past']:['b-ok','Current']}
function mTerm(){
  var cur=curTerm(),L=S.terms.slice().sort(function(a,b){return b.startDate.localeCompare(a.startDate)});
  var nxt=cur?(cur.kind==='odd'?'Start even semester':'Start next session (odd semester)'):'';
  var box=cur?'<div class="panel"><p style="margin:0"><b>'+esc(cur.session)+' · '+(cur.kind==='odd'?'Odd':'Even')+' semesters</b> ('+(cur.kind==='odd'?'1, 3, 5, 7':'2, 4, 6, 8')+') · '+fmtLong(cur.startDate)+' – '+fmtLong(cur.endDate)+'</p><p class="note" style="margin:4px 0 8px">Year 1 is in semester '+(cur.kind==='odd'?1:2)+', year 2 in '+(cur.kind==='odd'?3:4)+', year 3 in '+(cur.kind==='odd'?5:6)+', year 4 in '+(cur.kind==='odd'?7:8)+'. Programmes with fewer semesters stop earlier.</p><button class="btn primary sm" data-act="nextterm">'+nxt+'</button></div>':emptyBox('No term yet. Add the current one, for example 2026-27 Odd.');
  return box+'<div class="scroll"><table class="tbl"><thead><tr><th>Session</th><th>Term</th><th>Semesters</th><th>Starts</th><th>Ends</th><th>Status</th><th></th></tr></thead><tbody>'+
  L.map(function(x){var k='term:'+x.id,st=termStatus(x);return '<tr><td><b>'+esc(x.session)+'</b></td><td>'+(x.kind==='odd'?'Odd':'Even')+'</td><td class="mono">'+(x.kind==='odd'?'1, 3, 5, 7':'2, 4, 6, 8')+'</td><td class="mono">'+fmtLong(x.startDate)+'</td><td class="mono">'+fmtLong(x.endDate)+'</td><td><span class="badge '+st[0]+'">'+st[1]+'</span></td><td class="act"><button class="btn sm" data-act="edit" data-t="term" data-id="'+x.id+'">Edit</button><button class="btn sm danger" data-act="del" data-k="'+k+'">'+(ui.confirm===k?'Confirm delete':'Delete')+'</button></td></tr>'}).join('')+'</tbody></table></div>';
}
function mSubj(){
  var pv=mfv('subj','prog'),dv=mfv('subj','dept'),sv=mfv('subj','sem');
  if(dv&&dv!=='common'&&pv&&!progDepts(pv).some(function(d){return d.id===dv}))dv='';
  var progs=S.programmes.map(function(p){return [p.id,p.code]}),dl=(pv?progDepts(pv):S.depts).map(function(d){return [d.id,d.code]}).concat([['common','Common to all']]);
  var L=S.subjects.filter(function(x){
    if(!hit(mfv('subj','q'),[x.code,x.name])||(pv&&x.programmeId!==pv))return false;
    if(!dv&&!sv)return true;
    return subjMaps(x.id).some(function(m){return (!dv||(dv==='common'?!m.deptId:m.deptId===dv))&&(!sv||String(m.semester)===sv)});
  });
  var semOpts=[1,2,3,4,5,6,7,8].map(function(n){return [String(n),'Semester '+n]});
  var shown=L.slice(0,300);
  return mfBar('subj',[mfTxt('subj','Search','Code or name'),mfSel('subj','prog','Programme',progs),mfSel('subj','dept','Department',dl),mfSel('subj','sem','Semester',semOpts)],L.length,S.subjects.length)+
  '<div class="scroll"><table class="tbl"><thead><tr><th>Code</th><th>Subject</th><th>Programme</th><th>Taught in (semester and departments)</th><th>Type</th><th>Units</th><th></th></tr></thead><tbody>'+
  shown.map(function(x){var k='subj:'+x.id,p=progById(x.programmeId);return '<tr><td class="mono">'+esc(x.code)+'</td><td><b>'+esc(x.name)+'</b></td><td>'+esc(p?p.code:'')+'</td><td>'+mapText(x.id)+'</td><td>'+x.type+'</td><td class="mono">'+x.units+'</td><td class="act"><button class="btn sm" data-act="edit" data-t="subj" data-id="'+x.id+'">Edit</button><button class="btn sm danger" data-act="del" data-k="'+k+'">'+(ui.confirm===k?'Confirm delete':'Delete')+'</button></td></tr>'}).join('')+'</tbody></table></div>'+
  (L.length>shown.length?'<p class="note">Showing the first '+shown.length+'. Use the filters to narrow the list.</p>':'')+(L.length?'':noMatch(S.subjects.length,'No subjects yet. Add them one at a time or paste a list with Import.'));
}
function subjCount(v){return S.syllabus.filter(function(r){return r.subjectId===v}).length}
function importSubjects(v){
  var prog=progById(v.programmeId);if(!prog)return {err:'Choose a programme.'};
  var targets=v.deptId==='all'?progDepts(prog.id).map(function(d){return d.id}):v.deptId==='common'?[null]:[v.deptId];
  if(v.deptId==='all'&&!targets.length)return {err:'No department is linked to '+prog.code+' yet. Link departments to the programme first.'};
  if(v.deptId!=='all'&&v.deptId!=='common'&&!progDepts(prog.id).some(function(d){return d.id===v.deptId}))return {err:'Choose a department of '+prog.code+', or Common to all.'};
  var defSem=parseInt(v.semester,10)||0,lines=String(v.text||'').split(/\r?\n/).map(function(l){return l.trim()}).filter(Boolean),newSubs=[],newMaps=[],had=0,byCode={};
  S.subjects.forEach(function(x){if(x.programmeId===prog.id)byCode[x.code.toLowerCase()]=x});
  if(!lines.length)return {err:'Paste at least one line.'};
  if(lines.length>500)return {err:'Import up to 500 lines at a time.'};
  for(var i=0;i<lines.length;i++){
    var p=lines[i].split(/\t|,/).map(function(x){return x.trim().replace(/^"|"$/g,'')});
    if(i===0&&/^code$/i.test(p[0]))continue;
    var code=p[0],name=p[1],type=p[3]||'Theory',units=parseInt(p[4],10)||5,sems=String(p[2]||'').split(/[\/;|]/).map(function(x){return parseInt(x,10)}).filter(function(x){return x>0});
    if(!sems.length&&defSem)sems=[defSem];
    type=type.charAt(0).toUpperCase()+type.slice(1).toLowerCase();
    if(!code||!name)return {err:'Line '+(i+1)+': needs a code and a name (code, name, semester, type, units).'};
    if(!sems.length||sems.some(function(x){return x>prog.semesters}))return {err:'Line '+(i+1)+': semester must be from 1 to '+prog.semesters+' for '+prog.code+'.'};
    if(['Theory','Lab','Training'].indexOf(type)<0)return {err:'Line '+(i+1)+': type must be Theory, Lab or Training.'};
    if(units<1||units>30)return {err:'Line '+(i+1)+': units must be from 1 to 30.'};
    var key=code.toLowerCase(),sb=byCode[key];
    if(!sb){sb={id:uid('sb'),code:code,name:name,programmeId:prog.id,type:type,units:units};byCode[key]=sb;newSubs.push(sb)}
    sems.forEach(function(sem){targets.forEach(function(did){
      var dup=S.smaps.concat(newMaps).some(function(m){return m.subjectId===sb.id&&(m.deptId||null)===did&&m.semester===sem});
      if(dup)had++;else newMaps.push({id:uid('sm'),subjectId:sb.id,deptId:did,semester:sem});
    })});
  }
  return {newSubs:newSubs,newMaps:newMaps,had:had};
}

/* lab groups: a section split into G1, G2... */
function groupsOf(cid){return S.cgroups.filter(function(g){return g.classId===cid}).sort(function(a,b){return a.name.localeCompare(b.name,undefined,{numeric:true})})}
function grpById(id){return id?S.cgroups.filter(function(g){return g.id===id})[0]||null:null}
function ttLabel(e){var g=grpById(e.groupId);return classLabel(e.classId)+(g?'-'+g.name:'')}
function splitCG(x){var a=String(x||'').split(':');return [a[0]||'',a[1]||'']}
function cgVal(o){return (o.classId||'')+(o.groupId?':'+o.groupId:'')}
/* a whole-section class clashes with any group; two different groups do not clash */
function grpClash(t,classId,groupId){return t.classId===classId&&(!t.groupId||!groupId||t.groupId===groupId)}
function cgOptions(cs){var o=[['','Choose year and section']];cs.forEach(function(c){o.push([c.id,classFull(c)+(c.strength?' ('+c.strength+' students)':'')]);groupsOf(c.id).forEach(function(g){o.push([c.id+':'+g.id,'\u00a0\u00a0\u21b3 '+classLabel(c.id)+'-'+g.name+' (lab group'+(g.strength?', '+g.strength+' students':'')+')'])})});return o}
function splitSection(cid,n){
  var c=classById(cid);if(!c)return 0;var ex=groupsOf(cid),made=0;
  for(var i=1;i<=n;i++){var nm='G'+i;if(ex.some(function(g){return g.name===nm}))continue;S.cgroups.push({id:uid('g'),classId:cid,name:nm,strength:Math.floor((c.strength||0)/n)+(i<=(c.strength||0)%n?1:0)});made++}
  return made;
}
function tryDelete(k){
  var p=k.split(':'),kind=p[0],id=p[1],n;
  if(kind==='dept'){
    n=S.resources.filter(function(r){return r.deptId===id}).length;var m=S.users.filter(function(x){return deptIdsOf(x).indexOf(id)>-1}).length,q=S.classes.filter(function(x){return x.deptId===id}).length;
    if(n||m||q)return toast('Move or delete its '+n+' venue(s), '+m+' user(s) and '+q+' year/section(s) first.',true);
    S.smaps=S.smaps.filter(function(x){return x.deptId!==id});S.depts=S.depts.filter(function(x){return x.id!==id});
  } else if(kind==='grp'){
    n=S.tt.filter(function(t){return t.groupId===id}).length;
    if(n)return toast('This group has '+n+' timetable class(es). Remove or move them first.',true);
    S.cgroups=S.cgroups.filter(function(x){return x.id!==id});
  } else if(kind==='cls'){
    n=S.tt.filter(function(t){return t.classId===id}).length;
    if(n)return toast('This section has '+n+' timetable class(es). Remove them first.',true);
    S.cgroups=S.cgroups.filter(function(x){return x.classId!==id});
    S.classes=S.classes.filter(function(x){return x.id!==id});
  } else if(kind==='bld'){
    n=S.resources.filter(function(r){return r.buildingId===id}).length;
    if(n)return toast(n+' venue(s) are in this building. Move them first.',true);
    S.buildings=S.buildings.filter(function(x){return x.id!==id});
  } else if(kind==='floor'){
    n=S.resources.filter(function(r){return r.floorId===id}).length;
    if(n)return toast(n+' venue(s) are on this floor. Move them first.',true);
    S.floors=S.floors.filter(function(x){return x.id!==id});
  } else if(kind==='slot'){
    n=S.tt.filter(function(t){return t.slotId===id}).length+S.events.filter(function(e){return e.slotIds.indexOf(id)>-1}).length;
    if(n)return toast('This slot is used by '+n+' class(es) or event(s). Remove them first.',true);
    S.slots=S.slots.filter(function(x){return x.id!==id});
  } else if(kind==='res'){
    n=S.tt.filter(function(t){return t.resId===id}).length+S.events.filter(function(e){return e.resId===id}).length;
    if(n)return toast('This venue has '+n+' class(es) or booking(s). Remove them first.',true);
    S.resources=S.resources.filter(function(x){return x.id!==id});
  } else if(kind==='user'){
    var u=S.users.filter(function(x){return x.id===id})[0];
    if(id===ui.userId)return toast('You cannot delete the account you are using.',true);
    if(u.role==='admin'&&S.users.filter(function(x){return x.role==='admin'}).length<2)return toast('Keep at least one administrator.',true);
    S.users=S.users.filter(function(x){return x.id!==id});
  } else if(kind==='load'){
    n=S.wplans.filter(function(r){return r.loadId===id}).length;
    if(n)return toast('This load type is used in '+n+' weekly plan(s), so it cannot be deleted.',true);
    S.loads=S.loads.filter(function(x){return x.id!==id});
  } else if(kind==='prog'){
    n=S.depts.filter(function(x){return x.programmeId===id}).length;var ns=S.subjects.filter(function(x){return x.programmeId===id}).length;
    if(n||ns)return toast('This programme has '+n+' department(s) and '+ns+' subject(s). Move or delete them first.',true);
    S.programmes=S.programmes.filter(function(x){return x.id!==id});
  } else if(kind==='term'){S.terms=S.terms.filter(function(x){return x.id!==id})
  } else if(kind==='subj'){
    n=subjCount(id);if(n)return toast('This subject has '+n+' syllabus update(s), so it cannot be deleted.',true);
    S.smaps=S.smaps.filter(function(x){return x.subjectId!==id});S.subjects=S.subjects.filter(function(x){return x.id!==id});
  } else if(kind==='off'){S.holidays=S.holidays.filter(function(x){return x.id!==id})
  } else if(kind==='ev'){S.events=S.events.filter(function(x){return x.id!==id})}
  save();toast('Deleted.');
}

document.addEventListener('click',function(e){
  var el=e.target.closest('[data-act]');if(!el)return;
  var a=el.dataset.act,d=el.dataset;
  if(a==='closeModal'){if(el.classList.contains('overlay')&&e.target!==el)return;ui.modal=null;render();return}
  if(a!=='del')ui.confirm=null;
  switch(a){
    case 'logoutall':api('POST','/api/auth/logout-all').catch(function(){}).then(function(){signedOut()});return;
    case 'logout':api('POST','/api/auth/logout').catch(function(){}).then(function(){signedOut()});return;
    case 'syncnow':save();break;
    case 'nav':ui.tab=d.tab;if(d.sub){var sb=JSON.parse(d.sub);Object.keys(sb).forEach(function(k){ui[k]=sb[k]})}ui.navDrawer=false;ui.confirm=null;if(d.tab==='audit')loadAudit(true);window.scrollTo(0,0);break;
    case 'navgrp':{var gid=d.g,cur=ui.navOpen[gid];if(cur===undefined){var mm=menuFor(me().role).filter(function(g){return g.id===gid})[0];cur=mm?mm.items.some(navActive):false}ui.navOpen[gid]=!cur;break}
    case 'navtoggle':ui.navDrawer=!ui.navDrawer;break;
    case 'tab':ui.tab=d.v;if(d.v==='audit')loadAudit(true);break;
    case 'auapply':{['q','user','entity','action','from','to'].forEach(function(k){var el=document.getElementById('au-'+k);if(el)ui.auF[k]=el.value});loadAudit(true);return}
    case 'aureset':ui.auF={q:'',user:'',entity:'',action:'',from:'',to:''};loadAudit(true);return;
    case 'aumore':loadAudit(false);return;
    case 'auopen':ui.auOpen[d.id]=!ui.auOpen[d.id];break;
    case 'aucsv':auCsv();return;
    case 'mfclear':Object.keys(ui.mf).forEach(function(k){if(k.indexOf(d.t+'.')===0)delete ui.mf[k]});break;
    case 'dbtype':ui.dbType=ui.dbType===d.t?'':d.t;break;
    case 'dbday':ui.dbDate=d.n==='0'?today:addDays(ui.dbDate,+d.n);break;
    case 'dbnow':ui.dbDate=today;ui.dbFrom=dbDefault();ui.dbTo=ui.dbFrom;break;
    case 'dbopen':ui.avDate=ui.dbDate;ui.avFrom=ui.dbFrom;ui.avTo=ui.dbTo;ui.avType=ui.dbType;ui.avBld=ui.dbBld;ui.avFl=ui.dbFl;ui.avCap='';ui.tab='avail';window.scrollTo(0,0);break;
    case 'seefree':ui.avDate=today;ui.avFrom=d.slot;ui.avTo=d.slot;ui.avType='';ui.avBld='';ui.avFl='';ui.avCap='';ui.tab='avail';window.scrollTo(0,0);break;
    case 'mtab':ui.mtab=d.v;break;
    case 'mode':ui.ttMode=d.v;break;
    case 'clsel':ui.clId=d.v;break;
    case 'ttres':ui.ttRes=d.v;break;
    case 'ttday':ui.ttDay=+d.v;break;
    case 'avday':ui.avDate=d.n==='0'?today:addDays(ui.avDate,+d.n);break;
    case 'togglePast':ui.evShowPast=!ui.evShowPast;break;
    case 'add':open(d.t,{});return;
    case 'edit':{var src={dept:S.depts,class:S.classes,slot:S.slots,resource:S.resources,user:S.users,building:S.buildings,floor:S.floors,load:S.loads,offday:S.holidays,prog:S.programmes,term:S.terms,subj:S.subjects}[d.t].filter(function(x){return x.id===d.id})[0],ev=Object.assign({},src);if(d.t==='subj')ev.maps=subjMaps(src.id).map(function(m){return {deptId:m.deptId||'common',semester:m.semester}});open(d.t,ev);return}
    case 'lunch':{var ldd=deptById(d.id);if(ldd)open('lunch',{id:ldd.id,lunch:(ldd.lunchSlots||[]).slice()});return}
    case 'addbreak':{var eb=S.slots.filter(function(x){return x.isBreak})[0];open('slot',eb?Object.assign({},eb):{label:'Lunch',start:'13:15',end:'14:00',isBreak:true});return}
    case 'fullday':{var fl=slotOpts();open('fullday',{resId:ui.ttMode==='week'?ui.ttRes:'',days:[ui.ttDay],from:fl.length?fl[0][0]:'',to:fl.length?fl[fl.length-1][0]:'',title:'',faculty:'',classId:ui.lastClass||''});return}
    case 'vrview':ui.vrView=d.v;window.scrollTo(0,0);break;
    case 'trview':ui.trView=d.v;window.scrollTo(0,0);break;
    case 'rpcsv':rpCsv();return;
    case 'rpprint':window.print();return;
    case 'trthis':ui.trMonth=today.slice(0,7);ui.trWeek=mondayOf(today);break;
    case 'trwk':ui.trWeek=d.w;break;
    case 'trmonth':{var mm=d.n==='0'?today.slice(0,7):addD(ui.trMonth+'-15',30*(+d.n)).slice(0,7);ui.trMonth=mm;break}
    case 'calday':{var cd=d.d,cu=me();var base={dateFrom:cd,dateTo:cd,kind:d.off==='1'?'working':'off',title:d.off==='1'?'Working day':'',scope:trScope(ui.trClass)};open('offday',base);return}
    case 'trcopy':{var tg=scopeIds(document.getElementById('tr-copy').value).filter(function(x){return x&&x!==ui.trClass&&canEditTrack(x)});
      var src2=S.wplans.filter(function(r){return r.classId===ui.trClass&&r.weekStart===ui.trWeek});
      if(!tg.length){toast('Choose other sections of your department.');break}
      tg.forEach(function(cid2){src2.forEach(function(r){var t=planRow(cid2,ui.trWeek,r.loadId);if(t)t.planned=r.planned;else S.wplans.push({id:uid('w'),classId:cid2,weekStart:ui.trWeek,loadId:r.loadId,planned:r.planned,actual:null})})});
      save();toast('Plan copied to '+tg.length+' section'+(tg.length===1?'':'s')+'.');break}
    case 'trclass':ui.trClass=d.id;window.scrollTo(0,0);break;
    case 'lend':openLend(d.res);return;
    case 'vreq':open('vreq',{resId:d.res,date:ui.rqDate,from:ui.rqFrom,to:ui.rqTo,title:'',attendees:'',reason:'',classId:ui.rqClass||''});return;
    case 'gomap':ui.tab='masters';ui.mtab='track';window.scrollTo(0,0);break;
    case 'maptrk':S.classes.forEach(function(c){c.tracked=d.v==='all'});save();toast(d.v==='all'?'Every year and section is now in the tracker.':'The tracker mapping was cleared.');break;
    case 'trsave':{var terr=trApplyDrafts();if(terr){toast(terr,true);return}ui.trPending=ui.trDraft;ui.trDraft={};save();break}
    case 'trdiscard':ui.trDraft={};break;
    case 'trgo':ui.tab='track';ui.trView='plan';ui.trWeek=d.w;ui.trMonth=addD(d.w,4).slice(0,7);window.scrollTo(0,0);break;
    case 'mapadd':{var mv0=syncModal();if(!mv0)return;var lastS=(mv0.maps.length&&mv0.maps[mv0.maps.length-1].semester)||'';mv0.maps.push({deptId:'',semester:lastS});render();return}
    case 'mapdel':{var mv1=syncModal();if(!mv1)return;mv1.maps.splice(+d.i,1);render();return}
    case 'mapall':{var mv2=syncModal();if(!mv2)return;var s0=0;mv2.maps.forEach(function(m){if(!s0&&m.semester)s0=+m.semester});
      if(!s0){ui.modal.err='Choose a semester in the first row, then use this button to repeat it for every department.';render();return}
      var have={};mv2.maps=mv2.maps.filter(function(m){return m.deptId||m.semester});mv2.maps.forEach(function(m){have[m.deptId+'|'+m.semester]=1});
      progDepts(mv2.programmeId).forEach(function(dp){if(!have[dp.id+'|'+s0])mv2.maps.push({deptId:dp.id,semester:s0})});
      mv2.maps=mv2.maps.filter(function(m){return m.deptId});render();return}
    case 'sysave':sySave();return;
    case 'sycsv':syCsv();return;
    case 'syunlock':open('syunlock',{classId:ui.syClass,fn:ui.syFn,until:addD(today,3),note:''});return;
    case 'sylock':S.sunlocks=S.sunlocks.filter(function(x){return !(x.classId===ui.syClass&&x.fortnight===ui.syFn)});save();toast('Fortnight locked again.');break;
    case 'split':open('split',{classId:d.id||'',count:'2',deptId:''});return;
    case 'subimp':open('subimp',{text:'',deptId:'common',programmeId:(S.programmes[0]||{}).id,semester:''});return;
    case 'gosyl':ui.tab='syl';ui.sylView='update';ui.syFn=d.fn;ui.syClass='';window.scrollTo(0,0);break;
    case 'nextterm':{var ct=curTerm();if(!ct)break;var odd=ct.kind==='odd',y0=parseInt(ct.session.slice(0,4),10),ns2=odd?ct.session:(y0+1)+'-'+('0'+((y0+2)%100)).slice(-2),st2=mondayOf(addD(ct.endDate,odd?34:66));open('term',{session:ns2,kind:odd?'even':'odd',startDate:st2,endDate:addD(st2,125)});return}
    case 'wkunlock':open('wkunlock',{w:d.w,ids:trIds(ui.trClass),until:addD(today,3),note:''});return;
    case 'wklock':{var lids=trIds(ui.trClass);S.unlocks=S.unlocks.filter(function(x){return !(x.weekStart===d.w&&lids.indexOf(x.classId)>-1)});save();toast('Week locked again.');break}
    case 'vrelease':open('vrel',{id:d.id,releaseNote:''});return;
    case 'vrseen':{var vs=S.vreqs.filter(function(x){return x.id===d.id})[0];if(vs){if(d.side==='own')vs.ownerSeen=true;else if(d.side==='req')vs.requesterSeen=true;save()}break}
    case 'gotoreq':ui.tab=me().role==='admin'?'inbox':'venues';ui.vrView='inbox';window.scrollTo(0,0);break;
    case 'vdecide':open('vdec',{id:d.id,decision:d.v,remarks:''});return;
    case 'vcancel':{var vk='rq:'+d.id;if(ui.confirm!==vk){ui.confirm=vk;break}ui.confirm=null;var vc=S.vreqs.filter(function(x){return x.id===d.id})[0];if(vc&&vc.status==='pending'){vc.status='cancelled';vc.ownerSeen=false;save();toast('Request cancelled.')}break}
    case 'book':openBook(d.res,d.from,d.to);return;
    case 'ttcell':{var ex=d.id?S.tt.filter(function(t){return t.id===d.id})[0]:null;open('tt',ex?Object.assign({},ex,{mvDay:ex.day,mvSlot:ex.slotId,moveTo:ex.resId}):{resId:d.res,day:+d.day,slotId:d.slot,title:'',faculty:'',classId:''});return}
    case 'unrel':S.releases=S.releases.filter(function(r){return r.id!==d.id});save();toast('Class restored. Its venue is in use again.');break;
    case 'gochange':{var gc=classById(d.cls);if(gc){ui.chDept=gc.deptId;ui.chClass=gc.id}ui.modal=null;ui.tab='changes';break}
    case 'ttdel':S.tt=S.tt.filter(function(t){return t.id!==d.id});S.releases=S.releases.filter(function(r){return r.ttId!==d.id});ui.modal=null;save();toast('Class removed.');break;
    case 'approve':case 'reject':{var ev=S.events.filter(function(x){return x.id===d.id})[0];ev.status=a==='approve'?'confirmed':'rejected';save();toast(a==='approve'?'Event approved.':'Request declined.');break}
    case 'del':
      if(ui.confirm===d.k){ui.confirm=null;tryDelete(d.k)}else ui.confirm=d.k;break;
  }
  render();
});
document.addEventListener('input',function(e){
  var su=e.target.closest('[data-syu]');if(su){var pe=document.querySelector('[data-syp="'+su.dataset.syu+'"]');if(pe&&pe.dataset.auto==='1'){pe.value=su.value===''?'':Math.min(100,Math.round(+su.value*100/(+su.dataset.tot||1)))}return}
  var sp=e.target.closest('[data-syp]');if(sp){sp.dataset.auto='0';return}
  var hi=e.target.closest&&e.target.closest('input.hrs');
  if(hi){var cl=hi.value.replace(/[^0-9.]/g,'').replace(/^(\d{0,2})(\d*)/,'$1$2').replace(/(\..*)\./,'$1');var m=cl.match(/^(\d{0,2})(\.\d?)?/);cl=m?(m[1]+(m[2]||'')):'';if(cl!==hi.value)hi.value=cl}
});
document.addEventListener('change',function(e){
  var mfs=e.target.closest('select[data-mf]');if(mfs){ui.mf[mfs.dataset.mf]=mfs.value;render();return}
  var tr=e.target.closest('[data-tr]');
  if(tr){
    var raw=tr.value.trim();
    if(raw!==''){var nv=Number(raw);if(!isFinite(nv)||nv<0||nv>100){toast('Enter hours between 0 and 100.',true);tr.value=tr.dataset.o||'';delete ui.trDraft[tr.dataset.tr];tr.classList.remove('dirty');trBarUpdate();return}}
    if(raw===(tr.dataset.o||''))delete ui.trDraft[tr.dataset.tr];else ui.trDraft[tr.dataset.tr]=raw;
    tr.classList.toggle('dirty',Object.prototype.hasOwnProperty.call(ui.trDraft,tr.dataset.tr));
    trBarUpdate();return;
  }
  var lr=e.target.closest('[data-lendref]');
  if(lr&&ui.modal&&ui.modal.type==='lend'){var lfm=lr.closest('form'),lfd={};new FormData(lfm).forEach(function(val,key){lfd[key]=val});ui.modal.vals=Object.assign({},ui.modal.vals,lfd);ui.modal.err='';render();return}
  var mre=e.target.closest('[data-mre]');
  if(mre&&ui.modal){var before=ui.modal.vals.programmeId,nv=syncModal();if(nv){if(nv.programmeId!==before){var np=progById(nv.programmeId)||{semesters:12};if(nv.maps)nv.maps=nv.maps.map(function(m){var ok=!m.deptId||m.deptId==='common'||progDepts(nv.programmeId).some(function(dp){return dp.id===m.deptId});return {deptId:ok?m.deptId:'',semester:(+m.semester>np.semesters)?'':m.semester}});if(ui.modal.type==='subimp')nv.deptId='all'}render()}return}
  var mv=e.target.closest('[data-mv]');
  if(mv&&ui.modal){var fm=mv.closest('form'),fd={};new FormData(fm).forEach(function(val,key){fd[key]=val});fd.mvDay=+fd.mvDay;fd.moveTo=fd.moveTo||'';ui.modal.vals=Object.assign({},ui.modal.vals,fd);ui.modal.err='';ui.modal.focused=true;render();return}
  var tk=e.target.closest('[data-trk]');
  if(tk){
    var tt=tk.dataset.trk,ton=tk.checked;
    if(tt.indexOf('d:')===0)S.classes.forEach(function(c){if(c.deptId===tt.slice(2))c.tracked=ton});
    else{var tc=classById(tt.slice(2));if(tc)tc.tracked=ton}
    save();render();return;
  }
  var scb=e.target.closest('[data-sycheck]');if(scb){ui.syRepOnly=scb.checked?'1':'';render();return}
  var al=e.target.closest('[data-alloc]');
  if(al){
    var r=resById(al.dataset.alloc),nd=al.value||null;
    var n=S.tt.filter(function(t){return t.resId===r.id}).length;
    if(r.deptId!==nd&&n){toast(r.name+' has '+n+' classes in its current department. Clear them before moving it.',true);render();return}
    r.deptId=nd;save();toast(r.name+' allocated to '+(nd?deptById(nd).code:'the central pool')+'.');render();return;
  }
  var el=e.target.closest('[data-set]');if(!el)return;
  var k=el.dataset.set;
  if(k==='avDate'&&!el.value)return;
  ui[k]=el.value;
  if(k==='chNote')return;
  if(k==='ttDept')ui.ttRes=null;
  if(k==='trDept')ui.trClass='';
  if(k==='syDept')ui.syClass='';
  if(k==='trPick'){if(!el.value)return;ui.trWeek=mondayOf(el.value)}
  if(k==='clDept')ui.clId=null;
  if(k==='chDept')ui.chClass='';
  if(k==='chFrom'&&el.value&&ui.chTo<el.value)ui.chTo=el.value;
  render();
});
document.addEventListener('submit',function(e){
  var lf=e.target.closest('form[data-login]');
  if(lf){
    e.preventDefault();var d=new FormData(lf);
    ui.loginBusy=true;ui.loginErr='';render();
    api('POST','/api/auth/login',{email:d.get('email'),password:d.get('password')}).then(function(){ui.loginBusy=false;ui.booting=true;ui.tab='overview';render();return loadAll(false)}).catch(function(err){ui.loginBusy=false;ui.booting=false;signedOut(err.message)});
    return;
  }
  var cf=e.target.closest('form[data-chform]');
  if(cf){
    e.preventDefault();var cd=new FormData(cf);ui.chReason=cd.get('reason')||ui.chReason;ui.chNote=(cd.get('note')||'').trim();ui.chFrom=cd.get('from')||ui.chFrom;ui.chTo=cd.get('to')||ui.chTo;
    var tg=chTargets();
    if(!tg.length)return toast('No scheduled classes match.',true);
    if(tg.length>1500)return toast('That is too many at once. Choose a shorter date range.',true);
    tg.forEach(function(x){S.releases.push({id:uid('rl'),ttId:x.t.id,date:x.date,reason:ui.chReason,note:ui.chNote,by:me().name})});
    save();render();toast(tg.length+' class'+(tg.length===1?'':'es')+' released. Their venues show as free on those dates.');return;
  }
  var f=e.target.closest('form[data-form]');if(!f)return;
  e.preventDefault();
  var fd={};new FormData(f).forEach(function(val,key){fd[key]=(key in fd)?[].concat(fd[key],val):val});
  submitForm(ui.modal.type,fd);
});
document.addEventListener('input',function(e){
  var t=e.target.closest('input[data-mf]');if(!t)return;
  ui.mf[t.dataset.mf]=t.value;var id=t.id,pos=t.selectionStart;render();
  var n=document.getElementById(id);if(n){n.focus();try{n.setSelectionRange(pos,pos)}catch(x){}}
});
document.addEventListener('keydown',function(e){if(e.key==='Escape'&&ui.modal){ui.modal=null;render()}});

render();
boot();
window.addEventListener('beforeunload',function(e){if(draftCount()){e.preventDefault();e.returnValue=''}});
setInterval(function(){
  if(!ui.userId||ui.modal||document.hidden||(document.activeElement&&document.activeElement.matches&&document.activeElement.matches('[data-mf]'))||sync.state==='saving'||sync.state==='loading'||sync.state==='error'||pendingOps().length||draftCount())return;
  loadAll(true,true).catch(function(err){if(err.status===401)signedOut('You were signed out after a period of inactivity, or your account changed. Please sign in again.')});
},45000);
})();
