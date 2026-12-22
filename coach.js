/* MTC Coach v9 (Bendix only)
   Open with the coach link: …/mtc-journal/coach.html?c=COACHCODE
   - Players: everyone with a journal, with a short summary
   - One player: all journal entries and all homework with answers
   - Homework builder: title, task, video, due date, questions (all required) → shows up in the player's app */
(function(){
'use strict';
const CFG = window.JOURNAL || {};
const app = document.getElementById('app');

/* ---------- helpers ---------- */
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2, '0');
const dkey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const today = () => dkey(new Date());
const parse = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const fmt = k => parse(k).toLocaleDateString('en-US', {weekday:'short', month:'short', day:'numeric'});
const fmtTs = ts => ts ? fmt(dkey(new Date(ts))) : '';
const daysAgo = k => { const n = Math.round((parse(today()) - parse(k)) / 864e5); return n === 0 ? 'today' : n === 1 ? 'yesterday' : n + ' days ago'; };
const ls = {
  get(k, d){ try{ const v = localStorage.getItem('mtcc-' + k); return v == null ? d : JSON.parse(v); }catch(e){ return d; } },
  set(k, v){ try{ localStorage.setItem('mtcc-' + k, JSON.stringify(v)); }catch(e){} },
  del(k){ try{ localStorage.removeItem('mtcc-' + k); }catch(e){} }
};
const toastEl = document.getElementById('toast');
function toast(m){ toastEl.textContent = m; toastEl.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => toastEl.hidden = true, 3200); }
const ytId = url => { const m = String(url || '').match(/(?:youtu\.be\/|[?&]v=|embed\/|shorts\/|live\/)([\w-]{11})/); return m ? m[1] : null; };

/* ---------- coach code (kept on this device, removed from the address bar) ---------- */
const urlC = new URLSearchParams(location.search).get('c');
if(urlC){ ls.set('code', urlC.trim()); history.replaceState(null, '', location.pathname + location.hash); }
const CC = (urlC || ls.get('code', '') || '').trim();

async function rpc(fn, body){
  const headers = {'apikey': CFG.supabaseKey, 'Content-Type': 'application/json'};
  if(String(CFG.supabaseKey || '').indexOf('eyJ') === 0) headers.Authorization = 'Bearer ' + CFG.supabaseKey;
  const r = await fetch(CFG.supabaseUrl + '/rest/v1/rpc/' + fn, {method: 'POST', headers, body: JSON.stringify(Object.assign({p_coach: CC}, body || {}))});
  const txt = await r.text();
  let data = null; try{ data = txt ? JSON.parse(txt) : null; }catch(e){ data = txt; }
  if(!r.ok){ const err = new Error((data && data.message) || ('HTTP ' + r.status)); err.status = r.status; throw err; }
  return data;
}

/* ---------- answer formatting (same as the player app) ---------- */
const balText = (q, v) => { const bit = Math.abs(v) <= (q.range || 5) * .4;
  return (q.score ? (10 - Math.abs(v)) + '/10 · ' : '') + (v === 0 ? 'In the middle' : v < 0 ? (bit ? 'A bit too loose' : 'Too loose, unfocused') : (bit ? 'A bit too tight' : 'Too tight, tense')); };
const valueText = (q, v) => {
  if(v == null || v === '') return '';
  if(q.type === 'balance') return typeof v === 'number' ? balText(q, v) + ' (' + (v > 0 ? '+' : '') + v + ')' : String(v);
  if(typeof v === 'boolean' || q.type === 'yesno') return v === true ? 'Yes' : v === false ? 'No' : String(v);
  if(q.type === 'scale' || q.type === 'average') return v + '/10';
  if(q.type === 'number') return v + (q.unit ? ' ' + q.unit : '');
  return String(v);
};
const answersList = (A, qs, skip) => {
  const qOf = id => (qs || []).find(q => q.id === id) || {type: 'text'};
  // a question with noText (e.g. "No frustration") shows just that line when the answer is No
  return `<dl>${(A || []).filter(a => a !== skip && a.v != null && a.v !== '').map(a => { const q = qOf(a.id);
    return q.noText && a.v === false ? `<dt>${esc(q.noText)}</dt>` : `<dt>${esc(a.q)}</dt><dd>${esc(valueText(q, a.v))}</dd>`; }).join('')}</dl>`;
};

/* ---------- state ---------- */
let players = ls.get('players', []);
let cur = null;            // {player, entries, homework} of the open player
let B = null;              // homework builder state

async function loadPlayers(){ players = await rpc('coach_overview'); ls.set('players', players); }
async function loadPlayer(id){ cur = await rpc('coach_player', {p_player: id}); return cur; }

/* ---------- views: players ---------- */
function viewLocked(msg){
  return `<div class="head"><h1>Coach</h1><p>${esc(msg || 'Open your personal coach link. It looks like …/mtc-journal/coach.html?c=…')}</p></div>`;
}
function viewPlayers(){
  const t = today();
  return `<div class="head"><h1>Players</h1><p>Tap a player to see their journal and homework, or give new homework.</p></div>
    ${players.map(p => `<a class="card pcard" href="#p/${esc(p.id)}">
      <b>${esc(p.name)}${p.active ? '' : ' <span class="tag">paused</span>'}</b>
      <span class="mute">${p.last_entry ? 'Last journal ' + esc(fmt(p.last_entry)) + ' (' + esc(daysAgo(p.last_entry)) + ')' : 'No journal entries yet'}${p.last_entry && p.last_entry < addDays(t, -3) ? ' <span class="warn">· quiet</span>' : ''}</span>
      <span class="chips"><span class="chip">${p.entries} journal ${p.entries === 1 ? 'entry' : 'entries'}</span>
        <span class="chip${p.hw_open ? ' open' : ''}">${p.hw_open} homework open</span>
        <span class="chip">${p.hw_done} done</span></span>
      <span class="go" aria-hidden="true">›</span></a>`).join('')}`;
}
function addDays(k, n){ const d = parse(k); d.setDate(d.getDate() + n); return dkey(d); }

/* ---------- views: one player ---------- */
function chartFor(list, qs, hid){
  const hq = qs.find(q => q.id === hid); if(!hq) return '';
  const pts = list.map(e => ({e, v: ((e.answers || []).find(a => a.id === hid) || {}).v})).filter(p => typeof p.v === 'number').slice(0, 30).reverse();
  if(pts.length < 2) return '';
  const W = 600, H = 150, P = 24, X = i => P + i * (W - 2 * P) / (pts.length - 1), Y = v => H - 20 - (v / 10) * (H - 36);
  const avg = Math.round(pts.reduce((a, p) => a + p.v, 0) / pts.length * 10) / 10;
  return `<div class="card chart"><b>${esc(hq.short || hq.label)}</b> <span class="mute" style="font-size:14px">· average ${avg}</span>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Last ${pts.length} ratings">
      ${[0, 5, 10].map(v => `<line x1="${P}" x2="${W - P}" y1="${Y(v)}" y2="${Y(v)}" stroke="rgba(255,255,255,.14)"/><text x="${P - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="12" fill="#A6B1C8">${v}</text>`).join('')}
      <polyline points="${pts.map((p, i) => X(i).toFixed(1) + ',' + Y(p.v).toFixed(1)).join(' ')}" fill="none" stroke="#7FAEF7" stroke-width="2.4" stroke-linejoin="round"/>
      ${pts.map((p, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="4" fill="#7FAEF7"><title>${esc(fmt(p.e.date))}: ${p.v}/10</title></circle>`).join('')}
    </svg><div class="mute" style="font-size:13px">Last ${pts.length} entries</div></div>`;
}
function playerHead(folder){
  const p = cur.player, open = cur.homework.filter(h => !h.answer).length;
  return `<a class="back" href="#players">‹ Players</a>
    <div class="head"><h1>${esc(p.name)}</h1>
      <p>${cur.entries.length} ${(p.config || {}).mode === 'gym' ? (cur.entries.length === 1 ? 'workout' : 'workouts') : 'journal ' + (cur.entries.length === 1 ? 'entry' : 'entries')} ·${cur.homework.length} homework · reminder ${p.reminder_on ? 'on' : 'not turned on yet'}</p></div>
    <div class="row" style="margin-top:12px"><a class="btn pri sm" href="#new/${esc(p.id)}">+ New homework</a><button class="btn sm" data-copy-link>Copy ${esc(p.name)}’s link</button></div>
    <div class="seg folders" role="tablist">
      <a role="tab" href="#p/${esc(p.id)}" aria-selected="${folder === 'journal'}">${(p.config || {}).mode === 'gym' ? 'Workouts' : 'Journal'} <small>${cur.entries.length}</small></a>
      <a role="tab" href="#p/${esc(p.id)}/hw" aria-selected="${folder === 'hw'}">Homework <small>${cur.homework.length}${open ? ' · ' + open + ' open' : ''}</small></a></div>`;
}
/* gym players (config.mode = "gym"): workouts instead of journal answers */
const doneSets = v => ((v && v.sets) || []).filter(s => s.done);
const fmtSet = (s, kind) => kind === 'reps' ? (s.r ? s.r + ' reps' : 'done') : ((+s.w ? s.w + ' lbs' : 'body weight') + (s.r ? ' × ' + s.r : ''));
function viewGymWorkouts(){
  const C = cur.player.config || {}, per = (C.gym && C.gym.perWeek) || 3, list = cur.entries.filter(e => (e.answers || []).some(a => a.id === 'workout'));
  const t = today(), ws = addDays(t, -((parse(t).getDay() + 6) % 7));
  const wk = k => { const s = addDays(k, -((parse(k).getDay() + 6) % 7)); return list.filter(e => e.date >= s && e.date <= addDays(s, 6)).length; };
  const weeks = Array.from({length: 6}, (_, i) => addDays(ws, -7 * i)).map(s => `<span class="chip${wk(s) >= per ? ' done' : wk(s) ? ' open' : ''}">${i0(s)}: ${wk(s)}/${per}</span>`).join('');
  function i0(s){ return s === ws ? 'This week' : 'Week of ' + parse(s).toLocaleDateString('en-US', {month: 'short', day: 'numeric'}); }
  return playerHead('journal') + `<div class="card"><b>Workouts per week</b> <span class="mute" style="font-size:14px">· goal ${per}</span><div class="chips" style="margin-top:10px">${weeks}</div></div>` +
    (list.length ? list.map(e => {
      const A = e.answers || [], g = k => (A.find(a => a.id === k) || {}).v;
      const lines = A.filter(a => a.id.indexOf('ex:') === 0 && a.v && a.v.kind !== 'stretch' && doneSets(a.v).length)
        .map(a => `<dt>${esc(a.q)}</dt><dd>${doneSets(a.v).map(s => esc(fmtSet(s, a.v.kind))).join(' · ')}</dd>`).join('');
      const st = A.filter(a => a.id.indexOf('ex:') === 0 && a.v && a.v.kind === 'stretch'), skipped = A.filter(a => a.id.indexOf('ex:') === 0 && a.v && a.v.kind !== 'stretch' && !doneSets(a.v).length).map(a => a.q);
      return `<article class="entry"><div class="h"><span><b>${esc(fmt(e.date))}</b> <span class="tag">${esc(g('workout') || 'Workout')}</span></span></div>
        <div class="mute" style="font-size:13px">Logged ${esc(fmtTs(e.created_at))}${e.updated_at ? ' · changed ' + esc(fmtTs(e.updated_at)) : ''}</div>
        <dl>${g('warmup') ? `<dt>Warm-up</dt><dd>${esc(g('warmup'))}</dd>` : ''}${lines}${st.length ? `<dt>Stretches</dt><dd>${st.filter(a => doneSets(a.v).length).length} of ${st.length} done</dd>` : ''}${skipped.length ? `<dt>Skipped</dt><dd>${esc(skipped.join(', '))}</dd>` : ''}${g('notes') ? `<dt>Notes</dt><dd>${esc(g('notes'))}</dd>` : ''}</dl></article>`;
    }).join('') : '<p class="mute">No workouts logged yet.</p>');
}
function viewPlayerJournal(){
  if((cur.player.config || {}).mode === 'gym') return viewGymWorkouts();
  const C = cur.player.config || {}, qs = C.questions || [], list = cur.entries;
  const hl = Array.isArray(C.headline) ? C.headline : C.headline ? [C.headline] : [];
  if(!list.length) return playerHead('journal') + `<p class="mute">No journal entries yet.</p>`;
  return playerHead('journal') + hl.map(h => chartFor(list, qs, h)).join('') + list.map(e => {
    const A = e.answers || [], top = hl.map(h => A.find(a => a.id === h)).find(Boolean), type = A.find(a => a.id === 'type');
    // the headline number (e.g. "How present was I?") shows labelled in the corner AND in its place in the list
    const tq = top && qs.find(q => q.id === top.id), tl = tq ? (tq.short || tq.label) : top && top.q;
    return `<article class="entry"><div class="h"><span><b>${esc(fmt(e.date))}</b>${type ? ` <span class="tag">${esc(type.v)}</span>` : ''}</span>
      ${top && typeof top.v === 'number' ? `<span class="score">${tl ? `<small class="lbl">${esc(tl)}</small> ` : ''}${top.v}<small>/10</small></span>` : ''}</div>
      <div class="mute" style="font-size:13px">Written ${esc(fmtTs(e.created_at))}${e.updated_at ? ' · changed ' + esc(fmtTs(e.updated_at)) : ''}</div>
      ${answersList(A.filter(a => a !== type), qs)}</article>`;
  }).join('');
}
function hwStatus(h){
  if(h.answer) return `<span class="chip done">Handed in ${esc(fmtTs(h.answer.created_at))}</span>`;
  if(h.due && h.due < today()) return `<span class="chip late">Late · was due ${esc(fmt(h.due))}</span>`;
  return `<span class="chip open">Not done yet${h.due ? ' · due ' + esc(fmt(h.due)) : ''}</span>`;
}
function viewPlayerHw(){
  const list = cur.homework;
  if(!list.length) return playerHead('hw') + `<p class="mute">No homework yet. Tap “New homework” to give the first one.</p>`;
  return playerHead('hw') + list.map(h => `<article class="entry">
    <div class="h"><span><b>${esc(h.title)}</b></span></div>
    <div class="chips" style="margin-top:6px">${hwStatus(h)}<span class="chip">given ${esc(fmtTs(h.created_at))}</span>${h.video ? '<span class="chip">video</span>' : ''}</div>
    ${h.answer ? `${h.answer.updated_at ? `<div class="mute" style="font-size:13px;margin-top:6px">Answers changed ${esc(fmtTs(h.answer.updated_at))}</div>` : ''}${answersList(h.answer.answers, h.questions)}`
      : `<details class="qs"><summary>${(h.questions || []).length} questions</summary><ol>${(h.questions || []).map(q => `<li>${esc(q.label)}</li>`).join('')}</ol></details>`}
    <div class="acts"><a class="linkbtn" href="#edit/${esc(cur.player.id)}/${esc(h.id)}">Edit</a><button class="linkbtn" data-hide="${esc(h.id)}">Remove from app</button></div></article>`).join('');
}

/* ---------- homework builder ---------- */
const TYPES = [['text', 'Written answer'], ['scale1', 'Scale 1–10'], ['scale0', 'Scale 0–10'], ['yesno', 'Yes / No'], ['choice', 'Pick one']];
const newQ = () => ({id: 'q' + Math.random().toString(36).slice(2, 8), kind: 'text', label: '', options: '', lo: '', hi: '', desc: '', hint: ''});
// question in the database → builder row
function toRow(q){
  const kind = q.type === 'scale' ? (q.min === 1 ? 'scale1' : 'scale0') : q.type === 'yesno' || q.type === 'choice' ? q.type : 'text';
  return {id: q.id, kind, label: q.label || '', options: (q.options || []).join('\n'),
    lo: (q.ends || [])[0] || '', hi: (q.ends || [])[1] || '',
    desc: (q.scale || []).slice().sort((a, b) => a[0] - b[0]).map(s => s[0] + ': ' + s[1]).join('\n'), hint: q.placeholder || ''};
}
// builder row → question for the player app (every question is required)
function toQ(r){
  const q = {id: r.id, label: r.label.trim(), required: true};
  if(r.kind === 'scale1' || r.kind === 'scale0'){
    const min = r.kind === 'scale1' ? 1 : 0;
    Object.assign(q, {type: 'scale', min});
    if(r.lo.trim() || r.hi.trim()) q.ends = [r.lo.trim() || String(min), r.hi.trim() || '10'];
    const lines = r.desc.split('\n').map(s => s.trim()).filter(Boolean), sc = [];
    lines.forEach((s, i) => { const m = s.match(/^(\d{1,2})\s*[:.)-]\s*(.+)$/); const n = m ? Number(m[1]) : min + i, t = m ? m[2] : s; if(n >= min && n <= 10) sc.push([n, t]); });
    if(sc.length) q.scale = sc;
  } else if(r.kind === 'yesno') q.type = 'yesno';
  else if(r.kind === 'choice'){ q.type = 'choice'; q.options = r.options.split('\n').map(s => s.trim()).filter(Boolean); }
  else { q.type = 'text'; q.rows = 4; if(r.hint.trim()) q.placeholder = r.hint.trim(); }
  return q;
}
function startBuilder(pid, h){
  const key = 'draft-' + pid + '-' + (h ? h.id : 'new');
  const saved = ls.get(key, null);
  B = saved || {key, pid, id: h ? h.id : null, title: h ? h.title : '', body: h ? h.body || '' : '', video: h ? h.video || '' : '',
    due: h ? h.due || '' : '', rows: h ? (h.questions || []).map(toRow) : [newQ()]};
  B.key = key; B.answered = !!(h && h.answer);
}
const saveB = () => ls.set(B.key, B);
function rowHtml(r, i, n){
  const scale = r.kind === 'scale1' || r.kind === 'scale0', min = r.kind === 'scale1' ? 1 : 0;
  return `<div class="card brow" data-row="${i}">
    <div class="bhead"><b>Question ${i + 1}</b><span class="bctl">
      <button class="icon" data-mv="-1" data-i="${i}" ${i ? '' : 'disabled'} aria-label="Move up">↑</button>
      <button class="icon" data-mv="1" data-i="${i}" ${i < n - 1 ? '' : 'disabled'} aria-label="Move down">↓</button>
      <button class="icon" data-rm="${i}" aria-label="Delete question">✕</button></span></div>
    <label class="q"><span class="help">Type</span>
      <select class="field" data-f="kind" data-i="${i}">${TYPES.map(([v, l]) => `<option value="${v}"${v === r.kind ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="q"><span class="help">Question</span><textarea class="line" rows="2" data-f="label" data-i="${i}" placeholder="What do you want him to answer?">${esc(r.label)}</textarea></label>
    ${r.kind === 'choice' ? `<label class="q"><span class="help">Answers to pick from, one per line</span><textarea class="line" rows="3" data-f="options" data-i="${i}" placeholder="Practice&#10;Match">${esc(r.options)}</textarea></label>` : ''}
    ${r.kind === 'text' ? `<label class="q"><span class="help">Hint inside the answer box (optional)</span><input class="field" data-f="hint" data-i="${i}" value="${esc(r.hint)}" placeholder="Write a few sentences"></label>` : ''}
    ${scale ? `<div class="row2"><label class="q"><span class="help">Label under ${min} (optional)</span><input class="field" data-f="lo" data-i="${i}" value="${esc(r.lo)}" placeholder="Not at all"></label>
      <label class="q"><span class="help">Label under 10 (optional)</span><input class="field" data-f="hi" data-i="${i}" value="${esc(r.hi)}" placeholder="Completely"></label></div>
      <label class="q"><span class="help">What each number means (optional). One per line, like “${min}: …”. Shows under the buttons when he taps a number.</span>
      <textarea class="line" rows="5" data-f="desc" data-i="${i}" placeholder="${min}: Not at all&#10;5: Half the time&#10;10: Every point">${esc(r.desc)}</textarea></label>` : ''}
  </div>`;
}
function viewBuilder(){
  const p = players.find(x => x.id === B.pid) || {name: B.pid}, vid = ytId(B.video);
  return `<a class="back" href="#p/${esc(B.pid)}/hw">‹ ${esc(p.name)}</a>
    <div class="head"><h1>${B.id ? 'Edit homework' : 'New homework'}</h1><p>For ${esc(p.name)}. Every question is required in his app.</p>
    ${B.answered ? `<div class="donebox">${esc(p.name)} already handed this in. His answers stay as they are; new or changed questions only matter if he edits his answers.</div>` : ''}</div>
    <div class="card">
      <label class="q"><span class="lbl">Title</span><input class="field" data-b="title" value="${esc(B.title)}" placeholder="It’s only a point"></label>
      <label class="q"><span class="lbl">Task <span class="opt">(what to do, shown above the questions)</span></span><textarea class="line" rows="4" data-b="body" placeholder="Watch the video, then answer the questions below.">${esc(B.body)}</textarea></label>
      <label class="q"><span class="lbl">Video link <span class="opt">(optional)</span></span><input class="field" data-b="video" inputmode="url" value="${esc(B.video)}" placeholder="https://www.youtube.com/watch?v=…"></label>
      <div id="vprev">${vid ? `<img class="thumb" src="https://i.ytimg.com/vi/${esc(vid)}/hqdefault.jpg" alt="Video preview">` : B.video ? '<p class="mute" style="font-size:14px">Not a YouTube link: he gets an “Open the video” button.</p>' : ''}</div>
      <label class="q"><span class="lbl">Due <span class="opt">(optional)</span></span><input class="field" type="date" data-b="due" value="${esc(B.due)}" style="max-width:200px;color-scheme:dark"></label>
    </div>
    <h2 class="sub">Questions</h2>
    ${B.rows.map((r, i) => rowHtml(r, i, B.rows.length)).join('')}
    <button class="btn wide" data-addq style="margin-top:12px">+ Add question</button>
    <button class="btn pri wide" data-publish>${B.id ? 'Save changes' : 'Publish to ' + esc(p.name) + '’s app'}</button>
    <button class="btn wide" data-discard style="margin-top:10px">${B.id ? 'Cancel' : 'Discard'}</button>`;
}
function checkB(){
  if(!B.title.trim()) return 'Give the homework a title.';
  if(B.video.trim() && !/^https?:\/\//.test(B.video.trim())) return 'The video link has to start with https://';
  for(let i = 0; i < B.rows.length; i++){
    const r = B.rows[i];
    if(!r.label.trim()) return 'Question ' + (i + 1) + ' has no text yet.';
    if(r.kind === 'choice' && r.options.split('\n').filter(s => s.trim()).length < 2) return 'Question ' + (i + 1) + ' needs at least two answers to pick from.';
  }
  if(!B.rows.length && !B.body.trim()) return 'Add a task or at least one question.';
  return '';
}

/* ---------- router ---------- */
async function route(){
  if(!CC){ app.innerHTML = viewLocked(); return; }
  const h = location.hash || '#players';
  try{
    let m;
    if((m = h.match(/^#p\/([^/]+)(\/hw)?$/))){
      if(!cur || cur.player.id !== m[1]) { app.innerHTML = '<p class="mute pad">Loading…</p>'; await loadPlayer(m[1]); }
      app.innerHTML = m[2] ? viewPlayerHw() : viewPlayerJournal();
      if(!players.length) loadPlayers().catch(() => {});
    } else if((m = h.match(/^#new\/([^/]+)$/))){
      if(!players.length) await loadPlayers();
      if(!B || B.pid !== m[1] || B.id) startBuilder(m[1], null);
      app.innerHTML = viewBuilder();
    } else if((m = h.match(/^#edit\/([^/]+)\/([^/]+)$/))){
      if(!players.length) await loadPlayers();
      if(!cur || cur.player.id !== m[1]) await loadPlayer(m[1]);
      const hw = cur.homework.find(x => x.id === m[2]);
      if(!hw){ app.innerHTML = `<a class="back" href="#p/${esc(m[1])}/hw">‹ Back</a><div class="head"><h1>Not found</h1></div>`; return; }
      if(!B || B.id !== hw.id) startBuilder(m[1], hw);
      app.innerHTML = viewBuilder();
    } else {
      app.innerHTML = players.length ? viewPlayers() : '<p class="mute pad">Loading…</p>';
      await loadPlayers(); app.innerHTML = viewPlayers();
    }
  }catch(e){
    app.innerHTML = e.status && /not allowed/i.test(e.message) ? viewLocked('This coach link doesn’t work. Ask Jarvis for your coach link again.')
      : `<div class="head"><h1>Couldn’t load</h1><p>Check your internet and reload. (${esc(e.message)})</p></div>`;
  }
}
window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });
const redraw = () => { const y = window.scrollY; app.innerHTML = viewBuilder(); window.scrollTo(0, y); };

/* ---------- events ---------- */
document.addEventListener('input', e => {
  const t = e.target;
  if(B && t.dataset.b){ B[t.dataset.b] = t.value; saveB();
    if(t.dataset.b === 'video'){ const v = ytId(B.video), box = document.getElementById('vprev');
      if(box) box.innerHTML = v ? `<img class="thumb" src="https://i.ytimg.com/vi/${esc(v)}/hqdefault.jpg" alt="Video preview">` : B.video ? '<p class="mute" style="font-size:14px">Not a YouTube link: he gets an “Open the video” button.</p>' : ''; }
    return; }
  if(B && t.dataset.f && t.dataset.f !== 'kind'){ B.rows[Number(t.dataset.i)][t.dataset.f] = t.value; saveB(); }
});
document.addEventListener('change', e => {
  const t = e.target;
  if(B && t.dataset.f === 'kind'){ B.rows[Number(t.dataset.i)].kind = t.value; saveB(); redraw(); }
});
document.addEventListener('click', async e => {
  const t = e.target; let el;
  if(t.closest('[data-copy-link]')){
    const link = location.origin + location.pathname.replace(/coach\.html$/, '') + '?p=' + cur.player.code;
    try{ await navigator.clipboard.writeText(link); toast('Link copied. Send it only to ' + cur.player.name + '.'); }
    catch(err){ window.prompt('Copy ' + cur.player.name + '’s link:', link); }
    return;
  }
  if((el = t.closest('[data-hide]'))){
    if(!el.dataset.sure){ el.dataset.sure = '1'; el.textContent = 'Tap again to remove it from the app'; return; }
    try{ await rpc('coach_homework_hide', {p_id: el.dataset.hide}); await loadPlayer(cur.player.id); route(); toast('Removed from the app.'); }
    catch(err){ toast('Couldn’t remove it: ' + err.message); }
    return;
  }
  if(!B) return;
  if(t.closest('[data-addq]')){ B.rows.push(newQ()); saveB(); redraw();
    const last = document.querySelectorAll('[data-f="label"]'); if(last.length) last[last.length - 1].focus(); return; }
  if((el = t.closest('[data-rm]'))){
    const i = Number(el.dataset.rm), r = B.rows[i];
    if(r.label.trim() && !el.dataset.sure){ el.dataset.sure = '1'; el.textContent = 'Delete?'; el.classList.add('wide'); return; }
    B.rows.splice(i, 1); saveB(); redraw(); return; }
  if((el = t.closest('[data-mv]'))){
    const i = Number(el.dataset.i), j = i + Number(el.dataset.mv);
    if(j < 0 || j >= B.rows.length) return;
    [B.rows[i], B.rows[j]] = [B.rows[j], B.rows[i]]; saveB(); redraw(); return; }
  if(t.closest('[data-discard]')){
    const pid = B.pid; ls.del(B.key); B = null; location.hash = '#p/' + pid + '/hw'; return; }
  if((el = t.closest('[data-publish]'))){
    const problem = checkB(); if(problem){ toast(problem); return; }
    el.disabled = true; el.textContent = 'Saving…';
    try{
      await rpc('coach_homework_save', {p_player: B.pid, p_id: B.id, p_title: B.title.trim(), p_body: B.body, p_video: B.video.trim(),
        p_questions: B.rows.map(toQ), p_due: B.due || null});
      const pid = B.pid, name = (players.find(x => x.id === pid) || {}).name || 'the player', wasEdit = !!B.id;
      ls.del(B.key); B = null; cur = null;
      location.hash = '#p/' + pid + '/hw';
      toast(wasEdit ? 'Saved. ' + name + ' sees the change next time the app opens.' : 'Published. It’s in ' + name + '’s Homework tab now.');
    }catch(err){ el.disabled = false; el.textContent = 'Try again'; toast('Couldn’t save: ' + err.message); }
    return;
  }
});

route();
})();
