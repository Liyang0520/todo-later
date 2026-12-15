'use strict';
const $=id=>document.getElementById(id);
const control=action=>document.querySelector('[data-act="'+action+'"]');
const paths={
  list:'<rect x="3" y="3" width="18" height="18" rx="5"/><path d="m6.5 9 1.5 1.5 2.5-3M13 9h4M6.5 15 8 16.5l2.5-3M13 15h4"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="4"/><path d="M7 3v4m10-4v4M3 10h18M8 14h.1m3.9 0h.1m3.9 0h.1M8 17.5h.1m3.9 0h.1"/>',
  plus:'<path d="M12 4v16M4 12h16"/>',
  search:'<circle cx="10.5" cy="10.5" r="7.3"/><path d="M16 16l5 5"/>',
  more:'<g stroke="none" fill="currentColor"><circle cx="5" cy="12" r="1.65"/><circle cx="12" cy="12" r="1.65"/><circle cx="19" cy="12" r="1.65"/></g>',
  star:'<path d="M11.2 3.3q.8-1.6 1.6 0l2.6 5.1 5.5.8q1.4.3.4 1.4l-4 3.9.9 5.5q.2 1.4-1.1.8L12 18.2l-5.1 2.6q-1.3.6-1.1-.8l.9-5.5-4-3.9q-1-1.1.4-1.4l5.5-.8Z"/>',
  sort:'<path d="M3 6h11M3 11h8M3 16h5M18 5v14l-3-3m3 3 3-3"/>',
  note:'<path d="M4 6q0-3 3-3h10q3 0 3 3v9l-6 6H7q-3 0-3-3zM14 21v-4q0-2 2-2h4M8 8h8m-8 4h4"/>',
  prev:'<path d="m15 5-7 7 7 7"/>',next:'<path d="m9 5 7 7-7 7"/>',
  check:'<path d="m5 12 5 5 9-10"/>',down:'<path d="m6 9 6 6 6-6"/>',
  close:'<path d="M6 6l12 12m0-12L6 18"/>',
  bin:'<path d="M3 6h18M9 6V3h6v3M5 6l1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13m-9 5v5m4-5v5"/>',
  export:'<path d="M12 15V3m-5 5 5-5 5 5M4 13v6q0 2 2 2h12q2 0 2-2v-6"/>',
  import:'<path d="M12 3v12m-5-5 5 5 5-5M4 14v5q0 2 2 2h12q2 0 2-2v-5"/>',
  today:'<circle cx="12" cy="12" r="8"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2.5"/>',
  pen:'<path d="M14 6 18 10M4 20l5-1L21 7a2.8 2.8 0 0 0-4-4L5 15Z"/>'
};
const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" fill="none" stroke-width="1.8">'+paths[k]+'</svg>';
const safe=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const dateNow=()=>Dates.key(new Date());
let tasks=[],today=dateNow(),selected=today,screen='list',returnPage='list',query='',loaded=false;
let editor=null, initial=null, persisted='', composing=false, overlay='', confirming='', undoFn=null, toastTimer;
let expanded=true,sort='newest',year=0,scrollBefore=0;
const content=$('content'), title=$('title'), note=$('note');
function api(op,value={}){
  const result=JSON.parse(window.Todo.call(op,JSON.stringify(value)));
  if(!result.ok)throw Error(result.error||'未能保存，请稍后重试');
  return result.data;
}
function guard(fn){
  try{return fn()}catch(err){toast(err.message||'操作未完成，请重试');return true}
}
function hideToast(){
  clearTimeout(toastTimer);undoFn=null;$('toast').hidden=true;
}
function toast(text,undo=null){
  hideToast();undoFn=undo;$('notice').textContent=text;
  control('undo').hidden=!undo;$('toast').hidden=false;
  toastTimer=setTimeout(hideToast,undo?4500:2400);
}
function persist(t,op='put'){
  api(op,t);
  tasks=[t,...tasks.filter(x=>x.id!==t.id)];
}
const find=id=>tasks.find(t=>t.id===id);
const active=()=>tasks.filter(t=>!t.deleted);
const recent=(a,b)=>b.done-a.done;
const dateLabel=day=>Dates.label(day,day.slice(0,4)!==today.slice(0,4));
function taskRow(t,context){
  const isTrash=context==='trash',done=!!t.done;
  let extra=t.note.split('\n',1)[0].slice(0,140);
  if(context==='search')extra=(done?'完成于 '+dateLabel(t.day):'待办')+(extra?' · '+extra:'');
  if(isTrash)extra=dateLabel(Dates.key(new Date(t.deleted)))+' 删除';
  const check=`<button class="check" role="checkbox" aria-checked="${done}" aria-label="${done?'取消完成':'标记完成'}" data-act="toggle"><span>${done?icon('check'):''}</span></button>`;
  const star=`<button class="star ${t.star?'marked':''}" aria-pressed="${t.star}" aria-label="${t.star?'取消重要':'设为重要'}" data-act="star">${icon('star')}</button>`;
  const recovery=`<button data-act="restore" class="restore">恢复</button><button data-act="purge" class="option" aria-label="永久删除">${icon('bin')}</button>`;
  return `<article class="task ${done?'done':''}" data-id="${t.id}">
    ${isTrash?'':check}
    <button class="copy" data-act="${isTrash?'preview':'open'}"><span class="subject">${safe(t.title)}</span>${extra?'<span class="extra">'+safe(extra)+'</span>':''}</button>
    ${isTrash?recovery:done?'<time>'+safe(t.clock||Dates.time(t.done))+'</time>':star}
  </article>`;
}
function group(data,kind){
  return '<div class="group">'+data.map(t=>taskRow(t,kind)).join('')+'</div>';
}
function empty(art,main,detail='',click=false){
  const tag=click?'button':'div';
  return `<${tag} class="empty ${click?'first':''}" ${click?'data-act="quick"':''}>
    ${art==='sprout'?'<img alt="" src="sprout.svg">':icon(art)}
    <strong>${main}</strong>${detail?'<span>'+detail+'</span>':''}
  </${tag}>`;
}
function listView(){
  const all=active(),open=all.filter(t=>!t.done),done=all.filter(t=>t.day===today).sort(recent);
  open.sort((a,b)=>Number(b.star)-Number(a.star)||(sort==='newest'?b.created-a.created:a.created-b.created));
  return `<header class="cover"><h1><img src="mark.svg" alt="小满清单"></h1>
    <div class="dateline">${Dates.label(today)}<span>·</span>${Dates.weekday(today)}</div>
    <div class="actions"><button data-act="search" aria-label="搜索">${icon('search')}</button><button data-act="more" aria-label="更多">${icon('more')}</button></div>
  </header>
  <section class="section">
    <div class="head"><h2>待办</h2><span class="count">${open.length}</span>
      ${open.length>1?`<button class="sort" data-act="sort">${icon('sort')}${sort==='newest'?'最新在前':'最早在前'}</button>`:''}
    </div>
    ${open.length?group(open,'open'):done.length?
      '<button class="clear-day" data-act="quick"><img src="sprout.svg" alt="">都做完了，歇一会儿吧</button>':
      empty('sprout','手头有什么事要做？','轻点下方的 ＋，随手记下来',true)}
  </section>
  ${done.length?`<section class="section today">
    <div class="head"><button data-act="expand" aria-expanded="${expanded}">今天完成<span class="count">${done.length}</span>${icon(expanded?'down':'next')}</button>
      <button class="history" data-act="history">查看日历${icon('next')}</button></div>
    ${expanded?group(done,'today'):''}
  </section>`:''}`;
}
function monthView(){
  const month=Dates.month(selected), date=Dates.parse(selected);
  const completed=active().filter(t=>t.done);
  const available=new Map();
  completed.forEach(t=>available.set(t.day,1+(available.get(t.day)||0)));
  const count=completed.filter(t=>Dates.month(t.day)===month).length;
  const history=completed.filter(t=>t.day===selected).sort(recent);
  const days=Dates.grid(selected).map(day=>{
    const n=available.get(day)||0, current=day===today,chosen=day===selected;
    const classes=[Dates.month(day)!==month?'outside':'',current?'is-today':'',chosen?'selected':''].join(' ');
    const disabled=day<'1970-01-01'||day>'9999-12-31';
    return `<button data-act="day" data-day="${day}" aria-label="${dateLabel(day)} 完成 ${n} 件" aria-pressed="${chosen}" class="${classes}" ${disabled?'disabled':''}>
      <span class="num">${Number(day.slice(-2))}</span><span class="dots">${'<i></i>'.repeat(Math.min(3,n))}</span></button>`;
  }).join('');
  return `<section class="section">
    <div class="cal-top"><h1>完成日历</h1><button class="now" data-act="today">${icon('today')}今天</button><button data-act="search" aria-label="搜索">${icon('search')}</button></div>
    <div class="monthbox">
      <div class="monthbar">
        <button data-act="pick" class="pick-month">${date.getFullYear()}年${date.getMonth()+1}月${icon('down')}</button>
        <button aria-label="上个月" data-act="prev" ${month==='1970-01'?'disabled':''}>${icon('prev')}</button>
        <button aria-label="下个月" data-act="next" ${month==='9999-12'?'disabled':''}>${icon('next')}</button>
      </div>
      <div class="week">${[...'一二三四五六日'].map(d=>'<span>'+d+'</span>').join('')}</div>
      <div class="days">${days}</div>
      <div class="footerline">本月完成 <strong>${count}</strong> 件<img src="rail.svg" alt=""></div>
    </div>
    <div class="daily">
      <div class="head"><h2>${Dates.label(selected)}</h2><span class="weekday">${Dates.weekday(selected)}</span><span class="count">${history.length}</span></div>
      ${history.length?group(history,'day'):empty('calendar',selected===today?'今天还没有完成记录':'这一天没有完成记录')}
    </div>
  </section>`;
}
function searchResults(){
  const key=query.trim().toLowerCase();
  const data=active().filter(t=>!key||[t.title,t.note].some(str=>str.toLowerCase().includes(key)));
  data.sort((a,b)=>Number(!!a.done)-Number(!!b.done)||(b.done||b.created)-(a.done||a.created));
  return `<p class="search-note">${key?'找到 '+data.length+' 项':'全部任务'}</p>`+
    (data.length?group(data,'search'):empty('search',key?'没有匹配的任务':'还没有任务',key?'试试其他关键词':''));
}
function searchView(){
  return `<div class="searchbar"><button data-act="back" aria-label="返回">${icon('prev')}</button>
    <label>${icon('search')}<input type="search" id="query" value="${safe(query)}" aria-label="搜索任务和备注" placeholder="搜索任务和备注" autocomplete="off"></label>
    </div><section class="section" id="matches">${searchResults()}</section>`;
}
function recycleView(){
  const data=tasks.filter(t=>t.deleted).sort((a,b)=>b.deleted-a.deleted);
  return `<div class="searchbar"><button data-act="back" aria-label="返回">${icon('prev')}</button><h2>回收站</h2></div>
    <section class="section recycle">${data.length?group(data,'trash'):empty('bin','回收站是空的','删除的任务可以在这里找回。')}</section>`;
}
function render(scroll=content.scrollTop,highlight=''){
  content.innerHTML=({list:listView,calendar:monthView,search:searchView,trash:recycleView})[screen]();
  $('dock').hidden=screen==='search'||screen==='trash';
  ['list','calendar'].forEach(name=>control(name).setAttribute('aria-current',screen===name?'page':'false'));
  content.scrollTop=scroll;
  const row=highlight&&content.querySelector('[data-id="'+highlight+'"]');
  if(row)row.classList.add('fresh');
}
function navigate(next){
  if(next==='search'||next==='trash'){
    returnPage=screen;scrollBefore=content.scrollTop;query='';
  }
  if(next==='calendar'&&screen==='list')selected=today;
  screen=next;render(0);
  if(next==='search')$('query').focus();
}
window.refreshToday=()=>{
  const d=dateNow();
  if(d!==today){
    if(selected===today)selected=d;
    today=d;
    if(loaded&&(screen==='calendar'||screen==='list'))render();
  }
};
function popupHead(heading){
  return `<div class="panel-head"><h2 id="panelTitle">${heading}</h2><button class="dismiss" data-act="close" aria-label="关闭">${icon('close')}</button></div>`;
}
function showPanel(kind,heading='',html=''){
  hideToast();overlay=kind;
  if(kind!=='edit')document.activeElement.blur();
  $('app').setAttribute('inert','');
  $('shade').hidden=false;
  $('editor').hidden=kind!=='edit';
  $('popup').hidden=kind==='edit';
  $('panel').setAttribute('aria-labelledby',kind==='edit'?'editHeading':'panelTitle');
  $('popup').innerHTML=kind==='edit'?'':popupHead(heading)+html;
  $('panel').scrollTop=0;
}
function dismiss(){
  document.activeElement.blur();
  $('shade').hidden=true;$('editor').hidden=true;$('popup').innerHTML='';
  $('app').removeAttribute('inert');overlay='';
}
function option(action,symbol,label,extra=''){
  return `<button class="action" data-act="${action}">${icon(symbol)}${label}<span class="right">${extra}</span></button>`;
}
function confirmBox(name,heading,description,command,label){
  showPanel(name,heading,`<p class="hint">${safe(description)}</p>
    <div class="choices"><button data-act="close">取消</button><button class="primary danger" data-act="${command}">${label}</button></div>`);
}
function chooseMonth(){
  const counts=Array(12).fill(0);
  active().forEach(t=>{if(t.done&&t.day.startsWith(year+'-'))counts[Number(t.day.slice(5,7))-1]++});
  showPanel('picker','选择月份',`<div class="year align">
    <button data-act="prevYear" aria-label="上一年" ${year===1970?'disabled':''}>${icon('prev')}</button><h2>${year}年</h2>
    <button data-act="nextYear" aria-label="下一年" ${year===9999?'disabled':''}>${icon('next')}</button></div>
    <div class="month-grid">${counts.map((n,i)=>`<button data-act="month" data-month="${i+1}" class="${Dates.month(selected)===year+'-'+Dates.two(i+1)?'chosen':''}">${i+1}月${n?'<small>完成 '+n+' 件</small>':''}</button>`).join('')}</div>`);
}
function draftOf(task){
  return task?{id:task.id,title:task.title,note:task.note,star:task.star}:{id:'',title:'',note:'',star:false};
}
function newId(){
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
}
function resizeTitle(){
  title.style.height='auto';
  title.style.height=title.scrollHeight+'px';
}
function updateEditor(){
  const starred=editor.star;
  control('editStar').classList.toggle('marked',starred);
  control('editStar').setAttribute('aria-pressed',String(starred));
  control('save').disabled=!title.value.trim();
  control('note').setAttribute('aria-expanded',String(!note.hidden));
  resizeTitle();
}
function begin(task=null,draft=null){
  editor=draft||draftOf(task);
  initial=JSON.stringify(draftOf(task));
  persisted=draft?JSON.stringify(draft):'';
  composing=false;
  $('editHeading').textContent=task?'编辑任务':'新增待办';
  title.value=editor.title;note.value=editor.note;note.hidden=!editor.note;
  control('trash').hidden=!task;
  control('save').textContent=task?'保存':'添加';
  $('meta').textContent=draft?'已恢复上次草稿':task?
    (task.done?'完成于 '+dateLabel(task.day)+' '+(task.clock||Dates.time(task.done)):dateLabel(Dates.key(new Date(task.created)))+' 记录'):
    '按回车添加并继续记下一件';
  showPanel('edit');updateEditor();
  title.focus();title.setSelectionRange(title.value.length,title.value.length);
}
function syncDraft(){
  if(!editor)return;
  editor.title=title.value;editor.note=note.value;
  const raw=JSON.stringify(editor);
  if(raw===initial){
    if(persisted)api('discard');
    persisted='';
  }else if(raw!==persisted){
    api('draft',editor);persisted=raw;
  }
}
window.flushDraft=()=>guard(syncDraft);
function closeEditor(){
  editor=null;initial=null;persisted='';composing=false;
  dismiss();title.value='';note.value='';
}
function abortEditor(){
  api('discard');closeEditor();
}
function save(again=false){
  if(!editor)return;
  const text=title.value.trim();
  if(!text){title.focus();return toast('先写下要做的事')}
  const old=find(editor.id),now=Date.now();
  const task={...(old||{id:newId(),created:now,done:0,day:'',clock:'',deleted:0}),
    title:text,note:note.value.trim(),star:editor.star,updated:now};
  persist(task,'save');
  window.refreshToday();
  if(!old)screen='list';
  render(old?content.scrollTop:0,task.id);
  if(again&&!old){
    begin();
    $('meta').textContent='已添加，继续记下一件';
  }else{
    closeEditor();
    if(!old)toast('已添加到待办');
  }
}
function closePanel(){
  if(overlay==='edit'){
    syncDraft();
    if(persisted&&(editor.id||editor.title.trim()||editor.note.trim())){
      return confirmBox('discard','放弃这次编辑？','继续编辑可保留刚才输入的内容。','discard','放弃编辑');
    }
    return abortEditor();
  }
  if(editor){
    showPanel('edit');updateEditor();title.focus();
  }else dismiss();
}
function toggle(t){
  const updated=Dates.toggle(t,Date.now());
  persist(updated);
  if(updated.done)expanded=true;
  window.refreshToday();render(content.scrollTop,t.id);
  toast(updated.done?'已完成，记入'+(updated.day===today?'今天':dateLabel(updated.day)):'已放回待办',()=>{
    const latest=find(t.id);
    if(!latest||latest.deleted||latest.done!==updated.done)return;
    persist({...latest,day:t.day,clock:t.clock||'',done:t.done,updated:Date.now()});
    render(content.scrollTop,t.id);
    toast(t.done?'已恢复原完成记录':'已撤销完成');
  });
}
function back(){
  if(overlay){closePanel();return true}
  if(screen==='search'||screen==='trash'){screen=returnPage;render(scrollBefore);return true}
  if(screen==='calendar'){navigate('list');return true}
  return false;
}
window.appBack=()=>guard(back);
function act(button){
  const op=button.dataset.act;
  if(!loaded&&op!=='retry')return;
  if(op==='undo'){
    const fn=undoFn;hideToast();if(fn)fn();return;
  }
  hideToast();
  const row=button.closest('[data-id]'),t=row?find(row.dataset.id):null;
  switch(op){
    case 'retry':return init();
    case 'list': case 'calendar': case 'search':return navigate(op);
    case 'quick':case 'add':return begin();
    case 'open':return begin(t);
    case 'save':return save();
    case 'close':return closePanel();
    case 'back':return back();
    case 'discard':return abortEditor();
    case 'note':
      note.hidden=false;updateEditor();note.focus();return;
    case 'editStar':
      editor.star=!editor.star;updateEditor();return syncDraft();
    case 'star':
      persist({...t,star:!t.star,updated:Date.now()});
      return render(content.scrollTop,t.id);
    case 'sort':
      sort=sort==='newest'?'oldest':'newest';
      return render();
    case 'toggle':return toggle(t);
    case 'history':selected=today;return navigate('calendar');
    case 'expand':expanded=!expanded;return render();
    case 'day':selected=button.dataset.day;return render();
    case 'today':selected=dateNow();return render(0);
    case 'prev':case 'next':
      selected=Dates.shift(selected,op==='next'?1:-1);return render(0);
    case 'pick':year=Dates.parse(selected).getFullYear();return chooseMonth();
    case 'prevYear':case 'nextYear':year+=op==='nextYear'?1:-1;return chooseMonth();
    case 'month':{
      const month=year+'-'+Dates.two(Number(button.dataset.month));
      selected=month===Dates.month(today)?today:month+'-01';
      dismiss();return render(0);
    }
    case 'more':
      return showPanel('menu','小满清单',
        option('recycle','bin','回收站',tasks.filter(t=>t.deleted).length+' 项')+
        option('export','export','导出备份')+option('import','import','导入备份')+
        '<p class="hint">清单只保存在本机，备份包含回收站里的任务。换机或卸载前，记得先导出。</p>');
    case 'export':dismiss();return api('export');
    case 'import':
      return showPanel('import','导入清单','<p class="hint">选择小满清单导出的 JSON 备份。仅添加本机没有的任务，已有记录会保留。</p><button class="primary" data-act="pickFile">选择文件</button>');
    case 'pickFile':dismiss();return api('import');
    case 'recycle':dismiss();return navigate('trash');
    case 'trash':
      return confirmBox('trash','移到回收站？','可从首页右上角的回收站恢复原任务。','confirmTrash','移到回收站');
    case 'confirmTrash':{
      const old=find(editor.id);
      persist({...old,deleted:Date.now()},'save');
      closeEditor();render();
      return toast('已移到回收站',()=>{persist(old);render(content.scrollTop,old.id)});
    }
    case 'preview':
      return showPanel('preview','已删除的任务','<p class="hint">'+safe(t.title+'\n'+t.note)+'</p>');
    case 'restore':
      persist({...t,deleted:0});render();return toast(t.done?'已恢复到'+dateLabel(t.day):'已恢复到待办');
    case 'purge':
      confirming=t.id;
      return confirmBox('purge','永久删除这项任务？',t.title+'\n删除后无法恢复。','confirmPurge','永久删除');
    case 'confirmPurge':
      api('purge',{id:confirming});tasks=tasks.filter(x=>x.id!==confirming);
      dismiss();render();return toast('已永久删除');
  }
}
document.querySelectorAll('[data-icon]').forEach(el=>{el.innerHTML=icon(el.dataset.icon)});
document.addEventListener('click',event=>guard(()=>{
  if(event.target===$('shade'))return closePanel();
  const button=event.target.closest('[data-act]');
  if(button&&!button.disabled)act(button);
}));
document.addEventListener('input',event=>guard(()=>{
  if(event.target.id==='query'){
    query=event.target.value;
    $('matches').innerHTML=searchResults();
    content.scrollTop=0;
  }else if(editor&&(event.target===title||event.target===note)){
    updateEditor();
    syncDraft();
  }
}));
title.addEventListener('compositionstart',()=>{composing=true});
title.addEventListener('compositionend',()=>{composing=false;window.flushDraft()});
function quickSave(event){
  if(event.isComposing||composing||event.keyCode===229)return;
  event.preventDefault();
  if(!event.repeat&&title.value.trim())guard(()=>save(true));
}
title.addEventListener('keydown',event=>{
  if(event.key==='Enter')quickSave(event);
});
title.addEventListener('beforeinput',event=>{
  if(event.inputType==='insertLineBreak'||event.inputType==='insertParagraph')quickSave(event);
});
document.addEventListener('visibilitychange',()=>document.hidden?window.flushDraft():window.refreshToday());
window.addEventListener('resize',()=>{if(overlay==='edit')resizeTitle()});
setInterval(()=>{if(!document.hidden)window.refreshToday()},15000);
window.backupResult=(message,changed)=>guard(()=>{
  if(changed){
    tasks=api('load').tasks;
    render();
  }
  toast(message);
});
function init(){
  try{
    const state=api('load');
    tasks=state.tasks;
    loaded=true;
    render(0);
    if(state.draft)begin(find(state.draft.id)||null,state.draft);
  }catch(err){
    loaded=false;
    $('dock').hidden=true;
    content.innerHTML='<section class="section">'+empty('sprout','暂时无法读取清单','请稍后重试。如有备份，请保留原文件。')+
      '<button class="primary" data-act="retry">重试</button></section>';
  }
}
init();
