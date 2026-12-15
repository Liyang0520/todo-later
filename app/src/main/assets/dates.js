'use strict';
// A completion belongs to the local calendar day on which the checkmark was tapped.
// Never infer that day from an old timestamp in the device's current time zone.
const Dates = (() => {
  const two = n => String(n).padStart(2, '0');
  const key = d => [String(d.getFullYear()).padStart(4,'0'),two(d.getMonth()+1),two(d.getDate())].join('-');
  const time = t => { const d = new Date(t); return two(d.getHours())+':'+two(d.getMinutes()); };
  function parse(s) {
    const [y,m,d] = s.split('-').map(Number);
    return new Date(y,m-1,d,12);
  }
  function label(s, year=false) {
    const date = parse(s);
    return (year?date.getFullYear()+'年':'')+(date.getMonth()+1)+'月'+date.getDate()+'日';
  }
  const weekday = s => '星期'+'日一二三四五六'[parse(s).getDay()];
  const month = s => s.slice(0,7);
  function shift(s, by) {
    const d=parse(s), target = new Date(d.getFullYear(),d.getMonth()+by,1,12);
    const last = new Date(target.getFullYear(),target.getMonth()+1,0,12).getDate();
    target.setDate(Math.min(d.getDate(),last));
    return key(target);
  }
  function grid(s) {
    const first=parse(month(s)+'-01'), year=first.getFullYear(), m=first.getMonth();
    const start=(first.getDay()+6)%7;
    const last=new Date(year,m+1,0,12).getDate();
    const cells=Math.ceil((start+last)/7)*7;
    return Array.from({length:cells},(_,i)=>key(new Date(year,m,i+1-start,12)));
  }
  function toggle(task, now) {
    return {...task,updated:now,done:task.done?0:now,day:task.done?'':key(new Date(now)),clock:task.done?'':time(now)};
  }
  return {key, time, parse, label, weekday, month, shift, grid, toggle, two};
})();
if(typeof module!=='undefined')module.exports=Dates;
