/* MTC Journal v12 (gym tracker for players with config.mode = "gym")
   One app for every player. Each player opens their own link (…/?p=CODE).
   Their questions come from Supabase, so Jake and Nate can have different journals.
   Pages: Today (journal), Homework (from Bendix: task, video, questions), Archive (journal + homework folders).
   Entries are saved to Supabase (Bendix can read them) and cached on the phone. */
(function(){
'use strict';
const CFG = window.JOURNAL || {};
const app = document.getElementById('app');
const nav = document.getElementById('nav');

/* ---------- helpers ---------- */
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2, '0');
const dkey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const today = () => dkey(new Date());
const parse = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (k, n) => { const d = parse(k); d.setDate(d.getDate() + n); return dkey(d); };
const fmt = k => parse(k).toLocaleDateString('en-US', {weekday:'short', month:'short', day:'numeric'});
const fmtTs = ts => ts ? fmt(dkey(new Date(ts))) : '';
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
const ls = {
  get(k, d){ try{ const v = localStorage.getItem('mtcj-' + k); return v == null ? d : JSON.parse(v); }catch(e){ return d; } },
  set(k, v){ try{ localStorage.setItem('mtcj-' + k, JSON.stringify(v)); }catch(e){} },
  del(k){ try{ localStorage.removeItem('mtcj-' + k); }catch(e){} }
};
const toastEl = document.getElementById('toast');
function toast(m){ toastEl.textContent = m; toastEl.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => toastEl.hidden = true, 3200); }
const hourLabel = h => { h = Number(h); const ap = h >= 12 ? 'pm' : 'am'; const x = h % 12 || 12; return x + ' ' + ap; };

/* ---------- player code ---------- */
const urlCode = new URLSearchParams(location.search).get('p');
if(urlCode) ls.set('code', urlCode.trim());
const CODE = (urlCode || ls.get('code', '') || '').trim();

/* ---------- API (Supabase RPC) ---------- */
async function rpc(fn, body){
  const headers = {'apikey': CFG.supabaseKey, 'Content-Type': 'application/json'};
  if(String(CFG.supabaseKey || '').indexOf('eyJ') === 0) headers.Authorization = 'Bearer ' + CFG.supabaseKey;
  const r = await fetch(CFG.supabaseUrl + '/rest/v1/rpc/' + fn, {method: 'POST', headers, body: JSON.stringify(body || {})});
  const txt = await r.text();
  let data = null, html = false; try{ data = txt ? JSON.parse(txt) : null; }catch(e){ html = true; }
  if(!r.ok || html){
    const err = new Error((data && data.message) || ('HTTP ' + r.status)); err.status = r.status;
    // server: our database really said no (its errors carry a code). Anything else came from the network in between
    // (WiFi filter, VPN, outage), so the answers are kept on the phone and sent again later.
    err.server = !!(data && data.code); throw err;
  }
  return data;
}

/* ---------- state ---------- */
let player = ls.get('player-' + CODE, null);       // {name, reminder_hour, config}
let entries = ls.get('entries-' + CODE, []);       // [{id, date, answers:[{id,q,v}], created_at}]
let queue = ls.get('queue-' + CODE, []);           // entries saved offline, not yet sent
let draft = ls.get('draft-' + CODE, {});           // journal draft {qid: value, _date, _edit}
let homework = ls.get('homework-' + CODE, []);     // [{id, title, body, video, questions, due, created_at, answer:{answers, created_at, updated_at}|null}]
let hwDrafts = ls.get('hwdrafts-' + CODE, {});     // {homeworkId: {qid: value}}
let hwQueue = ls.get('hwqueue-' + CODE, {});       // homework handed in but not sent yet: {homeworkId: {answers, draft}}
let online = true;
const Q = () => (player && player.config && player.config.questions) || [];

/* The form on screen: the journal or one homework. Every question helper works on it. */
const journalForm = {kind: 'journal', get qs(){ return Q(); }, get d(){ return draft; }};
let form = journalForm;
function hwForm(h){
  if(!hwDrafts[h.id]){
    hwDrafts[h.id] = {};
    if(h.answer) (h.answer.answers || []).forEach(a => { hwDrafts[h.id][a.id] = a.v; });   // editing a finished homework
  }
  return {kind: 'hw', h, qs: h.questions || [], d: hwDrafts[h.id]};
}

// a question with show:{q, is} only appears when question q has the answer `is` (e.g. match questions)
// chains work too: a follow-up of a hidden question stays hidden (frustration follow-ups only on practice days)
// show can be a list of conditions (all must hold); the same id may appear twice (practice copy + match copy)
const conds = q => !q.show ? [] : Array.isArray(q.show) ? q.show : [q.show];
// a condition is {q, is} (exact answer) or {q, max} (a number at or below max, e.g. frustration 5 or lower)
const hit = (c, v) => c.max != null ? typeof v === 'number' && v <= c.max : v === c.is;
const visible = q => conds(q).every(c => hit(c, form.d[c.q]) && form.qs.filter(x => x.id === c.q).some(visible));
const VQ = () => form.qs.filter(visible);
// a balance question with score:true counts as points: the middle is 10, every step away takes one off
const scoreOf = (q, v) => q && q.type === 'balance' && typeof v === 'number' ? 10 - Math.abs(v) : v;
// type "average": the mean of the listed questions that are answered, one decimal
const avgOf = q => { const v = (q.of || []).map(id => scoreOf(form.qs.find(x => x.id === id), form.d[id])).filter(x => typeof x === 'number'); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10 : null; };
const valueOf = q => q.type === 'average' ? avgOf(q) : form.d[q.id];
// headline: one question id, or a list (e.g. present for practice, standards for match)
const HL = () => { const h = (player && player.config || {}).headline; return Array.isArray(h) ? h : h ? [h] : []; };
const allEntries = () => queue.map(e => Object.assign({pending: true}, e)).concat(entries)
  .sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : String(b.created_at || '').localeCompare(String(a.created_at || '')));
const openHw = () => homework.filter(h => !h.answer);
const doneHw = () => homework.filter(h => h.answer).sort((a, b) => String(b.answer.created_at).localeCompare(String(a.answer.created_at)));

function saveDraft(){
  if(form.kind === 'hw') ls.set('hwdrafts-' + CODE, hwDrafts); else ls.set('draft-' + CODE, draft);
  updateSave();
}
// questions still to answer (blank text counts as unanswered; the calculated average never does)
const missingQs = () => VQ().filter(q => q.required && q.type !== 'average' &&
  (form.d[q.id] == null || (typeof form.d[q.id] === 'string' && !form.d[q.id].trim())));
const leftText = n => n + (n === 1 ? ' question left' : ' questions left');
function saveBtn(label){
  const n = missingQs().length;
  return `<button class="btn pri wide${n ? ' locked' : ''}" data-save data-label="${esc(label)}">${n ? leftText(n) : esc(label)}</button>`;
}
// Save stays gray ("3 questions left") until every question is answered
function updateSave(){
  const b = document.querySelector('[data-save]'); if(!b || b.disabled) return;
  const n = missingQs().length;
  b.classList.toggle('locked', n > 0); b.textContent = n ? leftText(n) : b.dataset.label;
}
// leave edit mode and bring back the new entry he was writing before (if any)
function endEdit(){ draft = ls.get('draft-new-' + CODE, {}) || {}; ls.del('draft-new-' + CODE); ls.set('draft-' + CODE, draft); }

async function load(){
  try{
    const res = await rpc('journal_get', {p_code: CODE});
    // a plan edited offline stays (it is sent again below)
    const localGym = ls.get('planq-' + CODE, false) && player && player.config && player.config.gym;
    player = res.player; entries = res.entries || []; homework = res.homework || []; online = true;
    if(localGym && player.config){ player.config.gym = localGym; rpc('journal_gym_plan_save', {p_code: CODE, p_gym: localGym}).then(() => ls.del('planq-' + CODE)).catch(() => {}); }
    ls.set('player-' + CODE, player); ls.set('entries-' + CODE, entries); ls.set('homework-' + CODE, homework);
  }catch(e){
    online = false;
    if(e.server && /player not found/i.test(e.message)){ player = null; ls.del('player-' + CODE); }
  }
}
const keptText = err => (err.status ? 'The network blocked it (' + err.message + ').' : 'No internet.') + ' Saved on this phone, it gets sent later.';
let flushing = false;
async function flushQueue(){
  if(flushing || !CODE || (!queue.length && !Object.keys(hwQueue).length)) return;
  flushing = true;
  const sent = []; let hw = 0;
  for(const e of queue.slice()){
    try{ await rpc('journal_save', {p_code: CODE, p_id: e.id, p_date: e.date, p_answers: e.answers}); sent.push(e.id); }catch(err){}
  }
  for(const id of Object.keys(hwQueue)){
    const item = hwQueue[id];
    try{
      await rpc('journal_homework_submit', {p_code: CODE, p_homework: id, p_answers: item.answers}); hw++;
      if(hwQueue[id] === item) delete hwQueue[id];
      if(JSON.stringify(hwDrafts[id] || {}) === item.draft){ delete hwDrafts[id]; ls.set('hwdrafts-' + CODE, hwDrafts); }   // changed since? keep his edits
    }catch(err){ if(err.server && /homework not found/i.test(err.message)) delete hwQueue[id]; }   // Bendix removed it: stop trying
  }
  queue = queue.filter(e => !sent.includes(e.id)); ls.set('queue-' + CODE, queue); ls.set('hwqueue-' + CODE, hwQueue);
  flushing = false;
  if(sent.length || hw){
    await load(); route();
    toast(hw && !sent.length ? 'Your homework was sent.' : hw ? 'Your saved entries and homework were sent.' : sent.length === 1 ? 'Your offline entry was sent.' : sent.length + ' offline entries were sent.');
  }
}

/* ---------- derived ---------- */
function streak(){
  const D = new Set(allEntries().map(e => e.date)); let n = 0, k = today();
  if(!D.has(k)) k = addDays(k, -1);
  while(D.has(k)){ n++; k = addDays(k, -1); }
  return n;
}
const scaleText = (q, v) => { const s = (q.scale || []).slice().sort((a, b) => b[0] - a[0]).find(x => v >= x[0]); return s ? s[1] : ''; };
// balance slider: -5 (too loose) … 0 (in the middle) … +5 (too tight); q.range makes it longer, q.score shows points
const balText = (q, v) => { const bit = Math.abs(v) <= (q.range || 5) * .4;
  return (q.score ? scoreOf(q, v) + '/10 · ' : '') + (v === 0 ? 'In the middle' : v < 0 ? (bit ? 'A bit too loose' : 'Too loose, unfocused') : (bit ? 'A bit too tight' : 'Too tight, tense')); };
// scale colors: red at the low end, green at 10
const hue = (i, min) => Math.round(120 * (i - min) / (10 - min));
const valueText = (q, v) => {
  if(v == null || v === '') return '';
  if(q.type === 'balance') return typeof v === 'number' ? balText(q, v) + ' (' + (v > 0 ? '+' : '') + v + ')' : String(v);
  if(q.type === 'yesno') return v === true ? 'Yes' : v === false ? 'No' : String(v);
  if(q.type === 'scale' || q.type === 'average') return v + '/10';
  if(q.type === 'number') return v + (q.unit ? ' ' + q.unit : '');
  return String(v);
};
const answersList = (A, qs, skip) => {
  const qOf = id => qs.find(q => q.id === id) || {type: typeof (A.find(a => a.id === id) || {}).v === 'boolean' ? 'yesno' : 'text'};
  return `<dl>${A.filter(a => a !== skip && a.v != null && a.v !== '').map(a => `<dt>${esc(a.q)}</dt><dd>${esc(valueText(qOf(a.id), a.v))}</dd>`).join('')}</dl>`;
};
const ytId = url => { const m = String(url || '').match(/(?:youtu\.be\/|[?&]v=|embed\/|shorts\/|live\/)([\w-]{11})/); return m ? m[1] : null; };

/* ---------- views ---------- */
function viewNoCode(){
  nav.hidden = true;
  return `<div class="head"><h1>Your journal</h1><p>Open the personal link Bendix sent you. It looks like this: <span style="white-space:nowrap">…/mtc-journal/?p=…</span></p></div>`;
}
function viewUnknown(){
  nav.hidden = true;
  return `<div class="head"><h1>That link didn’t work.</h1><p>${online ? 'Ask Bendix to send you your journal link again.' : 'You seem to be offline. Connect to the internet and open the app again.'}</p></div>`;
}

function inputFor(q){
  const v = form.d[q.id];
  const opt = q.required ? '' : ' <span class="opt">(optional)</span>';
  // task: this week's task in a box under the question (changes every week in the config)
  const help = (q.help ? `<span class="help">${esc(q.help)}</span>` : '') + (q.task ? `<div class="wtask"><b>This week’s task</b>${esc(q.task)}</div>` : '');
  if(q.type === 'average'){
    const a = avgOf(q);
    return `<div class="q avg"><span><span class="lbl">${esc(q.label)}</span>${help}</span>
      <span class="avgval" id="avg-${esc(q.id)}">${a == null ? '–' : a + '<small>/10</small>'}</span></div>`;
  }
  if(q.type === 'choice' || q.type === 'yesno'){
    const opts = q.type === 'yesno' ? [['Yes', true], ['No', false]] : (q.options || []).map(o => [o, o]);
    return `<div class="q" role="group" aria-label="${esc(q.label)}"><span class="lbl">${esc(q.label)}${opt}</span>${help}
      <div class="seg">${opts.map(([label, val]) => `<button type="button" data-q="${esc(q.id)}" data-val='${esc(JSON.stringify(val))}' aria-pressed="${v === val}">${esc(label)}</button>`).join('')}</div></div>`;
  }
  if(q.type === 'balance'){
    const ends = q.ends || ['Too loose, unfocused', 'In the middle', 'Too tight, tense'], set = typeof v === 'number';
    return `<div class="q"><span class="lbl">${esc(q.label)}${opt}</span>${help}
      <input type="range" class="bal${set ? '' : ' unset'}" min="-${q.range || 5}" max="${q.range || 5}" step="1" value="${set ? v : 0}" data-bal="${esc(q.id)}" aria-label="${esc(q.label)}">
      <div class="ends three"><span>${esc(ends[0])}</span><span>${esc(ends[1])}</span><span>${esc(ends[2])}</span></div>
      <div class="sdesc" id="desc-${esc(q.id)}">${set ? esc(balText(q, v)) : 'Move the dot to where you were'}</div>
      <button type="button" class="linkbtn" data-clear="${esc(q.id)}"${set ? '' : ' hidden'}>Clear</button></div>`;
  }
  if(q.type === 'scale'){
    const min = q.min == null ? 0 : q.min, ends = q.ends || [String(min), '10'];
    return `<div class="q" role="group" aria-label="${esc(q.label)}"><span class="lbl">${esc(q.label)}${opt}</span>${help}
      <div class="scale" style="grid-template-columns:repeat(${11 - min},1fr)">${Array.from({length: 11 - min}, (_, k) => { const i = k + min; return `<button type="button" data-q="${esc(q.id)}" data-val="${i}" aria-pressed="${v === i}" style="--h:${hue(i, min)}">${i}</button>`; }).join('')}</div>
      <div class="ends"><span>${esc(ends[0])}</span><span>${esc(ends[1])}</span></div>
      <div class="sdesc" id="desc-${esc(q.id)}">${v == null ? '' : esc(scaleText(q, v))}</div></div>`;
  }
  if(q.type === 'number'){
    return `<label class="q"><span class="lbl">${esc(q.label)}${opt}</span>${help}
      <span class="row"><input class="field num" type="number" inputmode="decimal" step="any" data-in="${esc(q.id)}" value="${v == null ? '' : esc(v)}" placeholder="${esc(q.placeholder || '')}">${q.unit ? `<span class="mute" style="margin-top:10px">${esc(q.unit)}</span>` : ''}</span></label>`;
  }
  return `<label class="q"><span class="lbl">${esc(q.label)}${opt}</span>${help}
    <textarea class="line" data-in="${esc(q.id)}" rows="${q.rows || 3}" placeholder="${esc(q.placeholder || 'Write a few sentences')}">${esc(v || '')}</textarea></label>`;
}

function reminderCard(){
  const h = hourLabel(player.reminder_hour == null ? 20 : player.reminder_hour);
  const standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const hasPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if(ls.get('remind-on-' + CODE, false) && hasPush && Notification.permission === 'granted'){
    return `<div class="card remind"><div><b>Reminder is on</b><p>Every evening at ${esc(h)}, only if you haven’t written yet.</p></div><button class="btn sm" data-test-push>Send a test</button></div>`;
  }
  if(ios && !standalone){
    return `<div class="card"><b>Put the journal on your home screen</b><p class="mute" style="margin:4px 0 0;font-size:14px">In Safari, tap Share, then “Add to Home Screen”. Open Journal from your home screen and you can turn on the ${esc(h)} reminder.</p></div>`;
  }
  if(!hasPush) return '';
  if(Notification.permission === 'denied'){
    return `<div class="card"><b>Reminders are blocked</b><p class="mute" style="margin:4px 0 0;font-size:14px">Turn notifications on for this app in your phone’s settings, then come back here.</p></div>`;
  }
  return `<div class="card remind"><div><b>Never forget your journal</b><p>Get a reminder at ${esc(h)} on days you haven’t written yet.</p></div><button class="btn pri sm" data-enable-push>Turn on reminder</button></div>`;
}

// small banner on Today when there is homework waiting
function hwBanner(){
  const open = openHw(); if(!open.length) return '';
  const h = open[open.length - 1];   // the oldest open one first
  return `<a class="card hwnote" href="#hw/${esc(h.id)}"><span><b>Homework: ${esc(h.title)}</b>
    <span class="mute">${h.due ? 'Due ' + esc(fmt(h.due)) : 'From Bendix'}${open.length > 1 ? ' · ' + open.length + ' open' : ''}</span></span><span class="go" aria-hidden="true">›</span></a>`;
}

function viewEdit(){
  const t = today(), date = draft._date || t;
  return `<div class="head"><h1>Edit entry</h1><p>Change what you want, then save.</p></div>
    <div class="card">
      <div class="date"><span class="mute">Date</span><input type="date" id="j-date" value="${esc(date)}" max="${t}"></div>
      ${VQ().map(inputFor).join('')}
      ${saveBtn('Save changes')}
      <button class="btn wide" data-cancel-edit style="margin-top:10px">Cancel</button>
    </div>`;
}

function viewToday(){
  if(draft._edit) return viewEdit();
  const C = player.config || {}, t = today(), date = draft._date || t;
  const writtenToday = allEntries().some(e => e.date === t), s = streak();
  return `<div class="head"><h1>${esc(C.title || 'Today’s journal')}</h1>
      <p>${esc(C.intro || 'Two minutes, right after practice or a match.')}</p>
      ${s ? `<span class="streak"><b>${s}</b> ${s === 1 ? 'day' : 'days in a row'}</span>` : ''}
      ${writtenToday ? `<div class="donebox">You’ve written today. Nice work. Had another practice or match? Add another entry below.</div>` : ''}
    </div>
    ${hwBanner()}
    ${reminderCard()}
    <div class="card">
      <div class="date"><span class="mute">Date</span><input type="date" id="j-date" value="${esc(date)}" max="${t}"></div>
      ${VQ().map(inputFor).join('')}
      ${saveBtn('Save entry')}
    </div>
    ${!online ? '<p class="mute" style="font-size:14px">You’re offline. Your entry is saved on this phone and sent when you’re back online.</p>' : ''}`;
}

/* ---------- homework ---------- */
function hwCard(h){
  const n = (h.questions || []).length, late = h.due && h.due < today();
  return `<a class="card hwcard" href="#hw/${esc(h.id)}">
    <span class="hwtop">${h.due ? `<span class="due${late ? ' late' : ''}">Due ${esc(fmt(h.due))}</span>` : '<span class="due">From Bendix</span>'}${h.video ? '<span class="tag">Video</span>' : ''}</span>
    <b>${esc(h.title)}</b>
    <span class="mute">${n} ${n === 1 ? 'question' : 'questions'}</span><span class="go" aria-hidden="true">›</span></a>`;
}
function viewHomework(){
  const open = openHw(), done = doneHw().length;
  return `<div class="head"><h1>Homework</h1><p>${open.length ? 'From Bendix. Open one, do the task, answer the questions, hand it in.' : 'No homework right now. Nice.'}</p></div>
    ${open.map(hwCard).join('')}
    ${done ? `<p class="mute" style="font-size:14px;margin-top:18px">${done} finished ${done === 1 ? 'homework is' : 'homeworks are'} in the <a href="#past/hw">Archive</a>.</p>` : ''}`;
}
function viewHwDetail(h){
  const vid = ytId(h.video), back = h.answer ? '#past/hw' : '#homework';
  return `<a class="back" href="${back}">‹ ${h.answer ? 'Archive' : 'Homework'}</a>
    <div class="head"><h1>${esc(h.title)}</h1>
      ${h.due ? `<p>Due ${esc(fmt(h.due))}</p>` : ''}
      ${h.answer ? `<div class="donebox">Handed in ${esc(fmtTs(h.answer.created_at))}. You can change your answers below.</div>` : ''}
      ${hwQueue[h.id] ? '<p class="pending">Not sent yet. Your answers are saved on this phone and go out by themselves once the connection works.</p>' : ''}
    </div>
    ${h.body ? `<div class="card task">${esc(h.body)}</div>` : ''}
    ${h.video ? `<div class="card vid">${vid ? `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${esc(vid)}?rel=0&playsinline=1" title="${esc(h.title)}" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe></div>` : ''}
      <a class="btn sm" href="${esc(h.video)}" target="_blank" rel="noopener">Open the video${vid ? ' in YouTube' : ''}</a></div>` : ''}
    ${(h.questions || []).length ? `<div class="card">${VQ().map(inputFor).join('')}${saveBtn(h.answer ? 'Save changes' : 'Hand in homework')}</div>` : ''}`;
}

/* ---------- archive ---------- */
function chartFor(list, hid){
  const hq = Q().find(q => q.id === hid); if(!hq) return '';
  const pts = list.map(e => ({e, v: ((e.answers || []).find(a => a.id === hid) || {}).v})).filter(p => typeof p.v === 'number').slice(0, 20).reverse();
  if(pts.length < 2) return '';
  const W = 600, H = 150, P = 24, X = i => P + i * (W - 2 * P) / (pts.length - 1), Y = v => H - 20 - (v / 10) * (H - 36);
  return `<div class="card chart"><b>${esc(hq.short || hq.label)}</b>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Your last ${pts.length} ratings">
      ${[0, 5, 10].map(v => `<line x1="${P}" x2="${W - P}" y1="${Y(v)}" y2="${Y(v)}" stroke="rgba(255,255,255,.14)"/><text x="${P - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="12" fill="#A6B1C8">${v}</text>`).join('')}
      <polyline points="${pts.map((p, i) => X(i).toFixed(1) + ',' + Y(p.v).toFixed(1)).join(' ')}" fill="none" stroke="#7FAEF7" stroke-width="2.4" stroke-linejoin="round"/>
      ${pts.map((p, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="4" fill="#7FAEF7"><title>${esc(fmt(p.e.date))}: ${p.v}/10</title></circle>`).join('')}
    </svg><div class="mute" style="font-size:13px">Your last ${pts.length} entries</div></div>`;
}
function folders(cur){
  const nJ = allEntries().length, nH = doneHw().length;
  return `<div class="seg folders" role="tablist">
    <a role="tab" href="#past" aria-selected="${cur === 'journal'}">${isGym() ? 'Workouts' : 'Journal'} <small>${nJ}</small></a>
    <a role="tab" href="#past/hw" aria-selected="${cur === 'hw'}">Homework <small>${nH}</small></a></div>`;
}
function viewPast(){
  const list = allEntries(), hl = HL();
  const head = `<div class="head"><h1>Archive</h1></div>${folders('journal')}`;
  if(!list.length) return head + `<p class="mute">Your journal entries will show up here after you save the first one.</p>`;
  return head + hl.map(h => chartFor(list, h)).join('') + list.map(e => {
    const A = e.answers || [], top = hl.map(h => A.find(a => a.id === h)).find(Boolean);
    return `<article class="entry"><div class="h"><span><b>${esc(fmt(e.date))}</b>${e.pending ? ' <span class="pending">· not sent yet</span>' : ''}</span>
      ${top && typeof top.v === 'number' ? `<span class="score">${top.v}<small>/10</small></span>` : ''}</div>
      ${answersList(A, Q(), top)}
      ${e.pending ? '' : `<div class="acts"><button class="linkbtn" data-edit="${esc(e.id)}">Edit</button><button class="linkbtn" data-del="${esc(e.id)}">Delete</button></div>`}</article>`;
  }).join('');
}
function viewPastHw(){
  const list = doneHw();
  const head = `<div class="head"><h1>Archive</h1></div>${folders('hw')}`;
  if(!list.length) return head + `<p class="mute">Homework you hand in shows up here.</p>`;
  return head + list.map(h => `<article class="entry"><div class="h"><span><b>${esc(h.title)}</b></span></div>
    <div class="mute" style="font-size:13px">Handed in ${esc(fmtTs(h.answer.created_at))}${h.answer.updated_at ? ' · changed ' + esc(fmtTs(h.answer.updated_at)) : ''}</div>
    ${answersList(h.answer.answers || [], h.questions || [])}
    <div class="acts"><a class="linkbtn" href="#hw/${esc(h.id)}">Open</a></div></article>`).join('');
}

/* ---------- gym tracker (players with config.mode = "gym", e.g. Nate) ----------
   Works like Bendix's own gym tracker in Jarvis: edit workouts, swap / add / remove exercises,
   add or remove sets, save a workout's changes to the plan, exercise library, PRs, history, stats.
   config.gym = {perWeek, warmup:{title, items:[[name, dose]]}, cardio:{title, dose, options},
                 library:[names], workouts:[{id, name, exercises:[{name, target, kind, sets, circuit, allOut, video}]}]}
   kind: lift (lbs + reps) · reps (reps only) · stretch (tick when done). Same circuit number = done as a circuit.
   The player edits his own plan (rpc journal_gym_plan_save). A finished workout is a journal entry:
   answers = [{id:'workout', v:name}, {id:'warmup'}, {id:'ex:<n>-<slug>', q:name, v:{kind, target, circuit, allOut, sets:[{w, r, done}]}}, {id:'notes'}] */
const G = () => (player && player.config && player.config.gym) || null;
const isGym = () => !!(player && player.config && player.config.mode === 'gym' && G());
const lc = s => String(s == null ? '' : s).trim().toLowerCase();
const slug = s => lc(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'ex';
const uid = () => Math.random().toString(36).slice(2, 10);
const e1 = (w, r) => (w > 0 && r > 0) ? w * (1 + r / 30) : 0;
const lbs = n => Math.round(n).toLocaleString('en-US');
const KINDS = [['lift', 'Weight + reps'], ['reps', 'Reps only'], ['stretch', 'Tick when done']];
let gs = ls.get('gym-' + CODE, null);                 // workout in progress (or a saved one being edited)
if(gs && !Array.isArray(gs.exercises)) gs = null;
const gUI = {edit: false, plan: false, newFor: null, ask: '', summary: null, hf: 'all', hsort: 'new', libEdit: false};
const saveGs = () => ls.set('gym-' + CODE, gs);
const W = () => (G().workouts || []);
const gWorkout = id => W().find(w => w.id === id);
const isWorkout = e => (e.answers || []).some(a => a.id === 'workout');
const workoutEntries = () => allEntries().filter(isWorkout);        // newest first
const wName = e => ((e.answers || []).find(a => a.id === 'workout') || {}).v;
const exList = e => (e.answers || []).filter(a => a.id.indexOf('ex:') === 0 && a.v && Array.isArray(a.v.sets));
const weekStart = k => addDays(k, -((parse(k).getDay() + 6) % 7));   // weeks run Monday to Sunday
const weekCount = ws => workoutEntries().filter(e => e.date >= ws && e.date <= addDays(ws, 6)).length;
const doneThisWeek = () => weekCount(weekStart(today()));
const doneSets = v => ((v && v.sets) || []).filter(s => s.done);
const num = v => v === '' || v == null ? 0 : Number(v);
const pipsHtml = (n, of) => `<span class="pips">${Array.from({length: of}, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</span>`;
const fmtSet = (s, kind) => kind === 'stretch' ? 'done' : kind === 'reps' ? (s.r ? s.r + ' reps' : 'done') : ((num(s.w) ? s.w + ' lbs' : 'body weight') + (s.r ? ' × ' + s.r : ''));

/* history of one exercise (matched by name, so it carries across workouts) */
function earlier(skipId, date){ return workoutEntries().filter(e => e.id !== skipId && (!date || e.date <= date)); }
function lastFor(name, skipId, date){
  for(const e of earlier(skipId, date)){ const a = exList(e).find(x => lc(x.q) === lc(name) && doneSets(x.v).length); if(a) return {e, v: a.v}; }
  return null;
}
function bestFor(name, skipId, date){
  const b = {e: 0, w: 0, r: 0};
  earlier(skipId, date).forEach(en => exList(en).filter(a => lc(a.q) === lc(name)).forEach(a => doneSets(a.v).forEach(s => {
    const v = e1(num(s.w), num(s.r)); if(v > b.e) b.e = v; if(num(s.w) > b.w) b.w = num(s.w); if(!num(s.w) && num(s.r) > b.r) b.r = num(s.r);
  })));
  return b;
}
function isPR(s, kind, best){
  if(!s.done || kind === 'stretch' || !(num(s.r) > 0)) return false;
  if(num(s.w) > 0) return best.e > 0 && e1(num(s.w), num(s.r)) > best.e + 0.01;
  return best.r > 0 && num(s.r) > best.r;
}
const volumeOf = exs => exs.reduce((a, x) => a + doneSets(x.v || x).reduce((b, s) => b + num(s.w) * num(s.r), 0), 0);
function liftScore(v){ const d = doneSets(v).filter(s => num(s.r) > 0); if(!d.length || v.kind === 'stretch') return 0; return d.some(s => num(s.w) > 0) ? Math.max(...d.map(s => e1(num(s.w), num(s.r)))) : Math.max(...d.map(s => num(s.r))); }
// exs = [{name, v}] of one workout; compares each lift with the last time
function liftChanges(exs, skipId, date){
  return exs.map(x => { const cur = liftScore(x.v); if(!cur) return null; const p = lastFor(x.name, skipId, date), pv = p ? liftScore(p.v) : 0; return {name: x.name, pct: pv ? (cur - pv) / pv * 100 : null}; }).filter(Boolean);
}
const pctTxt = v => { const r = Math.round(v); return (r > 0 ? '+' : r < 0 ? '−' : '') + Math.abs(r) + '%'; };
const chgSpan = v => `<span class="chg ${Math.round(v) > 0 ? 'up' : Math.round(v) < 0 ? 'dn' : ''}">${pctTxt(v)}</span>`;
function prsOf(exs, skipId, date){
  const out = [];
  exs.forEach(x => { const best = bestFor(x.name, skipId, date), hit = doneSets(x.v).filter(s => isPR(s, x.v.kind, best)); if(hit.length) out.push({name: x.name, set: hit.sort((p, q) => e1(num(q.w), num(q.r)) - e1(num(p.w), num(p.r)) || num(q.r) - num(p.r))[0], kind: x.v.kind}); });
  return out;
}
const entryExs = e => exList(e).map(a => ({name: a.q, v: a.v}));

/* ---------- the plan (Nate edits it himself) ---------- */
// one save at a time, always the newest plan (two quick edits can't arrive out of order)
let planTimer = null, planBusy = false, planAgain = false;
async function sendPlan(){
  if(planBusy){ planAgain = true; return; }
  planBusy = true; planAgain = false;
  try{ await rpc('journal_gym_plan_save', {p_code: CODE, p_gym: G()}); if(!planAgain) ls.del('planq-' + CODE); }
  catch(e){ toast('Your plan is saved on this phone. It syncs when you’re back online.'); }
  planBusy = false; if(planAgain) sendPlan();
}
function savePlan(now){
  ls.set('player-' + CODE, player); ls.set('planq-' + CODE, true);
  clearTimeout(planTimer);
  if(now) sendPlan(); else planTimer = setTimeout(sendPlan, 900);
}
function lib(){
  const out = [], add = n => { n = String(n || '').trim(); if(n && !out.some(o => lc(o) === lc(n))) out.push(n); };
  (G().library || []).forEach(add);
  W().forEach(w => (w.exercises || []).forEach(x => add(x.name)));
  workoutEntries().forEach(e => exList(e).forEach(a => add(a.q)));
  return out.sort((a, b) => a.localeCompare(b));
}
const inPlan = n => W().some(w => (w.exercises || []).some(x => lc(x.name) === lc(n)));
function planDefaults(n){ for(const w of W()) for(const x of (w.exercises || [])) if(lc(x.name) === lc(n)) return x; return null; }
function libAdd(n){ n = String(n || '').trim(); if(!n) return null; const have = lib().find(o => lc(o) === lc(n)); if(have) return have; const g = G(); g.library = (g.library || []).concat(n); savePlan(true); return n; }
function exSelect(key, cur, cls, ph){
  const L = lib(); if(cur && !L.some(n => lc(n) === lc(cur))) L.unshift(cur);
  const sel = `<select class="${cls || 'field'}" data-exsel="${esc(key)}" aria-label="${cur && !ph ? 'Exercise' : 'Add an exercise'}">${cur && !ph ? '' : `<option value="" selected>${esc(ph || 'Add an exercise…')}</option>`}${L.map(n => `<option value="${esc(n)}"${!ph && lc(n) === lc(cur) ? ' selected' : ''}>${esc(n)}</option>`).join('')}<option value="__new">+ New exercise…</option></select>`;
  return sel + newExRow(key);
}
function newExRow(key){
  return gUI.newFor === key ? `<div class="addrow"><input class="field" id="g-newex" placeholder="Name of the new exercise" maxlength="80"><button class="btn sm" data-g="newadd">Add</button><button class="btn sm ghost" data-g="newcancel">Cancel</button></div>` : '';
}
const newSet = () => ({w: '', r: '', done: false});
function exFromPlan(x){ return {id: uid(), name: x.name, target: x.target || '', kind: x.kind || 'lift', circuit: x.circuit || 0, allOut: !!x.allOut, video: x.video || '', sets: Array.from({length: Math.max(1, +x.sets || 3)}, newSet)}; }
function applyEx(key, name){
  gUI.newFor = null; if(!name){ redraw(); return; }
  const k = key.split(':');
  if(k[0] === 's' && gs){ const x = gs.exercises[+k[1]]; if(x && lc(x.name) !== lc(name)){ x.name = name; const d = planDefaults(name); if(d){ x.kind = d.kind || x.kind; if(d.target) x.target = d.target; } x.sets.forEach(s => { if(!s.done){ s.w = ''; s.r = ''; } }); saveGs(); } redraw(); return; }
  if(k[0] === 'sadd' && gs){ const d = planDefaults(name) || {}, last = gs.exercises[gs.exercises.length - 1]; gs.exercises.push(exFromPlan({name, target: d.target || '8 reps', kind: d.kind || 'lift', sets: d.sets || 3, circuit: 0, allOut: d.allOut, video: d.video})); saveGs(); redraw(); return; }
  const w = W()[+k[1]]; if(!w){ redraw(); return; }
  if(k[0] === 'p'){ const x = (w.exercises || [])[+k[2]]; if(x){ x.name = name; const d = planDefaults(name); if(d && d !== x && !x.target) x.target = d.target; } }
  if(k[0] === 'padd'){ const d = planDefaults(name) || {}, prev = (w.exercises || [])[w.exercises.length - 1]; w.exercises = (w.exercises || []).concat({name, target: d.target || '8 reps', kind: d.kind || 'lift', sets: d.sets || 3, circuit: prev ? prev.circuit || 0 : 1}); }
  savePlan(true); redraw();
}
// rename everywhere: plan, library and past workouts (fixes typos, merges duplicates)
async function renameEverywhere(from, to){
  to = String(to || '').trim(); if(!to || from === to) return;
  const g = G(); W().forEach(w => (w.exercises || []).forEach(x => { if(lc(x.name) === lc(from)) x.name = to; }));
  g.library = (g.library || []).filter(n => lc(n) !== lc(from)); if(!g.library.some(n => lc(n) === lc(to))) g.library.push(to);
  savePlan(true);
  let failed = 0;
  for(const e of entries.filter(en => exList(en).some(a => lc(a.q) === lc(from)))){
    const answers = e.answers.map(a => a.id.indexOf('ex:') === 0 && lc(a.q) === lc(from) ? Object.assign({}, a, {q: to}) : a);
    try{ await rpc('journal_update', {p_code: CODE, p_id: e.id, p_date: e.date, p_answers: answers}); e.answers = answers; }catch(err){ failed++; }
  }
  ls.set('entries-' + CODE, entries);
  toast(failed ? 'Renamed in your plan. ' + failed + ' past workout(s) couldn’t be updated, try again online.' : 'Renamed to ' + to + ' in your plan and past workouts.');
  redraw();
}

/* ---------- views ---------- */
function nextWorkoutId(){
  const last = workoutEntries()[0], i = last ? W().findIndex(w => w.name === wName(last)) : -1;
  return W().length ? W()[(i + 1) % W().length].id : null;
}
function viewGymHome(){
  const g = G(), per = g.perWeek || 3, n = doneThisWeek(), nextId = nextWorkoutId();
  const cards = W().map(w => {
    const last = workoutEntries().find(e => wName(e) === w.name), nx = w.id === nextId && !gs;
    return `<div class="card wk${nx ? ' next' : ''}"><div class="wkh"><b>${esc(w.name)}</b>${nx ? '<span class="tag">Next up</span>' : ''}</div>
      <ul>${(w.exercises || []).filter(x => x.kind !== 'stretch').map(x => `<li>${esc(x.name)} <span class="mute">· ${+x.sets || 3} × ${esc(x.target || '')}</span></li>`).join('') || '<li class="mute">No exercises yet</li>'}</ul>
      <div class="mute" style="font-size:13px">${last ? 'Last done ' + esc(fmt(last.date)) : 'Not done yet'}</div>
      <button class="btn ${nx ? 'pri' : ''} wide" data-g="start" data-v="${esc(w.id)}"${gs ? ' disabled' : ''}>Start ${esc(w.name)}</button></div>`;
  }).join('');
  return `<div class="head"><h1>${esc(player.config.title || 'Gym')}</h1>
      <p>${esc(player.config.intro || 'Pick a workout, log every set, finish it. ' + per + ' workouts a week.')}</p>
      <div class="week"><b>${Math.min(n, per)}/${per}</b>${pipsHtml(n, per)}<span>${n >= per ? 'workouts done this week. Week done, nice work.' : 'workouts done this week'}</span></div>
      <p class="mute" style="font-size:13px;margin-top:6px">Weeks run Monday to Sunday.</p>
      <div class="row" style="margin-top:12px"><button class="btn sm" data-g="planedit">${gUI.plan ? 'Done editing' : 'Edit workouts'}</button><a class="btn sm" href="#past">Past workouts</a></div>
    </div>
    ${summaryCard()}
    ${hwBanner()}
    ${gs ? `<div class="card hwnote"><span><b>${esc(gs.wname || 'Workout')} is in progress</b><span class="mute">${gs._edit ? 'Editing a saved workout' : 'Started ' + esc(fmt(gs.date))}</span></span><a class="btn pri sm" href="#gym">Continue</a></div>` : ''}
    ${gUI.plan ? viewPlanEditor() : cards || '<p class="mute">No workouts yet. Tap Edit workouts to add one.</p>'}
    ${gUI.plan ? '' : viewLibrary() + viewStats()}
    ${!online ? '<p class="mute" style="font-size:14px">You’re offline. Workouts are saved on this phone and sent when you’re back online.</p>' : ''}`;
}
function summaryCard(){
  const e = gUI.summary && entries.find(x => x.id === gUI.summary) || gUI.summary && queue.find(x => x.id === gUI.summary); if(!e) return '';
  const exs = entryExs(e), prs = prsOf(exs, e.id, e.date), ch = liftChanges(exs, e.id, e.date), withPct = ch.filter(x => x.pct != null);
  const net = withPct.length ? withPct.reduce((a, x) => a + x.pct, 0) : null, per = G().perWeek || 3;
  return `<div class="card sum"><div class="wkh"><b>${esc(wName(e))} done</b><button class="linkbtn" data-g="sumclose">Close</button></div>
    <div class="sumline"><div><b>${lbs(volumeOf(exs))}</b><span>lbs moved</span></div>${net != null ? `<div><b>${chgSpan(net)}</b><span>net change, by lift</span></div>` : ''}<div><b>${prs.length}</b><span>${prs.length === 1 ? 'new PR' : 'new PRs'}</span></div><div><b>${Math.min(doneThisWeek(), per)}/${per}</b><span>this week</span></div></div>
    ${ch.length ? `<p class="mute" style="font-size:14px;margin:10px 0 0">${ch.map(x => `${esc(x.name)} ${x.pct == null ? '(first time)' : chgSpan(x.pct)}`).join(' · ')}</p>` : ''}
    ${prs.length ? `<p style="font-size:14px;margin:8px 0 0">${prs.map(p => `<span class="tag pr">PR</span> ${esc(p.name)} ${esc(fmtSet(p.set, p.kind))}`).join(' &nbsp; ')}</p>` : ''}
    <p class="mute" style="font-size:13px;margin:8px 0 0">Each lift is compared with the last time you did it (best estimated max, or most reps for body-weight work).</p></div>`;
}
function viewPlanEditor(){
  const ask = gUI.ask;
  return `<p class="mute" style="font-size:14px">Changes save right away and count from the next time you start that workout. Past workouts keep exactly what you did. Same circuit number = do those exercises as a circuit.</p>` +
    W().map((w, wi) => `<div class="card pw"><input class="field pwname" data-pw="wname" data-w="${wi}" value="${esc(w.name)}" aria-label="Workout name">
      ${(w.exercises || []).map((x, ei, arr) => `<div class="pex">
        <div class="ptop">${exSelect('p:' + wi + ':' + ei, x.name, 'field')}<button class="mv" data-g="pmove" data-w="${wi}" data-e="${ei}" data-v="-1"${ei === 0 ? ' disabled' : ''} aria-label="Move up">↑</button><button class="mv" data-g="pmove" data-w="${wi}" data-e="${ei}" data-v="1"${ei === arr.length - 1 ? ' disabled' : ''} aria-label="Move down">↓</button></div>
        <div class="pgrid">
          <label>Sets<span class="stepper"><button class="mv" data-g="psets" data-w="${wi}" data-e="${ei}" data-v="-1" aria-label="Fewer sets">−</button><b>${+x.sets || 3}</b><button class="mv" data-g="psets" data-w="${wi}" data-e="${ei}" data-v="1" aria-label="More sets">+</button></span></label>
          <label>Target<input class="field" data-pw="target" data-w="${wi}" data-e="${ei}" value="${esc(x.target || '')}" placeholder="e.g. 6-8 reps"></label>
          <label>Type<select class="field" data-pw="kind" data-w="${wi}" data-e="${ei}">${KINDS.map(([v, l]) => `<option value="${v}"${(x.kind || 'lift') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
          <label>Circuit<input class="field" type="number" min="0" max="9" inputmode="numeric" data-pw="circuit" data-w="${wi}" data-e="${ei}" value="${x.circuit || ''}" placeholder="–"></label>
        </div>
        <label class="pfull">Video link (optional)<input class="field" data-pw="video" data-w="${wi}" data-e="${ei}" value="${esc(x.video || '')}" placeholder="https://"></label>
        <div class="row"><button class="pill${x.allOut ? ' on' : ''}" data-g="pallout" data-w="${wi}" data-e="${ei}" aria-pressed="${!!x.allOut}">Last set all out</button>
          <button class="btn sm danger" data-g="pexdel" data-w="${wi}" data-e="${ei}">${ask === 'px:' + wi + ':' + ei ? 'Tap again to remove' : 'Remove exercise'}</button></div></div>`).join('') || '<p class="mute">No exercises yet.</p>'}
      <div class="addrow" style="margin-top:12px">${exSelect('padd:' + wi, '', 'field', '+ Add an exercise to ' + w.name)}</div>
      <button class="btn sm ghost" data-g="pwdel" data-w="${wi}" style="margin-top:12px">${ask === 'pw:' + wi ? 'Tap again to delete ' + esc(w.name) + ' (past workouts stay)' : 'Delete this workout'}</button></div>`).join('') +
    `<div class="row" style="margin-top:14px"><button class="btn" data-g="pwadd">Add a workout</button><button class="btn pri" data-g="planedit">Done editing</button></div>`;
}
function viewLibrary(){
  const L = lib();
  const body = gUI.libEdit ? `<div class="libedit">${L.map(n => `<div class="addrow"><input class="field" data-libren="${esc(n)}" value="${esc(n)}" aria-label="Rename ${esc(n)}">${inPlan(n) ? '<span class="mute" style="font-size:12px;width:70px">In a workout</span>' : `<button class="x" data-g="libdel" data-v="${esc(n)}" aria-label="Remove ${esc(n)}">×</button>`}</div>`).join('')}</div>
      <p class="mute" style="font-size:13px;margin:10px 0 0">Renaming also updates your workouts and past workouts. Rename a typo to an exercise that already exists to merge them.</p>`
    : `<div class="chips">${L.map(n => `<span class="chip">${esc(n)}</span>`).join('') || '<span class="mute">No exercises yet.</span>'}</div>`;
  return `<details class="card lib"><summary><b>Exercise library</b><span class="mute">${L.length}</span></summary>
    <p class="mute" style="font-size:14px">Every exercise you can pick from the lists. <button class="linkbtn" data-g="libedit">${gUI.libEdit ? 'Done' : 'Rename or remove'}</button></p>${body}
    <div class="addrow" style="margin-top:10px"><input class="field" id="g-addlib" placeholder="Add a new exercise" maxlength="80"><button class="btn sm" data-g="libadd">Add</button></div></details>`;
}
function viewStats(){
  const all = workoutEntries(); if(!all.length) return '';
  const per = G().perWeek || 3, byWeek = {};
  all.forEach(e => { const k = weekStart(e.date); byWeek[k] = (byWeek[k] || 0) + 1; });
  let k = weekStart(today()), streak = 0; if((byWeek[k] || 0) < per) k = addDays(k, -7); while((byWeek[k] || 0) >= per){ streak++; k = addDays(k, -7); }
  const vol = all.reduce((a, e) => a + volumeOf(entryExs(e)), 0), prs = all.reduce((a, e) => a + prsOf(entryExs(e), e.id, e.date).length, 0);
  const names = []; W().forEach(w => (w.exercises || []).forEach(x => { if(x.kind !== 'stretch' && !names.some(n => lc(n) === lc(x.name))) names.push(x.name); }));
  const rows = names.map(n => {
    const hist = all.slice().reverse().map(e => exList(e).find(a => lc(a.q) === lc(n))).filter(a => a && doneSets(a.v).length);
    if(!hist.length) return `<tr><td>${esc(n)}</td><td colspan="2" class="mute">Not logged yet</td></tr>`;
    const bw = hist.every(a => !doneSets(a.v).some(s => num(s.w) > 0)), b = bestFor(n);
    const top = a => bw ? Math.max(...doneSets(a.v).map(s => num(s.r))) : Math.max(...doneSets(a.v).map(s => num(s.w)));
    const f = top(hist[0]), l = top(hist[hist.length - 1]), d = l - f;
    return `<tr><td>${esc(n)}</td><td>${bw ? b.r + ' reps' : b.w + ' lbs'}</td><td class="${d > 0 ? 'up' : ''}">${hist.length > 1 ? (d >= 0 ? '+' : '') + d + (bw ? ' reps' : ' lbs') : '–'}</td></tr>`;
  }).join('');
  return `<details class="card lib"><summary><b>Stats</b><span class="mute">${all.length} ${all.length === 1 ? 'workout' : 'workouts'}</span></summary>
    <div class="sumline" style="margin-top:12px"><div><b>${all.length}</b><span>workouts done</span></div><div><b>${streak}</b><span>${streak === 1 ? 'week' : 'weeks'} in a row at ${per}</span></div><div><b>${vol >= 10000 ? (vol / 1000).toFixed(1) + 'k' : lbs(vol)}</b><span>lbs lifted</span></div><div><b>${prs}</b><span>PRs set</span></div></div>
    <table class="stt"><thead><tr><th>Exercise</th><th>Best</th><th>Since first time</th></tr></thead><tbody>${rows}</tbody></table></details>`;
}
function viewSession(){
  const g = G(), X = gs.exercises, ask = gUI.ask;
  const live = X.filter(x => x.kind !== 'stretch'), all = X.reduce((a, x) => a + x.sets.length, 0), fin = X.reduce((a, x) => a + x.sets.filter(s => s.done).length, 0);
  // warm-up: one compact card with a single check; once done it folds into one line
  const WU = (g.warmup && g.warmup.items) || [], C = g.cardio || {}, wOn = gs.warm === true;
  const warm = WU.length && !gs._edit ? `<div class="card warm2${wOn ? ' done' : ''}">
      <button type="button" class="chk wcheck${wOn ? ' on' : ''}" data-g="warm" aria-pressed="${wOn}"><i></i><span><b>Warm-up${wOn ? ' done' : ''}</b><small>${wOn ? (gs.cardio ? esc(gs.cardio) + ' · ' : '') + 'tap to undo' : esc((g.warmup && g.warmup.title) || 'Dynamic stretching, 5 min')}</small></span></button>
      ${wOn ? '' : `<ul class="wlist">${WU.map(([name, dose]) => `<li>${esc(name)}${dose ? ` <span>${esc(dose)}</span>` : ''}</li>`).join('')}</ul>
      ${(C.options || []).length ? `<div class="wcardio"><span class="mute">${esc(C.title || 'Raise your heart rate')}${C.dose ? ', ' + esc(C.dose) : ''}:</span>
        <span class="seg sm">${C.options.map(o => `<button type="button" data-g="cardio" data-v="${esc(o)}" aria-pressed="${gs.cardio === o}">${esc(o)}</button>`).join('')}</span></div>` : ''}`}</div>` : '';
  // consecutive exercises with the same circuit number share one card
  let html = '', i = 0;
  while(i < X.length){
    const c = X[i].circuit || 0; let j = i; while(j + 1 < X.length && c && (X[j + 1].circuit || 0) === c) j++;
    const group = X.slice(i, j + 1).map((x, k) => exHtml(x, i + k)).join('');
    html += `<div class="card block">${c && j > i ? `<div class="bhd"><b>Circuit ${c}</b><span class="mute">Go through them round by round</span></div>` : ''}${group}</div>`;
    i = j + 1;
  }
  const plan = gWorkout(gs.wid), differs = plan && (gUI.edit || JSON.stringify((plan.exercises || []).map(x => [lc(x.name), +x.sets || 3])) !== JSON.stringify(X.map(x => [lc(x.name), x.sets.length])));
  return `<a class="back" href="#today">‹ Gym</a>
    <div class="head"><h1>${esc(gs.wname)}</h1><p>${fin} of ${all} sets done${gs._edit ? ' · editing a saved workout' : ''}</p>
      <div class="row" style="margin-top:10px"><button class="btn sm${gUI.edit ? ' pri' : ''}" data-g="sedit">${gUI.edit ? 'Done editing' : 'Edit exercises'}</button></div></div>
    ${gUI.edit ? '<p class="mute" style="font-size:14px">Changes apply to this workout. To keep them for next time, save them to the plan at the bottom.</p>' : ''}
    <div class="card"><div class="date"><span class="mute">Date</span><input type="date" id="g-date" value="${esc(gs.date)}" max="${today()}"></div></div>
    ${warm}${html}
    <div class="card"><div class="addrow" style="margin:0">${exSelect('sadd', '', 'field', '+ Add an exercise')}</div>
      ${differs ? `<button class="btn wide" data-g="saveplan" style="margin-top:12px">Save these exercises to ${esc(plan.name)} for next time</button>` : ''}</div>
    <div class="card"><label class="q" style="margin:0"><span class="lbl">Notes</span>
      <textarea class="line" data-gnotes rows="3" placeholder="How did it feel? Anything to tell Bendix?">${esc(gs.notes || '')}</textarea></label>
      <button class="btn pri wide" data-g="finish">${ask === 'finish' ? 'Not every set is done. Tap again to finish' : gs._edit ? 'Save changes' : 'Finish workout'}</button>
      <button class="btn wide" data-g="discard" style="margin-top:10px">${ask === 'discard' ? (gs._edit ? 'Tap again to stop editing' : 'Tap again to discard this workout') : gs._edit ? 'Cancel' : 'Discard workout'}</button></div>`;
}
function exHtml(x, xi){
  const last = lastFor(x.name, gs._edit, gs.date), best = bestFor(x.name, gs._edit, gs.date), ask = gUI.ask;
  const done = x.sets.filter(s => s.done).length;
  const head = gUI.edit
    ? `<div class="pex" style="border:0;padding-top:0">
        <div class="ptop">${exSelect('s:' + xi, x.name, 'field')}<button class="mv" data-g="smove" data-e="${xi}" data-v="-1"${xi === 0 ? ' disabled' : ''} aria-label="Move up">↑</button><button class="mv" data-g="smove" data-e="${xi}" data-v="1"${xi === gs.exercises.length - 1 ? ' disabled' : ''} aria-label="Move down">↓</button></div>
        <div class="pgrid">
          <label>Sets<span class="stepper"><button class="mv" data-g="sets" data-e="${xi}" data-v="-1" aria-label="Remove a set">−</button><b>${x.sets.length}</b><button class="mv" data-g="sets" data-e="${xi}" data-v="1" aria-label="Add a set">+</button></span></label>
          <label>Target<input class="field" data-sx="target" data-e="${xi}" value="${esc(x.target || '')}"></label>
          <label>Type<select class="field" data-sx="kind" data-e="${xi}">${KINDS.map(([v, l]) => `<option value="${v}"${x.kind === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
          <label>Circuit<input class="field" type="number" min="0" max="9" inputmode="numeric" data-sx="circuit" data-e="${xi}" value="${x.circuit || ''}" placeholder="–"></label>
        </div>
        <div class="row"><button class="pill${x.allOut ? ' on' : ''}" data-g="sallout" data-e="${xi}" aria-pressed="${!!x.allOut}">Last set all out</button></div></div>`
    : `<div class="gxh"><b>${esc(x.name)}</b><span class="mute">${x.sets.length} × ${esc(x.target || '')}${x.allOut && x.kind !== 'stretch' ? ' · last set all out' : ''}${last ? ' · last time ' + esc(fmt(last.e.date)) : ' · first time'}</span>
        ${x.video ? `<a class="linkbtn" href="${esc(x.video)}" target="_blank" rel="noopener">Video</a>` : ''}<span class="cnt">${done}/${x.sets.length}</span></div>`;
  let grid;
  if(x.kind === 'stretch'){
    grid = `<div class="rounds">${x.sets.map((s, i) => `<button type="button" class="chk round${s.done ? ' on' : ''}" data-g="set" data-e="${xi}" data-i="${i}" aria-pressed="${s.done}"><i></i><span>Set ${i + 1}</span></button>`).join('')}</div>`;
  }else{
    const lift = x.kind !== 'reps';
    grid = `<div class="sg ${lift ? 'lift' : 'reps'}"><span class="h">Set</span><span class="h">Last time</span>${lift ? '<span class="h">lbs</span>' : ''}<span class="h">Reps</span><span></span>` + x.sets.map((s, i) => {
      const lsv = last && (last.v.sets || [])[i], ldone = lsv && lsv.done, pr = isPR(s, x.kind, best), all = x.allOut && i === x.sets.length - 1;
      return `<span class="rn">${i + 1}${all ? '<small>all out</small>' : ''}</span>
        <span class="lt">${ldone ? esc(fmtSet(lsv, x.kind)) : '–'}${pr ? ' <span class="tag pr">PR</span>' : ''}</span>
        ${lift ? `<input class="${s.done ? 'fin' : ''}" type="number" inputmode="decimal" min="0" step="any" id="gw-${xi}-${i}" data-gw="${xi}" data-k="w" data-i="${i}" value="${esc(s.w)}" placeholder="${ldone && num(lsv.w) ? esc(lsv.w) : 'lbs'}" aria-label="Set ${i + 1} weight in lbs">` : ''}
        <input class="${s.done ? 'fin' : ''}" type="number" inputmode="numeric" min="0" step="1" id="gr-${xi}-${i}" data-gw="${xi}" data-k="r" data-i="${i}" value="${esc(s.r)}" placeholder="${ldone && lsv.r ? esc(lsv.r) : 'reps'}" aria-label="Set ${i + 1} reps">
        <button type="button" class="ck${s.done ? ' on' : ''}" data-g="set" data-e="${xi}" data-i="${i}" aria-pressed="${s.done}" aria-label="Set ${i + 1} done"></button>`;
    }).join('') + '</div>';
  }
  const rm = `<div class="row" style="justify-content:space-between;margin-top:6px">${!gUI.edit ? `<span class="swap">${exSelect('s:' + xi, x.name, 'swap')}</span>` : '<span></span>'}<button class="btn sm danger" data-g="sexdel" data-e="${xi}">${ask === 'sx:' + xi ? 'Tap again: remove (logged sets go too)' : 'Remove exercise'}</button></div>`;
  return `<div class="gx">${head}${grid}${rm}</div>`;
}
function workoutCard(e){
  const A = e.answers || [], g = k => (A.find(a => a.id === k) || {}).v, exs = entryExs(e);
  const prs = prsOf(exs, e.id, e.date), prN = new Set(prs.map(p => lc(p.name))), ch = {}; liftChanges(exs, e.id, e.date).forEach(x => { ch[lc(x.name)] = x.pct; });
  const lines = exList(e).filter(a => a.v.kind !== 'stretch').map(a => `<dt>${esc(a.q)}${prN.has(lc(a.q)) ? ' <span class="tag pr">PR</span>' : ''}${ch[lc(a.q)] != null ? ' ' + chgSpan(ch[lc(a.q)]) : ''}</dt><dd>${doneSets(a.v).length ? doneSets(a.v).map(s => esc(fmtSet(s, a.v.kind))).join(' · ') : '<i class="mute">skipped</i>'}</dd>`).join('');
  const st = exList(e).filter(a => a.v.kind === 'stretch'), stDone = st.filter(a => doneSets(a.v).length).length;
  return `<article class="entry"><div class="h"><span><b>${esc(fmt(e.date))}</b> <span class="tag">${esc(wName(e) || 'Workout')}</span>${prs.length ? ` <span class="tag pr">${prs.length} PR</span>` : ''}${e.pending ? ' <span class="pending">· not sent yet</span>' : ''}</span></div>
    <div class="mute" style="font-size:13px">${lbs(volumeOf(exs))} lbs · ${exs.reduce((a, x) => a + doneSets(x.v).length, 0)} sets</div>
    <dl>${g('warmup') ? `<dt>Warm-up</dt><dd>${esc(g('warmup'))}</dd>` : ''}${lines}${st.length ? `<dt>Stretches</dt><dd>${stDone} of ${st.length} done</dd>` : ''}${g('notes') ? `<dt>Notes</dt><dd>${esc(g('notes'))}</dd>` : ''}</dl>
    ${e.pending ? '' : `<div class="acts"><button class="linkbtn" data-g="openedit" data-v="${esc(e.id)}">Open to edit</button><button class="linkbtn" data-del="${esc(e.id)}">Delete</button></div>`}</article>`;
}
function viewGymPast(){
  const all = workoutEntries(), head = `<div class="head"><h1>Archive</h1></div>${folders('journal')}`;
  if(!all.length) return head + `<p class="mute">Your workouts show up here after you finish the first one.</p>`;
  const names = W().map(w => w.name); all.forEach(e => { if(!names.includes(wName(e))) names.push(wName(e)); });
  let L = all.filter(e => gUI.hf === 'all' || wName(e) === gUI.hf); if(gUI.hsort === 'old') L = L.slice().reverse();
  return head + `<div class="chips filt">${['all'].concat(names).map(n => `<button class="chip${gUI.hf === n ? ' on' : ''}" data-g="hf" data-v="${esc(n)}">${n === 'all' ? 'All' : esc(n)}</button>`).join('')}
      <button class="chip" data-g="hsort">${gUI.hsort === 'new' ? 'Newest first' : 'Oldest first'}</button></div>` +
    (L.length ? L.map(workoutCard).join('') : '<p class="mute">No workouts of this type yet.</p>');
}

/* ---------- actions ---------- */
function startWorkout(wid){
  const w = gWorkout(wid); if(!w) return;
  gs = {wid, wname: w.name, date: today(), warm: false, cardio: null, notes: '', exercises: (w.exercises || []).map(exFromPlan)};
  gUI.edit = false; gUI.ask = ''; gUI.summary = null; saveGs(); location.hash = '#gym';
}
function sessionFromEntry(en){
  const w = W().find(y => y.name === wName(en));
  gs = {wid: w ? w.id : null, wname: wName(en) || 'Workout', date: en.date, warm: false, cardio: null, notes: '', _edit: en.id,
    exercises: exList(en).map(a => ({id: uid(), name: a.q, target: a.v.target || '', kind: a.v.kind || 'lift', circuit: a.v.circuit || 0, allOut: !!a.v.allOut, video: '',
      sets: (a.v.sets || []).map(s => ({w: s.w == null ? '' : String(s.w), r: s.r == null ? '' : String(s.r), done: !!s.done}))}))};
  const n = en.answers.find(a => a.id === 'notes'); if(n) gs.notes = n.v;
  gs._warmText = (en.answers.find(a => a.id === 'warmup') || {}).v || '';
  gUI.edit = false; gUI.ask = ''; saveGs(); location.hash = '#gym';
}
async function finishWorkout(btn){
  const g = G(), WU = (g.warmup && g.warmup.items) || [], X = gs.exercises;
  const answers = [{id: 'workout', q: 'Workout', v: gs.wname}];
  if(gs._edit){ if(gs._warmText) answers.push({id: 'warmup', q: 'Warm-up', v: gs._warmText}); }
  else if(WU.length || gs.cardio) answers.push({id: 'warmup', q: 'Warm-up', v: (gs.warm === true ? 'Done' : 'Not done') + (gs.cardio ? ' · ' + gs.cardio : '')});
  X.forEach((x, i) => answers.push({id: 'ex:' + (i + 1) + '-' + slug(x.name), q: x.name, v: {kind: x.kind, target: x.target || '', circuit: x.circuit || 0, allOut: !!x.allOut,
    sets: x.sets.map(s => ({w: s.w === '' ? null : Number(s.w), r: s.r === '' ? null : Number(s.r), done: !!s.done}))}}));
  if((gs.notes || '').trim()) answers.push({id: 'notes', q: 'Notes', v: gs.notes.trim()});
  btn.disabled = true; btn.textContent = 'Saving…';
  if(gs._edit){
    try{
      await rpc('journal_update', {p_code: CODE, p_id: gs._edit, p_date: gs.date, p_answers: answers});
      entries = entries.map(x => x.id === gs._edit ? Object.assign({}, x, {date: gs.date, answers}) : x); ls.set('entries-' + CODE, entries);
      gs = null; gUI.edit = false; saveGs(); location.hash = '#past'; toast('Changes saved.');
    }catch(err){ btn.disabled = false; btn.textContent = 'Save changes'; toast('Couldn’t save the changes. Check your internet and try again.'); }
    return;
  }
  const entry = {id: uuid(), date: gs.date, answers, created_at: new Date().toISOString()};
  try{ await rpc('journal_save', {p_code: CODE, p_id: entry.id, p_date: entry.date, p_answers: answers}); entries.unshift(entry); ls.set('entries-' + CODE, entries); }
  catch(err){
    if(err.server && err.status < 500){ btn.disabled = false; btn.textContent = 'Finish workout'; toast('Couldn’t save: ' + err.message); return; }
    queue.push(entry); ls.set('queue-' + CODE, queue); toast(keptText(err));
  }
  gs = null; gUI.edit = false; gUI.summary = entry.id; saveGs();
  location.hash = '#today'; route(); window.scrollTo({top: 0, behavior: 'smooth'});
}
function gymClick(t){
  const el = t.closest('[data-g]'); if(!el) return false;
  const a = el.dataset.g, d = el.dataset, P = W();
  const ask = key => { if(gUI.ask === key){ gUI.ask = ''; return true; } gUI.ask = key; redraw(); return false; };
  if(a === 'start'){ startWorkout(d.v); return true; }
  if(a === 'planedit'){ gUI.plan = !gUI.plan; gUI.ask = ''; gUI.newFor = null; redraw(); return true; }
  if(a === 'sumclose'){ gUI.summary = null; redraw(); return true; }
  if(a === 'newcancel'){ gUI.newFor = null; redraw(); return true; }
  if(a === 'newadd'){ const inp = document.getElementById('g-newex'), n = libAdd(inp && inp.value); if(!n){ toast('Type the exercise name first.'); return true; } applyEx(gUI.newFor, n); return true; }
  if(a === 'libedit'){ gUI.libEdit = !gUI.libEdit; redraw(); return true; }
  if(a === 'libadd'){ const inp = document.getElementById('g-addlib'), n = String(inp && inp.value || '').trim(); if(!n) return true; libAdd(n); toast(n + ' added to your library.'); redraw(); return true; }
  if(a === 'libdel'){ const g = G(); g.library = (g.library || []).filter(n => lc(n) !== lc(d.v)); savePlan(true); redraw(); return true; }
  if(a === 'hf'){ gUI.hf = d.v; redraw(); return true; }
  if(a === 'hsort'){ gUI.hsort = gUI.hsort === 'new' ? 'old' : 'new'; redraw(); return true; }
  if(a === 'openedit'){
    if(gs && !gs._edit){ toast('Finish or discard the workout in progress first.'); return true; }
    const en = entries.find(x => x.id === d.v); if(en) sessionFromEntry(en); return true;
  }
  // plan editor
  const w = P[+d.w], ex = w && (w.exercises || []), x = ex && ex[+d.e];
  if(a === 'psets' && x){ x.sets = Math.max(1, Math.min(10, (+x.sets || 3) + (+d.v))); savePlan(); redraw(); return true; }
  if(a === 'pmove' && x){ const j = +d.e + (+d.v); if(j < 0 || j >= ex.length) return true; ex.splice(+d.e, 1); ex.splice(j, 0, x); savePlan(true); redraw(); return true; }
  if(a === 'pallout' && x){ x.allOut = !x.allOut; savePlan(); redraw(); return true; }
  if(a === 'pexdel' && x){ if(ask('px:' + d.w + ':' + d.e)){ ex.splice(+d.e, 1); savePlan(true); redraw(); } return true; }
  if(a === 'pwdel' && w){ if(ask('pw:' + d.w)){ P.splice(+d.w, 1); savePlan(true); redraw(); } return true; }
  if(a === 'pwadd'){ P.push({id: 'w' + uid(), name: 'Workout ' + (P.length + 1), exercises: []}); savePlan(true); redraw(); return true; }
  if(!gs) return true;
  // workout in progress
  const X = gs.exercises, sx = X[+d.e];
  if(a === 'warm'){ gs.warm = gs.warm !== true; saveGs(); redraw(); return true; }
  if(a === 'cardio'){ gs.cardio = gs.cardio === d.v ? null : d.v; saveGs(); redraw(); return true; }
  if(a === 'sedit'){ gUI.edit = !gUI.edit; gUI.ask = ''; redraw(); return true; }
  if(a === 'set' && sx){
    const s = sx.sets[+d.i]; if(!s) return true;
    if(!s.done && sx.kind !== 'stretch'){
      const last = lastFor(sx.name, gs._edit, gs.date), lsv = last && (last.v.sets || [])[+d.i], all = sx.allOut && +d.i === sx.sets.length - 1;
      if(s.r === ''){
        if(!all && lsv && lsv.done && lsv.r != null) s.r = String(lsv.r);
        else { toast('Enter how many reps you did first.'); const i = document.getElementById('gr-' + d.e + '-' + d.i); if(i) i.focus(); return true; }
      }
      if(sx.kind === 'lift' && s.w === '' && lsv && lsv.done && num(lsv.w) > 0) s.w = String(lsv.w);   // same weight as last time
    }
    s.done = !s.done; gUI.ask = ''; saveGs(); redraw(); return true;
  }
  if(a === 'sets' && sx){ if(+d.v > 0) sx.sets.push({w: sx.sets.length ? sx.sets[sx.sets.length - 1].w : '', r: '', done: false}); else if(sx.sets.length > 1) sx.sets.pop(); saveGs(); redraw(); return true; }
  if(a === 'smove' && sx){ const j = +d.e + (+d.v); if(j < 0 || j >= X.length) return true; X.splice(+d.e, 1); X.splice(j, 0, sx); saveGs(); redraw(); return true; }
  if(a === 'sallout' && sx){ sx.allOut = !sx.allOut; saveGs(); redraw(); return true; }
  if(a === 'sexdel' && sx){ if(ask('sx:' + d.e)){ X.splice(+d.e, 1); saveGs(); redraw(); } return true; }
  if(a === 'saveplan'){
    const pw = gWorkout(gs.wid); if(!pw) return true;
    pw.exercises = X.map(e => ({name: e.name, target: e.target, kind: e.kind, sets: e.sets.length, circuit: e.circuit || 0, allOut: !!e.allOut, video: e.video || undefined}));
    savePlan(true); toast('Saved to ' + pw.name + '. Next time it starts with these exercises.'); redraw(); return true;
  }
  if(a === 'finish'){
    const fin = X.reduce((n, e) => n + e.sets.filter(s => s.done).length, 0), all = X.reduce((n, e) => n + e.sets.length, 0);
    if(!fin){ toast('Check off at least one set before finishing.'); return true; }
    if(fin < all && gUI.ask !== 'finish'){ gUI.ask = 'finish'; redraw(); return true; }
    gUI.ask = ''; finishWorkout(el); return true;
  }
  if(a === 'discard'){
    if(gUI.ask !== 'discard'){ gUI.ask = 'discard'; redraw(); return true; }
    const wasEdit = gs._edit; gs = null; gUI.ask = ''; gUI.edit = false; saveGs(); location.hash = wasEdit ? '#past' : '#today'; toast(wasEdit ? 'No changes saved.' : 'Workout discarded.'); return true;
  }
  return true;
}
function gymInput(e){
  const t = e.target, d = t.dataset || {};
  if(gs && d.gw != null){ const x = gs.exercises[+d.gw]; if(x && x.sets[+d.i]){ x.sets[+d.i][d.k] = t.value; saveGs(); } return true; }
  if(gs && t.hasAttribute && t.hasAttribute('data-gnotes')){ gs.notes = t.value; saveGs(); return true; }
  if(d.pw && d.pw !== 'kind'){
    const w = W()[+d.w]; if(!w) return true;
    if(d.pw === 'wname'){ w.name = t.value; }
    else { const x = (w.exercises || [])[+d.e]; if(!x) return true; x[d.pw] = d.pw === 'circuit' ? Math.max(0, Math.min(9, +t.value || 0)) : t.value; }
    savePlan(); return true;
  }
  if(gs && d.sx && d.sx !== 'kind'){ const x = gs.exercises[+d.e]; if(x){ x[d.sx] = d.sx === 'circuit' ? Math.max(0, Math.min(9, +t.value || 0)) : t.value; saveGs(); } return true; }
  return false;
}
function gymChange(e){
  const t = e.target, d = t.dataset || {};
  if(d.exsel){ if(t.value === '__new'){ gUI.newFor = d.exsel; redraw(); const i = document.getElementById('g-newex'); if(i) i.focus(); } else applyEx(d.exsel, t.value); return true; }
  if(d.pw === 'kind'){ const x = (W()[+d.w].exercises || [])[+d.e]; if(x){ x.kind = t.value; savePlan(true); } return true; }
  if(d.pw === 'circuit'){ redraw(); return true; }
  if(gs && d.sx === 'kind'){ const x = gs.exercises[+d.e]; if(x){ x.kind = t.value; saveGs(); redraw(); } return true; }
  if(gs && d.sx === 'circuit'){ redraw(); return true; }
  if(d.libren != null){ renameEverywhere(d.libren, t.value); return true; }
  if(t.id === 'g-date' && gs){ gs.date = t.value && t.value <= today() ? t.value : today(); saveGs(); return true; }
  return false;
}
function redraw(){ const y = window.scrollY; route(); window.scrollTo(0, y); }

/* ---------- router ---------- */
function route(){
  if(!CODE){ app.innerHTML = viewNoCode(); return; }
  if(!player){ app.innerHTML = viewUnknown(); return; }
  nav.hidden = false;
  document.getElementById('who').textContent = player.name || '';
  const hash = location.hash || '#today';
  let tab = 'today', html;
  form = journalForm;
  if(hash.indexOf('#hw/') === 0){
    tab = 'homework';
    const h = homework.find(x => x.id === hash.slice(4));
    if(h){ form = hwForm(h); html = viewHwDetail(h); }
    else html = `<a class="back" href="#homework">‹ Homework</a><div class="head"><h1>Not found</h1><p>This homework isn’t here anymore.</p></div>`;
  }
  else if(hash === '#homework'){ tab = 'homework'; html = viewHomework(); }
  else if(hash === '#past/hw'){ tab = 'past'; html = viewPastHw(); }
  else if(hash === '#past'){ tab = 'past'; html = isGym() ? viewGymPast() : viewPast(); }
  else if(isGym()) html = hash === '#gym' && gs ? viewSession() : viewGymHome();
  else html = viewToday();
  app.innerHTML = html;
  const tl = nav.querySelector('[data-tab="today"] span'); if(tl) tl.textContent = isGym() ? 'Gym' : 'Today';
  nav.querySelectorAll('[data-tab]').forEach(a => { if(a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  const badge = document.getElementById('hw-badge'), n = openHw().length;
  if(badge){ badge.textContent = n; badge.hidden = !n; }
}
window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });

/* ---------- push reminder ---------- */
function b64ToBytes(s){ s = s.replace(/-/g, '+').replace(/_/g, '/'); s += '='.repeat((4 - s.length % 4) % 4); const raw = atob(s); return Uint8Array.from(raw, c => c.charCodeAt(0)); }
async function enablePush(){
  try{
    const perm = await Notification.requestPermission();
    if(perm !== 'granted'){ route(); toast('No problem. You can turn it on later.'); return; }
    const reg = await navigator.serviceWorker.ready;
    const key = await rpc('journal_vapid_public', {});
    let sub = await reg.pushManager.getSubscription();
    if(!sub) sub = await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: b64ToBytes(key)});
    const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone) || 'America/Chicago';
    await rpc('journal_push_subscribe', {p_code: CODE, p_sub: sub.toJSON(), p_tz: tz});
    ls.set('remind-on-' + CODE, true); route();
    toast('Reminder is on. See you tonight.');
  }catch(e){ toast('That didn’t work. Check your internet and try again.'); }
}

/* ---------- saving ---------- */
async function saveJournal(btn, answers){
  if(draft._edit){
    const old = entries.find(x => x.id === draft._edit) || {answers: []};
    // keep answers to questions that no longer exist in the journal
    const kept = (old.answers || []).filter(a => !Q().some(q => q.id === a.id));
    const all = answers.concat(kept), date = draft._date || old.date || today();
    try{
      await rpc('journal_update', {p_code: CODE, p_id: draft._edit, p_date: date, p_answers: all});
      entries = entries.map(x => x.id === draft._edit ? Object.assign({}, x, {date, answers: all}) : x); ls.set('entries-' + CODE, entries);
      endEdit(); location.hash = '#past'; toast('Changes saved.');
    }catch(err){ btn.disabled = false; btn.textContent = 'Save changes'; toast('Couldn’t save the changes. Check your internet and try again.'); }
    return;
  }
  const entry = {id: uuid(), date: draft._date || today(), answers, created_at: new Date().toISOString()};
  try{
    await rpc('journal_save', {p_code: CODE, p_id: entry.id, p_date: entry.date, p_answers: entry.answers});
    entries.unshift(entry); ls.set('entries-' + CODE, entries);
    toast(player.config.doneMessage || 'Saved. See you after the next one.');
  }catch(err){
    if(err.server && err.status < 500){ btn.disabled = false; btn.textContent = 'Save entry'; toast('Couldn’t save: ' + err.message); return; }
    queue.push(entry); ls.set('queue-' + CODE, queue);
    toast(keptText(err));
  }
  draft = {}; ls.set('draft-' + CODE, draft); route(); window.scrollTo({top: 0, behavior: 'smooth'});
}
async function saveHomework(btn, answers){
  const h = form.h, first = !h.answer;
  try{
    await rpc('journal_homework_submit', {p_code: CODE, p_homework: h.id, p_answers: answers});
    const now = new Date().toISOString();
    h.answer = first ? {answers, created_at: now, updated_at: null} : Object.assign({}, h.answer, {answers, updated_at: now});
    ls.set('homework-' + CODE, homework);
    delete hwDrafts[h.id]; ls.set('hwdrafts-' + CODE, hwDrafts);
    delete hwQueue[h.id]; ls.set('hwqueue-' + CODE, hwQueue);
    location.hash = first ? '#homework' : '#past/hw';
    toast(first ? 'Homework handed in. Nice work.' : 'Changes saved.');
  }catch(err){
    if(err.server && err.status < 500){ btn.disabled = false; btn.textContent = btn.dataset.label; toast('Couldn’t hand it in: ' + err.message + '. Your answers are kept.'); return; }
    hwQueue[h.id] = {answers, draft: JSON.stringify(hwDrafts[h.id] || {})}; ls.set('hwqueue-' + CODE, hwQueue);
    route(); toast(keptText(err));
  }
}

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const t = e.target;
  if(isGym() && gymClick(t)) return;
  let el = t.closest('[data-q]');
  if(el){
    const id = el.dataset.q, val = JSON.parse(el.dataset.val), q = form.qs.find(x => x.id === id), d = form.d;
    d[id] = d[id] === val ? null : val; saveDraft();   // tap a selected answer again to unselect it
    el.parentElement.querySelectorAll('[data-q]').forEach(b => b.setAttribute('aria-pressed', String(JSON.parse(b.dataset.val) === d[id])));
    const desc = document.getElementById('desc-' + id); if(desc) desc.textContent = d[id] == null ? '' : scaleText(q, d[id]);
    // this answer decides which questions show (practice vs match): redraw, keep the scroll position
    if(form.qs.some(x => conds(x).some(c => c.q === id))){
      // follow-ups with "clear" (e.g. frustration) are wiped when they hide, so no stale answers come back
      form.qs.filter(x => x.clear && conds(x).some(c => c.q === id && !hit(c, d[id]))).forEach(x => { delete d[x.id]; }); saveDraft();
      const y = window.scrollY; route(); window.scrollTo(0, y); return;
    }
    updateAvg(id);
    return;
  }
  if(t.closest('[data-save]')){
    const missing = missingQs()[0];
    if(missing){
      toast('Please answer: ' + (missing.short || missing.label));
      const at = document.querySelector(`[data-q="${missing.id}"],[data-in="${missing.id}"],[data-bal="${missing.id}"]`);
      if(at){ const box = at.closest('.q') || at; box.scrollIntoView({behavior: 'smooth', block: 'center'}); box.classList.remove('flag'); void box.offsetWidth; box.classList.add('flag'); }
      return;
    }
    const answers = VQ().map(q => { const v = valueOf(q); return {id: q.id, q: q.short || q.label, v: v == null ? null : v}; }).filter(a => a.v !== null && a.v !== '');
    if(!answers.length){ toast('Answer at least one question first.'); return; }
    const btn = t.closest('[data-save]'); btn.disabled = true; btn.textContent = form.kind === 'hw' ? 'Sending…' : 'Saving…';
    if(form.kind === 'hw') await saveHomework(btn, answers); else await saveJournal(btn, answers);
    return;
  }
  if((el = t.closest('[data-edit]'))){
    const en = entries.find(x => x.id === el.dataset.edit); if(!en) return;
    if(!draft._edit) ls.set('draft-new-' + CODE, draft);   // park an unfinished new entry
    draft = {_edit: en.id, _date: en.date};
    (en.answers || []).forEach(a => { const q = Q().find(x => x.id === a.id); if(q && q.type !== 'average') draft[a.id] = a.v; });
    ls.set('draft-' + CODE, draft); location.hash = '#today'; route(); window.scrollTo(0, 0);
    return;
  }
  if((el = t.closest('[data-bal]'))){ setBalance(el); return; }   // a tap without moving still counts (e.g. right in the middle)
  if((el = t.closest('[data-clear]'))){
    form.d[el.dataset.clear] = null; saveDraft();
    const y = window.scrollY; route(); window.scrollTo(0, y); return;
  }
  if(t.closest('[data-cancel-edit]')){ endEdit(); location.hash = '#past'; return; }
  if((el = t.closest('[data-del]'))){
    if(!el.dataset.sure){ el.dataset.sure = '1'; el.textContent = 'Tap again to delete'; return; }
    try{ await rpc('journal_delete', {p_code: CODE, p_id: el.dataset.del}); entries = entries.filter(x => x.id !== el.dataset.del); ls.set('entries-' + CODE, entries); route(); toast('Deleted.'); }
    catch(err){ toast('Couldn’t delete. Check your internet.'); }
    return;
  }
  if(t.closest('[data-enable-push]')){ enablePush(); return; }
  if(t.closest('[data-test-push]')){
    try{ await rpc('journal_push_test', {p_code: CODE}); toast('Test sent. It should pop up in a few seconds.'); }
    catch(err){ toast(/wait/i.test(err.message) ? 'Wait a minute before sending another test.' : 'Couldn’t send a test. Try turning the reminder on again.'); ls.set('remind-on-' + CODE, false); route(); }
    return;
  }
});
function updateAvg(id){
  form.qs.filter(x => x.type === 'average' && (x.of || []).includes(id)).forEach(x => {
    const out = document.getElementById('avg-' + x.id), a = avgOf(x);
    if(out) out.innerHTML = a == null ? '–' : a + '<small>/10</small>';
  });
}
function setBalance(el){
  const id = el.dataset.bal; form.d[id] = Number(el.value); saveDraft();
  el.classList.remove('unset');
  const d = document.getElementById('desc-' + id); if(d) d.textContent = balText(form.qs.find(x => x.id === id && visible(x)) || {}, form.d[id]);
  updateAvg(id);
  const c = el.parentElement.querySelector('[data-clear]'); if(c) c.hidden = false;
}
document.addEventListener('input', e => {
  if(e.target.dataset && e.target.dataset.bal){ setBalance(e.target); return; }
  if(isGym() && gymInput(e)) return;
  const id = e.target.dataset && e.target.dataset.in; if(!id) return;
  const q = form.qs.find(x => x.id === id), raw = e.target.value;
  form.d[id] = q && q.type === 'number' ? (raw === '' ? null : Number(raw)) : raw; saveDraft();
});
document.addEventListener('change', e => {
  if(isGym() && gymChange(e)) return;
  if(e.target.id === 'j-date'){ draft._date = e.target.value && e.target.value <= today() ? e.target.value : today(); saveDraft(); }
});
window.addEventListener('online', flushQueue);
document.addEventListener('visibilitychange', () => { if(!document.hidden) flushQueue(); });

/* ---------- start ---------- */
(async function start(){
  route();                       // show the cached version right away
  if(!CODE) return;
  await load(); route();
  flushQueue();
})();
if('serviceWorker' in navigator && /^https?:$/.test(location.protocol)){
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
})();
