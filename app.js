/* MTC Journal v11 (gym tracker for players with config.mode = "gym")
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
  let data = null; try{ data = txt ? JSON.parse(txt) : null; }catch(e){ data = txt; }
  if(!r.ok){ const err = new Error((data && data.message) || ('HTTP ' + r.status)); err.status = r.status; throw err; }
  return data;
}

/* ---------- state ---------- */
let player = ls.get('player-' + CODE, null);       // {name, reminder_hour, config}
let entries = ls.get('entries-' + CODE, []);       // [{id, date, answers:[{id,q,v}], created_at}]
let queue = ls.get('queue-' + CODE, []);           // entries saved offline, not yet sent
let draft = ls.get('draft-' + CODE, {});           // journal draft {qid: value, _date, _edit}
let homework = ls.get('homework-' + CODE, []);     // [{id, title, body, video, questions, due, created_at, answer:{answers, created_at, updated_at}|null}]
let hwDrafts = ls.get('hwdrafts-' + CODE, {});     // {homeworkId: {qid: value}}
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
const visible = q => conds(q).every(c => form.d[c.q] === c.is && form.qs.filter(x => x.id === c.q).some(visible));
const VQ = () => form.qs.filter(visible);
// type "average": the mean of the listed questions that are answered, one decimal
const avgOf = q => { const v = (q.of || []).map(id => form.d[id]).filter(x => typeof x === 'number'); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10 : null; };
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
    player = res.player; entries = res.entries || []; homework = res.homework || []; online = true;
    ls.set('player-' + CODE, player); ls.set('entries-' + CODE, entries); ls.set('homework-' + CODE, homework);
  }catch(e){
    online = false;
    if(e.status === 400 || e.status === 404 || /not found/i.test(e.message)){ player = null; ls.del('player-' + CODE); }
  }
}
async function flushQueue(){
  if(!queue.length) return;
  const left = [];
  for(const e of queue){
    try{ await rpc('journal_save', {p_code: CODE, p_id: e.id, p_date: e.date, p_answers: e.answers}); }
    catch(err){ left.push(e); }
  }
  const sent = queue.length - left.length;
  queue = left; ls.set('queue-' + CODE, queue);
  if(sent){ await load(); route(); toast(sent === 1 ? 'Your offline entry was sent.' : sent + ' offline entries were sent.'); }
}

/* ---------- derived ---------- */
function streak(){
  const D = new Set(allEntries().map(e => e.date)); let n = 0, k = today();
  if(!D.has(k)) k = addDays(k, -1);
  while(D.has(k)){ n++; k = addDays(k, -1); }
  return n;
}
const scaleText = (q, v) => { const s = (q.scale || []).slice().sort((a, b) => b[0] - a[0]).find(x => v >= x[0]); return s ? s[1] : ''; };
// balance slider: -5 (too loose) … 0 (in the middle) … +5 (too tight)
const balText = v => v === 0 ? 'In the middle' : v < 0 ? (v >= -2 ? 'A bit too loose' : 'Too loose, unfocused') : (v <= 2 ? 'A bit too tight' : 'Too tight, tense');
// scale colors: red at the low end, green at 10
const hue = (i, min) => Math.round(120 * (i - min) / (10 - min));
const valueText = (q, v) => {
  if(v == null || v === '') return '';
  if(q.type === 'balance') return typeof v === 'number' ? balText(v) + ' (' + (v > 0 ? '+' : '') + v + ')' : String(v);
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
  const help = q.help ? `<span class="help">${esc(q.help)}</span>` : '';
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
      <input type="range" class="bal${set ? '' : ' unset'}" min="-5" max="5" step="1" value="${set ? v : 0}" data-bal="${esc(q.id)}" aria-label="${esc(q.label)}">
      <div class="ends three"><span>${esc(ends[0])}</span><span>${esc(ends[1])}</span><span>${esc(ends[2])}</span></div>
      <div class="sdesc" id="desc-${esc(q.id)}">${set ? esc(balText(v)) : 'Move the dot to where you were'}</div>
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
   config.gym = {perWeek, warmup:{items:[[name, dose]]}, cardio:{options:[...], dose},
                 workouts:[{id, name, blocks:[{rounds, ex:[{id, name, target, kind: lift|reps|stretch}]}]}]}
   A finished workout is saved as a normal journal entry:
   answers = [{id:'workout', v:name}, {id:'warmup', v:text}, {id:'ex:<id>', q:name, v:{kind, target, sets:[{w, r, done}]}}, {id:'notes'}] */
const G = () => (player && player.config && player.config.gym) || null;
const isGym = () => !!(player && player.config && player.config.mode === 'gym' && G());
let gs = ls.get('gym-' + CODE, null);                // workout in progress {wid, date, warm:{i:true}, cardio, sets:{exId:[{w,r,done}]}, notes, _edit}
let gymAsk = '';                                      // which button is waiting for a second tap (finish / discard)
const saveGs = () => ls.set('gym-' + CODE, gs);
const gWorkout = id => (G().workouts || []).find(w => w.id === id);
const gExes = w => (w.blocks || []).flatMap(b => (b.ex || []).map(x => Object.assign({rounds: b.rounds || 3}, x)));
const isWorkout = e => (e.answers || []).some(a => a.id === 'workout');
const workoutEntries = () => allEntries().filter(isWorkout);
const weekStart = k => addDays(k, -((parse(k).getDay() + 6) % 7));   // weeks run Monday to Sunday
const doneThisWeek = () => { const ws = weekStart(today()); return workoutEntries().filter(e => e.date >= ws && e.date <= addDays(ws, 6)).length; };
const exAns = (e, id) => ((e.answers || []).find(a => a.id === 'ex:' + id) || {}).v;
const doneSets = v => ((v && v.sets) || []).filter(s => s.done);
function lastFor(id, skipId){ return workoutEntries().find(e => e.id !== skipId && doneSets(exAns(e, id)).length); }
function bestW(id, skipId){ let b = 0; workoutEntries().forEach(e => { if(e.id !== skipId) doneSets(exAns(e, id)).forEach(s => { if(+s.w > b) b = +s.w; }); }); return b; }
const fmtSet = (s, kind) => kind === 'stretch' ? 'done' : kind === 'reps' ? (s.r ? s.r + ' reps' : 'done') : ((+s.w ? s.w + ' lbs' : 'body weight') + (s.r ? ' × ' + s.r : ''));
const pipsHtml = (n, of) => `<span class="pips">${Array.from({length: of}, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</span>`;
function nextWorkoutId(){
  const W = G().workouts || [], last = workoutEntries()[0];
  const i = last ? W.findIndex(w => w.name === ((last.answers.find(a => a.id === 'workout') || {}).v)) : -1;
  return W.length ? W[(i + 1) % W.length].id : null;
}
function newSession(wid){
  const s = {wid, date: today(), warm: {}, cardio: null, sets: {}, notes: ''};
  gExes(gWorkout(wid)).forEach(x => { s.sets[x.id] = Array.from({length: x.rounds}, () => ({w: '', r: '', done: false})); });
  return s;
}
function viewGymHome(){
  const g = G(), per = g.perWeek || 3, n = doneThisWeek(), nextId = nextWorkoutId(), W = g.workouts || [];
  const cards = W.map(w => {
    const last = workoutEntries().find(e => (e.answers.find(a => a.id === 'workout') || {}).v === w.name), nx = w.id === nextId && !gs;
    return `<div class="card wk${nx ? ' next' : ''}"><div class="wkh"><b>${esc(w.name)}</b>${nx ? '<span class="tag">Next up</span>' : ''}</div>
      <ul>${gExes(w).filter(x => x.kind !== 'stretch').map(x => `<li>${esc(x.name)} <span class="mute">· ${esc(x.target || '')}</span></li>`).join('')}</ul>
      <div class="mute" style="font-size:13px">${last ? 'Last done ' + esc(fmt(last.date)) : 'Not done yet'}</div>
      <button class="btn ${nx ? 'pri' : ''} wide" data-gstart="${esc(w.id)}"${gs ? ' disabled' : ''}>Start ${esc(w.name)}</button></div>`;
  }).join('');
  return `<div class="head"><h1>${esc(player.config.title || 'Gym')}</h1>
      <p>${esc(player.config.intro || 'Pick a workout, log every set, finish it. ' + per + ' workouts a week.')}</p>
      <div class="week"><b>${Math.min(n, per)}/${per}</b>${pipsHtml(n, per)}<span>${n >= per ? 'workouts done this week. Week done, nice work.' : 'workouts done this week'}</span></div>
      <p class="mute" style="font-size:13px;margin-top:6px">Weeks run Monday to Sunday.</p>
    </div>
    ${hwBanner()}
    ${gs ? `<div class="card hwnote"><span><b>${esc((gWorkout(gs.wid) || {}).name || 'Workout')} is in progress</b><span class="mute">${gs._edit ? 'Editing a saved workout' : 'Started ' + esc(fmt(gs.date))}</span></span><a class="btn pri sm" href="#gym">Continue</a></div>` : ''}
    ${cards}
    ${!online ? '<p class="mute" style="font-size:14px">You’re offline. Workouts are saved on this phone and sent when you’re back online.</p>' : ''}`;
}
function viewSession(){
  const g = G(), w = gWorkout(gs.wid);
  if(!w){ gs = null; saveGs(); return viewGymHome(); }
  const X = gExes(w), all = X.reduce((a, x) => a + x.rounds, 0), fin = X.reduce((a, x) => a + (gs.sets[x.id] || []).filter(s => s.done).length, 0);
  const WU = (g.warmup && g.warmup.items) || [], wDone = WU.filter((_, i) => gs.warm[i]).length, C = g.cardio || {};
  const warm = WU.length ? `<details class="card warm"${wDone < WU.length ? ' open' : ''}><summary><b>Warm-up</b><span class="mute">${wDone}/${WU.length}${gs.cardio ? ' · ' + esc(gs.cardio) : ''}</span></summary>
      <p class="mute" style="font-size:14px;margin:8px 0 4px">${esc((g.warmup && g.warmup.title) || 'Dynamic stretching, 5 min')}</p>
      ${WU.map(([name, dose], i) => `<button type="button" class="chk${gs.warm[i] ? ' on' : ''}" data-gwarm="${i}" aria-pressed="${!!gs.warm[i]}"><i></i><span>${esc(name)}<small>${esc(dose || '')}</small></span></button>`).join('')}
      ${(C.options || []).length ? `<p class="mute" style="font-size:14px;margin:14px 0 6px">${esc(C.title || 'Raise your heart rate')}: pick one${C.dose ? ', ' + esc(C.dose) : ''}</p>
      <div class="seg">${C.options.map(o => `<button type="button" data-gcardio="${esc(o)}" aria-pressed="${gs.cardio === o}">${esc(o)}</button>`).join('')}</div>` : ''}</details>` : '';
  const blocks = (w.blocks || []).map((b, bi) => `<div class="card block"><div class="bhd"><b>Circuit ${bi + 1}</b><span class="mute">Do ${b.rounds || 3} rounds</span></div>
    ${(b.ex || []).map(x => exHtml(Object.assign({rounds: b.rounds || 3}, x))).join('')}</div>`).join('');
  const sure = a => gymAsk === a;
  return `<a class="back" href="#today">‹ Gym</a>
    <div class="head"><h1>${esc(w.name)}</h1><p>${fin} of ${all} sets done${gs._edit ? ' · editing' : ''}</p></div>
    <div class="card"><div class="date"><span class="mute">Date</span><input type="date" id="g-date" value="${esc(gs.date)}" max="${today()}"></div></div>
    ${warm}${blocks}
    <div class="card"><label class="q" style="margin:0"><span class="lbl">Notes</span>
      <textarea class="line" data-gnotes rows="3" placeholder="How did it feel? Anything to tell Bendix?">${esc(gs.notes || '')}</textarea></label>
      <button class="btn pri wide" data-gfinish>${sure('finish') ? (fin ? 'Not every set is done. Tap again to finish' : 'Log at least one set first') : gs._edit ? 'Save changes' : 'Finish workout'}</button>
      <button class="btn wide" data-gdiscard style="margin-top:10px">${sure('discard') ? (gs._edit ? 'Tap again to stop editing' : 'Tap again to discard this workout') : gs._edit ? 'Cancel' : 'Discard workout'}</button></div>`;
}
function exHtml(x){
  const sets = gs.sets[x.id] || [], last = lastFor(x.id, gs._edit), lv = last && exAns(last, x.id), best = bestW(x.id, gs._edit);
  const head = `<div class="gxh"><b>${esc(x.name)}</b><span class="mute">${esc(x.target || '')}${last ? ' · last time ' + esc(fmt(last.date)) : ''}</span>
    ${x.video ? `<a class="linkbtn" href="${esc(x.video)}" target="_blank" rel="noopener">Video</a>` : ''}</div>`;
  if(x.kind === 'stretch'){
    return `<div class="gx">${head}<div class="rounds">${sets.map((s, i) => `<button type="button" class="chk round${s.done ? ' on' : ''}" data-gset="${esc(x.id)}" data-i="${i}" aria-pressed="${s.done}"><i></i><span>Round ${i + 1}</span></button>`).join('')}</div></div>`;
  }
  const lift = x.kind !== 'reps';
  const rows = sets.map((s, i) => {
    const ls_ = lv && (lv.sets || [])[i], ldone = ls_ && ls_.done, pr = lift && s.done && best > 0 && +s.w > best;
    return `<span class="rn">${i + 1}</span>
      <span class="lt">${ldone ? esc(fmtSet(ls_, x.kind)) : '–'}${pr ? ' <span class="tag pr">PR</span>' : ''}</span>
      ${lift ? `<input class="${s.done ? 'fin' : ''}" type="number" inputmode="decimal" min="0" step="any" data-gw="${esc(x.id)}" data-k="w" data-i="${i}" value="${esc(s.w)}" placeholder="${ldone && +ls_.w ? esc(ls_.w) : 'lbs'}" aria-label="Round ${i + 1} weight in lbs">` : ''}
      <input class="${s.done ? 'fin' : ''}" type="number" inputmode="numeric" min="0" step="1" data-gw="${esc(x.id)}" data-k="r" data-i="${i}" value="${esc(s.r)}" placeholder="${ldone && ls_.r ? esc(ls_.r) : 'reps'}" aria-label="Round ${i + 1} reps">
      <button type="button" class="ck${s.done ? ' on' : ''}" data-gset="${esc(x.id)}" data-i="${i}" aria-pressed="${s.done}" aria-label="Round ${i + 1} done"></button>`;
  }).join('');
  return `<div class="gx">${head}<div class="sg ${lift ? 'lift' : 'reps'}"><span class="h">Round</span><span class="h">Last time</span>${lift ? '<span class="h">lbs</span>' : ''}<span class="h">Reps</span><span></span>${rows}</div></div>`;
}
function workoutCard(e){
  const A = e.answers || [], name = (A.find(a => a.id === 'workout') || {}).v, warm = (A.find(a => a.id === 'warmup') || {}).v, notes = (A.find(a => a.id === 'notes') || {}).v;
  const lines = A.filter(a => a.id.indexOf('ex:') === 0 && a.v && a.v.kind !== 'stretch' && doneSets(a.v).length)
    .map(a => `<dt>${esc(a.q)}</dt><dd>${doneSets(a.v).map(s => esc(fmtSet(s, a.v.kind))).join(' · ')}</dd>`).join('');
  const st = A.filter(a => a.id.indexOf('ex:') === 0 && a.v && a.v.kind === 'stretch'), stDone = st.filter(a => doneSets(a.v).length).length;
  return `<article class="entry"><div class="h"><span><b>${esc(fmt(e.date))}</b> <span class="tag">${esc(name || 'Workout')}</span>${e.pending ? ' <span class="pending">· not sent yet</span>' : ''}</span></div>
    <dl>${warm ? `<dt>Warm-up</dt><dd>${esc(warm)}</dd>` : ''}${lines}${st.length ? `<dt>Stretches</dt><dd>${stDone} of ${st.length} done</dd>` : ''}${notes ? `<dt>Notes</dt><dd>${esc(notes)}</dd>` : ''}</dl>
    ${e.pending ? '' : `<div class="acts"><button class="linkbtn" data-gedit="${esc(e.id)}">Edit</button><button class="linkbtn" data-del="${esc(e.id)}">Delete</button></div>`}</article>`;
}
function viewGymPast(){
  const list = workoutEntries();
  const head = `<div class="head"><h1>Archive</h1></div>${folders('journal')}`;
  if(!list.length) return head + `<p class="mute">Your workouts show up here after you finish the first one.</p>`;
  return head + list.map(workoutCard).join('');
}
async function finishWorkout(btn){
  const w = gWorkout(gs.wid), X = gExes(w), g = G(), WU = (g.warmup && g.warmup.items) || [];
  const answers = [{id: 'workout', q: 'Workout', v: w.name}];
  if(WU.length || gs.cardio) answers.push({id: 'warmup', q: 'Warm-up', v: WU.filter((_, i) => gs.warm[i]).length + ' of ' + WU.length + ' stretches' + (gs.cardio ? ' · ' + gs.cardio : '')});
  X.forEach(x => answers.push({id: 'ex:' + x.id, q: x.name, v: {kind: x.kind || 'lift', target: x.target || '', sets: (gs.sets[x.id] || []).map(s => ({w: s.w === '' ? null : Number(s.w), r: s.r === '' ? null : Number(s.r), done: !!s.done}))}}));
  if((gs.notes || '').trim()) answers.push({id: 'notes', q: 'Notes', v: gs.notes.trim()});
  btn.disabled = true; btn.textContent = 'Saving…';
  if(gs._edit){
    try{
      await rpc('journal_update', {p_code: CODE, p_id: gs._edit, p_date: gs.date, p_answers: answers});
      entries = entries.map(x => x.id === gs._edit ? Object.assign({}, x, {date: gs.date, answers}) : x); ls.set('entries-' + CODE, entries);
      gs = null; saveGs(); location.hash = '#past'; toast('Changes saved.');
    }catch(err){ btn.disabled = false; btn.textContent = 'Save changes'; toast('Couldn’t save the changes. Check your internet and try again.'); }
    return;
  }
  const entry = {id: uuid(), date: gs.date, answers, created_at: new Date().toISOString()};
  try{
    await rpc('journal_save', {p_code: CODE, p_id: entry.id, p_date: entry.date, p_answers: answers});
    entries.unshift(entry); ls.set('entries-' + CODE, entries);
  }catch(err){
    if(err.status && err.status < 500){ btn.disabled = false; btn.textContent = 'Finish workout'; toast('Couldn’t save: ' + err.message); return; }
    queue.push(entry); ls.set('queue-' + CODE, queue);
  }
  gs = null; saveGs();
  const n = doneThisWeek(), per = G().perWeek || 3;
  location.hash = '#today'; route(); window.scrollTo({top: 0, behavior: 'smooth'});
  toast(n >= per ? 'Workout saved. ' + Math.min(n, per) + '/' + per + ': week done!' : 'Workout saved. ' + n + '/' + per + ' this week.');
}
function gymClick(t){
  let el;
  if((el = t.closest('[data-gstart]'))){ gs = newSession(el.dataset.gstart); gymAsk = ''; saveGs(); location.hash = '#gym'; return true; }
  if((el = t.closest('[data-gwarm]'))){ const i = el.dataset.gwarm; gs.warm[i] = !gs.warm[i]; saveGs(); redraw(); return true; }
  if((el = t.closest('[data-gcardio]'))){ gs.cardio = gs.cardio === el.dataset.gcardio ? null : el.dataset.gcardio; saveGs(); redraw(); return true; }
  if((el = t.closest('[data-gset]'))){
    const x = gExes(gWorkout(gs.wid)).find(y => y.id === el.dataset.gset), s = gs.sets[x.id][+el.dataset.i];
    s.done = !s.done;
    if(s.done && x.kind !== 'stretch'){   // an empty box takes last time's number (the gray one)
      const last = lastFor(x.id, gs._edit), ls_ = last && (exAns(last, x.id).sets || [])[+el.dataset.i];
      if(s.w === '' && ls_ && ls_.done && ls_.w != null && x.kind !== 'reps') s.w = String(ls_.w);
      if(s.r === '' && ls_ && ls_.done && ls_.r != null) s.r = String(ls_.r);
    }
    gymAsk = ''; saveGs(); redraw(); return true;
  }
  if(t.closest('[data-gfinish]')){
    const X = gExes(gWorkout(gs.wid)), fin = X.reduce((a, x) => a + gs.sets[x.id].filter(s => s.done).length, 0), all = X.reduce((a, x) => a + x.rounds, 0);
    if(!fin){ gymAsk = 'finish'; redraw(); return true; }
    if(fin < all && gymAsk !== 'finish'){ gymAsk = 'finish'; redraw(); return true; }
    gymAsk = ''; finishWorkout(t.closest('[data-gfinish]')); return true;
  }
  if(t.closest('[data-gdiscard]')){
    if(gymAsk !== 'discard'){ gymAsk = 'discard'; redraw(); return true; }
    const wasEdit = gs._edit; gs = null; gymAsk = ''; saveGs(); location.hash = wasEdit ? '#past' : '#today'; toast(wasEdit ? 'No changes saved.' : 'Workout discarded.'); return true;
  }
  if((el = t.closest('[data-gedit]'))){
    const en = entries.find(x => x.id === el.dataset.gedit); if(!en) return true;
    if(gs && !gs._edit){ toast('Finish or discard the workout in progress first.'); return true; }
    const w = (G().workouts || []).find(y => y.name === (en.answers.find(a => a.id === 'workout') || {}).v);
    if(!w){ toast('This workout isn’t in your plan anymore, so it can’t be edited.'); return true; }
    gs = newSession(w.id); gs.date = en.date; gs._edit = en.id;
    en.answers.forEach(a => {
      if(a.id === 'notes') gs.notes = a.v;
      if(a.id.indexOf('ex:') === 0 && gs.sets[a.id.slice(3)]) gs.sets[a.id.slice(3)] = gs.sets[a.id.slice(3)].map((s, i) => { const o = (a.v.sets || [])[i]; return o ? {w: o.w == null ? '' : String(o.w), r: o.r == null ? '' : String(o.r), done: !!o.done} : s; });
    });
    const wa = (en.answers.find(a => a.id === 'warmup') || {}).v || '';
    ((G().cardio || {}).options || []).forEach(o => { if(wa.indexOf('· ' + o) >= 0) gs.cardio = o; });
    const m = wa.match(/^(\d+) of/); if(m) for(let i = 0; i < +m[1]; i++) gs.warm[i] = true;
    gymAsk = ''; saveGs(); location.hash = '#gym'; return true;
  }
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
    if(err.status && err.status < 500){ btn.disabled = false; btn.textContent = 'Save entry'; toast('Couldn’t save: ' + err.message); return; }
    queue.push(entry); ls.set('queue-' + CODE, queue);
    toast('No internet. Saved on this phone, it gets sent later.');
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
    location.hash = first ? '#homework' : '#past/hw';
    toast(first ? 'Homework handed in. Nice work.' : 'Changes saved.');
  }catch(err){
    btn.disabled = false; btn.textContent = btn.dataset.label;
    toast('Couldn’t hand it in. Check your internet and try again. Your answers are kept.');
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
      form.qs.filter(x => x.clear && conds(x).some(c => c.q === id && d[id] !== c.is)).forEach(x => { delete d[x.id]; }); saveDraft();
      const y = window.scrollY; route(); window.scrollTo(0, y); return;
    }
    form.qs.filter(x => x.type === 'average' && (x.of || []).includes(id)).forEach(x => {
      const out = document.getElementById('avg-' + x.id), a = avgOf(x);
      if(out) out.innerHTML = a == null ? '–' : a + '<small>/10</small>';
    });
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
function setBalance(el){
  const id = el.dataset.bal; form.d[id] = Number(el.value); saveDraft();
  el.classList.remove('unset');
  const d = document.getElementById('desc-' + id); if(d) d.textContent = balText(form.d[id]);
  const c = el.parentElement.querySelector('[data-clear]'); if(c) c.hidden = false;
}
document.addEventListener('input', e => {
  if(e.target.dataset && e.target.dataset.bal){ setBalance(e.target); return; }
  if(gs && e.target.dataset && e.target.dataset.gw){ const d = e.target.dataset; gs.sets[d.gw][+d.i][d.k] = e.target.value; saveGs(); return; }
  if(gs && e.target.hasAttribute && e.target.hasAttribute('data-gnotes')){ gs.notes = e.target.value; saveGs(); return; }
  const id = e.target.dataset && e.target.dataset.in; if(!id) return;
  const q = form.qs.find(x => x.id === id), raw = e.target.value;
  form.d[id] = q && q.type === 'number' ? (raw === '' ? null : Number(raw)) : raw; saveDraft();
});
document.addEventListener('change', e => {
  if(e.target.id === 'g-date' && gs){ gs.date = e.target.value && e.target.value <= today() ? e.target.value : today(); saveGs(); return; }
  if(e.target.id === 'j-date'){ draft._date = e.target.value && e.target.value <= today() ? e.target.value : today(); saveDraft(); }
});
window.addEventListener('online', flushQueue);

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
