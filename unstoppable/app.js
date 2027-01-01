/* PROJECT UNSTOPPABLE: player app. Each player opens their own link (…/unstoppable/?p=CODE).
   Weeks (modules Bendix made visible), Journal, Archive (journal, assignments, sheets), Community. */
(function(){
'use strict';
const {esc, today, addDays, daysBetween, fmt, fmtLong, fmtTs, uuid, plural, toast, rpc, moduleView, weekName} = U;
const app = document.getElementById('app'), nav = document.getElementById('nav');
const base = U.store('mtcu-');
const urlCode = new URLSearchParams(location.search).get('p');
if(urlCode) base.set('code', urlCode.trim());
const CODE = (urlCode || base.get('code', '') || '').trim();
const ls = U.store('mtcu-' + CODE + '-');

/* ---------- data ----------
   S = the last answer from the database. outbox = everything written here that has not arrived yet; it is
   kept on the device and sent again, so a bad connection never loses anything. */
let S = ls.get('data', null), outbox = ls.get('outbox', {}), online = true, unknown = false;
const now = () => new Date().toISOString();
function apply(D, it){
  const a = it.args, put = (list, key, val) => { const i = list.findIndex(x => x[key] === val[key]);
    if(i < 0) list.unshift(Object.assign({created_at: it.at}, val)); else list[i] = Object.assign({}, list[i], val, {updated_at: it.at}); };
  if(it.fn === 'cohort_entry_save') put(D.entries, 'id', {id: a.p_id, date: a.p_date, answers: a.p_answers, shared: a.p_shared !== false, pending: it.pending});
  if(it.fn === 'cohort_work_save') put(D.work, 'module', {module: a.p_module, week: it.info.week, title: it.info.title, questions: it.info.questions, answers: a.p_answers, pending: it.pending});
  if(it.fn === 'cohort_sheet_save') put(D.sheets, 'id', {id: a.p_id, title: a.p_title, body: a.p_body, shared: a.p_shared !== false, pending: it.pending});
  if(it.fn === 'cohort_sheet_delete') D.sheets = D.sheets.filter(s => s.id !== a.p_id);
}
function data(){
  const D = Object.assign({}, S, {entries: S.entries.slice(), work: S.work.slice(), sheets: S.sheets.slice()});
  Object.values(outbox).forEach(it => apply(D, Object.assign({}, it, {pending: true})));
  D.entries.sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : String(b.created_at).localeCompare(String(a.created_at)));
  return D;
}
async function load(){
  try{ S = await rpc('cohort_get', {p_code: CODE}); online = true; unknown = false; ls.set('data', S); }
  catch(e){ online = false; if(e.server && /player not found/i.test(e.message)){ unknown = true; S = null; ls.del('data'); } }
}
// one item per entry/module/sheet: a newer version simply replaces the one still waiting
async function send(key, fn, args, info){
  const it = {fn, args: Object.assign({p_code: CODE}, args), info, at: now()};
  outbox[key] = it; ls.set('outbox', outbox);
  return push(key, it);
}
async function push(key, it){
  try{ await rpc(it.fn, it.args); }
  catch(e){
    if(e.server){ if(outbox[key] === it){ delete outbox[key]; ls.set('outbox', outbox); } throw e; }
    return false;
  }
  apply(S, it); ls.set('data', S);
  if(outbox[key] === it){ delete outbox[key]; ls.set('outbox', outbox); }
  return true;
}
let flushing = false;
async function flush(){
  if(flushing || !S || !Object.keys(outbox).length) return;
  flushing = true; let n = 0;
  for(const [key, it] of Object.entries(outbox)){
    try{ if(await push(key, it)) n++; }
    catch(e){ ls.set('failed', (ls.get('failed', []) || []).concat({it, why: e.message})); toast('Something you wrote couldn’t be saved: ' + e.message); }
  }
  flushing = false;
  if(n){ toast('Everything you wrote offline is sent now.'); if(!form) route(); }
}

/* ---------- the program ---------- */
const P = () => Object.assign({name: 'PROJECT UNSTOPPABLE', start: '2027-01-24', weeks: 12}, S.settings.program);
const opens = w => addDays(P().start, 7 * (w - 1));
const workOf = (D, id) => D.work.find(w => w.module === id);
// A visible week opens when its Sunday has come and every visible week before it is handed in. Week 1 opens as soon as
// Bendix makes it visible. Work that was handed in once always stays open.
function lockOf(D, m){
  if(workOf(D, m.id)) return null;
  if(m.week > 1 && opens(m.week) > today()) return {date: opens(m.week)};
  const prev = D.modules.find(x => x.week < m.week && !workOf(D, x.id));
  return prev ? {prev} : null;
}
const openMods = D => D.modules.filter(m => !lockOf(D, m));
const current = D => openMods(D).pop() || null;
const nextOf = (D, m) => D.modules.find(x => x.week > m.week);
const lockText = l => l.date ? 'Opens ' + fmt(l.date) : 'Finish ' + weekName(l.prev.week).toLowerCase() + ' to open it';
// journal questions; the two task questions use the task of the newest open week that has one
function journalQs(){
  const J = S.settings.journal || {}, m = openMods(data()).filter(x => x.data.task).pop();
  return (J.questions || []).filter(q => !q.weekTask || m).map(q => q.weekTask === 'show' ? Object.assign({}, q, {task: m.data.task,
    taskTitle: weekName(m.week) + ': ' + m.title, store: q.label + ' (' + weekName(m.week) + ': ' + m.title + ')'}) : q);
}
function streak(D){ const days = new Set(D.entries.map(e => e.date)); let n = 0, k = today(); if(!days.has(k)) k = addDays(k, -1); while(days.has(k)){ n++; k = addDays(k, -1); } return n; }

/* ---------- forms: journal entry, assignment ---------- */
let form = null;   // {key, qs, d, date?, label, submit}
const keep = () => { if(form) ls.set(form.key, {d: form.d, date: form.date, shared: form.shared}); };
const shareDef = () => ls.get('share', true);   // new entries and sheets start with the last choice
const VIDEO = {id: '_video', type: 'watched', label: 'Watched the video', required: true};   // ticked under the video, saved with the answers
const left = miss => { const n = miss.filter(q => q !== VIDEO).length; return n === miss.length ? plural(n, 'question') + ' left' : n ? 'Video and ' + plural(n, 'question') + ' left' : 'Tick off the video first'; };
const saveBtn = () => { const miss = U.missing(form); return `<button class="btn pri wide${miss.length ? ' locked' : ''}" data-save>${miss.length ? left(miss) : esc(form.label)}</button>`; };
// score and player type at the bottom of the journal, as soon as every trait is rated
function dayBox(){
  const sq = form.qs.find(q => q.type === 'average' && q.hide); if(!sq) return '';
  const n = sq.of.filter(id => typeof form.d[id] !== 'number').length, r = n ? null : U.dayOf(U.collect(form), S.settings.journal);
  return `<div class="day" id="day">${r ? `<span class="avgval">${r.score}<small>/10</small></span><span><small>Your average score</small><b>You were ${esc(r.type.name)}</b></span>` : `<span class="avgval">–</span><span><small>Your average score</small><b>Rate ${n === sq.of.length ? 'all ' + n : n + ' more'} to see who you were</b></span>`}</div>`;
}
const formHtml = () => `<div id="form">${U.shown(form).filter(q => q !== VIDEO && !q.hide).map(q => U.inputFor(form, q)).join('')}${dayBox()}${form.shared == null ? '' : U.shareRow(form.shared, 'entry')}${saveBtn()}</div>`;
function openForm(key, qs, vals, extra){ const saved = ls.get(key, null); form = Object.assign({key, qs, d: vals || {}}, extra); if(saved){ form.d = saved.d || {}; if(saved.date && form.date) form.date = saved.date; if(saved.shared != null && form.shared != null) form.shared = saved.shared; } }
const fromAnswers = A => { const d = {}; (A || []).forEach(a => d[a.id] = a.v); return d; };
function refresh(){
  keep(); const miss = U.missing(form), b = document.querySelector('[data-save]');
  if(b && !b.disabled){ b.classList.toggle('locked', miss.length > 0); b.textContent = miss.length ? left(miss) : form.label; }
  const day = document.getElementById('day'); if(day) day.outerHTML = dayBox();
  form.qs.filter(q => q.type === 'average').forEach(q => { const el = document.querySelector(`[data-avg="${q.id}"]`), a = U.avgOf(form, q); if(el) el.innerHTML = a == null ? '–' : a + '<small>/10</small>'; });
}

/* ---------- views ---------- */
const kept = 'Saved on this device. It gets sent when the connection works.';
const LOCK = '<svg viewBox="0 0 24 24" role="img" aria-label="Locked"><path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3"/></svg>';
function viewWeeks(D){
  const p = P(), cur = current(D), next = cur && nextOf(D, cur), nl = next && lockOf(D, next), t = today(), wait = daysBetween(t, p.start), max = Math.max(p.weeks, ...D.modules.map(m => m.week));
  const doneN = D.modules.filter(m => m.week > 0 && workOf(D, m.id)).length, s = streak(D);
  const hero = cur ? `<p class="wk">${weekName(cur.week)}</p><h1>${esc(cur.title)}</h1>${cur.data.summary ? `<p>${esc(cur.data.summary)}</p>` : ''}
      <a class="btn pri" href="#m/${esc(cur.id)}">${workOf(D, cur.id) ? 'Look at it again' : 'Open ' + weekName(cur.week).toLowerCase()}</a>${wait > 0 && cur.week === 0 ? `<p class="small">Week 1 opens ${esc(fmtLong(p.start))}.</p>` : nl ? `<p class="small">${nl.date ? `${weekName(next.week)} opens ${esc(fmtLong(nl.date))}${workOf(D, cur.id) ? '' : ', once you’ve finished this one'}.` : `Finish this one to open ${weekName(next.week).toLowerCase()}.`}</p>` : ''}`
    : wait > 0 ? `<p class="wk">Hi ${esc(S.player.name)}</p><h1>${plural(wait, 'day')} to go</h1><p>Week 1 opens on ${esc(fmtLong(p.start))}. Start your journal now, so you can see where you began.</p><a class="btn pri" href="#journal">Write in your journal</a>`
    : `<p class="wk">Hi ${esc(S.player.name)}</p><h1>Week 1 is almost ready</h1><p>I’m putting the last things together. Check back soon.</p>`;
  const row = m => { const w = workOf(D, m.id), l = lockOf(D, m); return l ? `<a class="row lock" href="#m/${esc(m.id)}"><span class="num">${LOCK}</span><span class="rt"><b>${esc(m.title)}</b><small>${esc(lockText(l))}</small></span></a>` : `<a class="row${w ? ' done' : ''}" href="#m/${esc(m.id)}"><span class="num">${w ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg>' : m.week || '•'}</span>
    <span class="rt"><b>${esc(m.title)}</b><small>${w ? (w.pending ? 'Waiting to be sent' : 'Done') : m === cur ? 'This week' : 'Open'}</small></span><span class="go" aria-hidden="true">›</span></a>`; };
  let list = '';
  for(let w = 0; w <= max; w++){ const ms = D.modules.filter(m => m.week === w);
    if(ms.length) list += ms.map(row).join('');
    else if(w) list += `<div class="row lock"><span class="num">${w}</span><span class="rt"><b>Week ${w}</b><small>${opens(w) > t ? 'Opens ' + esc(fmt(opens(w))) : 'Coming soon'}</small></span></div>`; }
  return `<section class="hero"><svg class="court" viewBox="0 0 400 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path d="M250 -10V210M250 100H410M330 -10V100"/></svg><div class="hin">${hero}</div></section>
    <div class="stats"><div><b>${doneN}<small>/${p.weeks}</small></b><span>weeks done</span></div><div><b>${D.entries.length}</b><span>journal entries</span></div><div><b>${s}</b><span>${s === 1 ? 'day' : 'days'} in a row</span></div></div>
    ${installCard()}<h2 class="sub">Your ${p.weeks} weeks</h2><div class="rows">${list}</div>`;
}
function installCard(){
  const alone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true, ios = /iphone|ipad/i.test(navigator.userAgent), android = /android/i.test(navigator.userAgent);
  if(alone || base.get('noinstall', false) || !(ios || android)) return '';
  return `<div class="card hint"><div><b>Put this on your home screen</b><p class="mute small">${ios ? 'In Safari, tap Share, then “Add to Home Screen”.' : 'In Chrome, open the menu, then tap “Install app” or “Add to Home screen”.'}</p></div><button class="btn sm" data-noinstall>Got it</button></div>`;
}
function viewModule(D, m){
  const w = workOf(D, m.id), qs = m.data.questions || [], seen = w && w.answers.some(a => a.id === VIDEO.id), video = U.hasVideo(m);
  openForm('hw-' + m.id, (video ? [VIDEO] : []).concat(qs), w ? fromAnswers(w.answers) : {}, {label: w ? 'Save changes' : qs.length ? 'Hand in' : 'I’ve done this week', submit: () => handIn(m)});
  const next = w && nextOf(D, m), nl = next && lockOf(D, next);
  const have = m.data.sheet && D.sheets.find(s => s.title.toLowerCase() === m.data.sheet.toLowerCase());
  return `<a class="back" href="#weeks">‹ All weeks</a>` + moduleView(m, {
    status: w ? `<p class="ok">${w.pending ? kept : 'Handed in ' + esc(fmtTs(w.created_at)) + (qs.length ? '. You can still change your answers.' : '.')}</p>${!next ? '' : nl ? (nl.date ? `<p>${weekName(next.week)} opens ${esc(fmtLong(nl.date))}.</p>` : '') : `<a class="btn sm nextwk" href="#m/${esc(next.id)}">Go to ${weekName(next.week).toLowerCase()}</a>`}` : '',
    watch: seen ? U.watchBtn(true, true) : w && !qs.length ? '' : U.watchBtn(!!form.d[VIDEO.id]),
    sheetBtn: `<a class="btn sm" href="#m/${esc(m.id)}/sheet">${have ? 'Open your sheet' : 'Write this sheet'}</a>`,
    form: qs.length ? '<p class="mute small">Bendix reads what you hand in here.</p>' + formHtml() : '', noQ: w ? '' : formHtml()});
}
function viewLocked(D, m, l){
  return `<a class="back" href="#weeks">‹ All weeks</a><div class="head"><p class="wk">${weekName(m.week)}</p><h1>${esc(m.title)}</h1><p>${l.date ? `This week opens ${esc(fmtLong(l.date))}.` : `Finish ${weekName(l.prev.week).toLowerCase()} first: ${U.hasVideo(l.prev) ? 'watch the video, tick it off and hand in your answers' : 'hand in your answers'}. Then this week opens.`}</p>
    ${l.prev ? `<a class="btn pri nextwk" href="#m/${esc(l.prev.id)}">Go to ${weekName(l.prev.week).toLowerCase()}</a>` : ''}</div>`;
}
async function handIn(m){
  const first = !workOf(data(), m.id), got = U.collect(form), answers = got.length ? got : [{id: 'done', q: 'Done', v: true}];
  const ok = await send('work:' + m.id, 'cohort_work_save', {p_module: m.id, p_answers: answers}, {week: m.week, title: m.title, questions: m.data.questions});
  if(form){ ls.del(form.key); } form = null; route(); scrollTo(0, 0); toast(!ok ? kept : first ? weekName(m.week) + ' handed in. Nice work.' + (() => { const D = data(), n = nextOf(D, m); return n && !lockOf(D, n) ? ' ' + weekName(n.week) + ' is open now.' : ''; })() : 'Changes saved.');
}
function viewJournal(D){
  const J = S.settings.journal || {}, wrote = D.entries.some(e => e.date === today());
  openForm('draft', journalQs(), {}, {label: 'Save entry', shared: shareDef(), submit: () => saveEntry(uuid(), true)});
  form.date = (ls.get('draft', {}) || {}).date || today();
  return `<div class="narrow"><div class="head"><h1>${esc(J.title || 'Today’s journal')}</h1><p>${wrote ? 'You’ve written today. Had another practice or match? Add it below.' : esc(J.intro || 'Two minutes, right after practice or a match.')}</p></div>
    <div class="card">${dateRow()}${formHtml()}</div></div>`;
}
function viewEntry(D, e){
  // the task questions keep the week they were written for
  const old = id => (e.answers || []).find(a => a.id === id), now = journalQs();
  const qs = ((S.settings.journal || {}).questions || []).filter(q => !q.weekTask || old(q.id) || now.some(x => x.id === q.id)).map(q => q.weekTask && old(q.id) ? Object.assign({}, q, {store: old(q.id).q}) : now.find(x => x.id === q.id) || q);
  openForm('edit-' + e.id, qs, fromAnswers(e.answers), {label: 'Save changes', shared: e.shared !== false, submit: () => saveEntry(e.id, false)});
  form.date = (ls.get(form.key, {}) || {}).date || e.date;
  return `<div class="narrow"><a class="back" href="#archive">‹ Archive</a><div class="head"><h1>Edit entry</h1></div><div class="card">${dateRow()}${formHtml()}</div></div>`;
}
function viewResult(D, e){
  const J = S.settings.journal || {}, r = U.dayOf(e.answers, J), list = a => a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0];
  if(!r) return viewArchive(D, 'journal');
  return `<div class="narrow"><a class="back" href="#archive">‹ Archive</a><section class="hero"><svg class="court" viewBox="0 0 400 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path d="M250 -10V210M250 100H410M330 -10V100"/></svg><div class="hin">
      <p class="wk">${esc(fmtLong(e.date))}</p><p class="bigscore">${r.score}<small>/10</small></p><h1>${e.date === today() ? 'Today you were' : 'You were'} ${esc(r.type.name)}</h1><p>${esc(r.type.text)}</p></div></section>
    <section class="card"><h2>Your traits</h2><ul class="traits">${r.traits.map(t => `<li><span>${esc(t.name)}</span><i><b style="width:${t.v * 10}%"></b></i><em>${t.v}</em></li>`).join('')}</ul>
      ${r.best.length ? `<p><span class="mute">Strongest today:</span> <b>${esc(list(r.best))}</b></p><p><span class="mute">Work on next:</span> <b>${esc(list(r.next))}</b></p>` : '<p class="mute">All of them were equal today.</p>'}</section>
    <p class="mute small">${e.shared === false ? 'Only the date is shared with Bendix.' : 'Bendix can see this entry.'} <a href="#entry/${esc(e.id)}">Change it</a></p></div>`;
}
const dateRow = () => `<label class="date"><span class="mute">Date</span><input type="date" id="j-date" value="${esc(form.date)}" max="${today()}"></label>`;
async function saveEntry(id, isNew){
  if(!form.date || form.date > today()){ toast('Pick a date that isn’t in the future.'); return; }
  const ok = await send('entry:' + id, 'cohort_entry_save', {p_id: id, p_date: form.date, p_answers: U.collect(form), p_shared: form.shared});
  if(isNew) ls.set('share', form.shared);
  ls.del(form.key); form = null; location.hash = '#result/' + id; toast(!ok ? kept : isNew ? 'Saved. One point at a time.' : 'Changes saved.');
}
function viewArchive(D, tab){
  const T = [['journal', 'Journal', D.entries.length], ['work', 'Assignments', D.work.length], ['sheets', 'Sheets', D.sheets.length]], J = S.settings.journal || {};
  const body = tab === 'work' ? (D.work.length ? D.work.slice().sort((a, b) => b.week - a.week).map(w => U.workCard(w, D.modules.some(m => m.id === w.module) ? `<a class="linkbtn" href="#m/${esc(w.module)}">Open ${weekName(w.week).toLowerCase()}</a>` : '')).join('') : empty('No assignments yet. Everything you hand in lands here.'))
    : tab === 'sheets' ? `<a class="btn" href="#sheet/new">New sheet</a>` + (D.sheets.length ? `<div class="grid">${D.sheets.map(s => `<a class="card sheet" href="#sheet/${esc(s.id)}"><b>${esc(s.title)}${s.shared === false ? ' <span class="tag priv">Private</span>' : ''}</b><span class="mute small">${s.pending ? 'Waiting to be sent' : 'Changed ' + esc(fmtTs(s.updated_at || s.created_at))}</span><span class="peek">${esc(s.body.slice(0, 160))}</span></a>`).join('')}</div>` : empty('Your own pages: your player identity, your routine, your match plan. Start one whenever you want.'))
    : D.entries.length ? U.charts(D.entries, J) + D.entries.map(e => U.entryCard(e, J, `<span class="foot"><a class="linkbtn" href="#result/${esc(e.id)}">See the result</a><a class="linkbtn" href="#entry/${esc(e.id)}">Edit</a></span>`)).join('') : empty('No journal entries yet. Write the first one after your next practice.');
  return `<div class="head"><h1>Archive</h1><p>Everything you’ve written. Bendix sees what you hand in and what you share with him.</p></div>
    <div class="seg folders">${T.map(([k, l, n]) => `<a href="#archive/${k}"${k === tab ? ' aria-current="true"' : ''}>${l} <small>${n}</small></a>`).join('')}</div>${body}`;
}
const empty = t => `<p class="mute empty">${esc(t)}</p>`;
let sheet = null;   // {id, title, body, isNew}
function viewSheet(D, id, title, from){   // from = the module it was opened in; back, save and delete return there
  const s = id && D.sheets.find(x => x.id === id), key = 'sheet-' + (s ? s.id : 'new:' + (title || '')), saved = ls.get(key, null);
  sheet = Object.assign({key, id: s ? s.id : uuid(), isNew: !s, title: s ? s.title : title || '', body: s ? s.body : '', shared: s ? s.shared !== false : shareDef()}, saved || {});
  sheet.back = from ? '#m/' + from.id : '#archive/sheets';
  return `<div class="narrow"><a class="back" href="${esc(sheet.back)}">‹ ${from ? weekName(from.week) : 'Sheets'}</a><div class="head"><h1>${s ? 'Your sheet' : 'New sheet'}</h1></div><div class="card">
    <label class="q"><span class="lbl">Title</span><input class="field" data-sheet="title" maxlength="200" value="${esc(sheet.title)}" placeholder="My player identity"></label>
    <label class="q"><span class="lbl">Text</span><textarea class="line tall" data-sheet="body" rows="14" maxlength="38000" placeholder="Write it in your own words.">${esc(sheet.body)}</textarea></label>
    ${U.shareRow(sheet.shared, 'sheet')}<button class="btn pri wide" data-sheet-save>Save sheet</button>${s ? '<button class="linkbtn danger" data-sheet-del>Delete this sheet</button>' : ''}</div></div>`;
}
function viewCommunity(){
  const C = S.settings.community || {}, inv = U.safeUrl(C.invite);
  return `<section class="hero"><svg class="court" viewBox="0 0 400 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path d="M250 -10V210M250 100H410M330 -10V100"/></svg><div class="hin"><h1>${esc(C.title || 'You’re not doing this alone')}</h1><p>${esc(C.intro || '')}</p>
      ${inv ? `<a class="btn pri" href="${esc(inv)}" target="_blank" rel="noopener">Join us on Discord</a>` : ''}<p class="small">${esc(C.note || '')}</p></div></section>
    <div class="two">${(C.channels || []).length ? `<section class="card"><h2>What’s inside</h2><dl class="chan">${C.channels.map(c => `<dt># ${esc(c[0])}</dt><dd>${esc(c[1])}</dd>`).join('')}</dl></section>` : ''}
    ${(C.rules || []).length ? `<section class="card rich"><h2>How we treat each other</h2><ul>${C.rules.map(r => `<li>${esc(r)}</li>`).join('')}</ul></section>` : ''}</div>`;
}

/* ---------- router ---------- */
function route(){
  form = null; sheet = null;
  if(!CODE || !S){ nav.hidden = true;
    app.innerHTML = `<div class="head"><h1>${!CODE ? 'Open your personal link' : unknown ? 'That link didn’t work' : 'You’re offline'}</h1><p>${!CODE ? 'Bendix sends every player their own link. Open that one and you’re in.' : unknown ? 'Ask Bendix to send you your link again.' : 'Connect to the internet and open the app again.'}</p></div>`; return; }
  nav.hidden = false; document.getElementById('who').textContent = S.player.name;
  const D = data(), h = location.hash || '#weeks'; let m, tab = 'weeks', html;
  if((m = h.match(/^#m\/([\w-]+)/)) && (m = D.modules.find(x => x.id === m[1]))){
    const l = lockOf(D, m), name = (m.data.sheet || '').toLowerCase(), s = name && D.sheets.find(x => x.title.toLowerCase() === name);
    html = l ? viewLocked(D, m, l) : name && /\/sheet$/.test(h) ? viewSheet(D, s ? s.id : null, m.data.sheet, m) : viewModule(D, m); }
  else if(h === '#journal'){ tab = 'journal'; html = viewJournal(D); }
  else if((m = h.match(/^#entry\/([\w-]+)/)) && (m = D.entries.find(x => x.id === m[1]))){ tab = 'archive'; html = viewEntry(D, m); }
  else if((m = h.match(/^#result\/([\w-]+)/)) && (m = D.entries.find(x => x.id === m[1]))){ tab = 'archive'; html = viewResult(D, m); }
  else if((m = h.match(/^#archive(?:\/(\w+))?/))){ tab = 'archive'; html = viewArchive(D, m[1] || 'journal'); }
  else if((m = h.match(/^#sheet\/new(?:\/(.*))?$/))){ tab = 'archive'; html = viewSheet(D, null, decodeURIComponent(m[1] || '')); }
  else if((m = h.match(/^#sheet\/([\w-]+)/)) && D.sheets.some(x => x.id === m[1])){ tab = 'archive'; html = viewSheet(D, m[1]); }
  else if(h === '#community'){ tab = 'community'; html = viewCommunity(); }
  else html = viewWeeks(D);
  app.innerHTML = (online ? '' : `<p class="offline">You’re offline. You can keep writing, it gets sent later.</p>`) + html;
  nav.querySelectorAll('a').forEach(a => a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
}
addEventListener('hashchange', e => { route(); scrollTo(0, 0);
  const s = e.oldURL.endsWith(location.hash + '/sheet') && document.getElementById('sheet'); if(s) s.scrollIntoView({block: 'center'}); });   // back from the sheet: same spot in the week

/* ---------- events ---------- */
document.addEventListener('input', e => {
  const t = e.target;
  if(sheet && t.dataset.sheet){ sheet[t.dataset.sheet] = t.value; keepSheet(); return; }
  if(!form) return;
  if(t.id === 'j-date'){ form.date = t.value; keep(); }
  else if(t.dataset.in){ form.d[t.dataset.in] = t.value; refresh(); }
  else if(t.dataset.bal) setBal(t);
});
const keepSheet = () => ls.set(sheet.key, {title: sheet.title, body: sheet.body, shared: sheet.shared});
function setBal(t){ const q = form.qs.find(x => x.id === t.dataset.bal); form.d[q.id] = Number(t.value); t.classList.remove('unset');
  document.querySelector(`[data-desc="${q.id}"]`).textContent = U.balText(q, form.d[q.id]); refresh(); }
document.addEventListener('click', async e => {
  const t = e.target; let el;
  if((el = t.closest('[data-share]')) && (form || sheet)){ const o = form || sheet; o.shared = !o.shared; form ? keep() : keepSheet();
    el.outerHTML = U.shareRow(o.shared, el.dataset.what); document.querySelector('[data-share]').focus(); return; }
  if(form && t.dataset && t.dataset.bal && form.d[t.dataset.bal] == null){ setBal(t); return; }   // a tap on the dot in the middle counts too
  if(form && (el = t.closest('[data-q]'))){
    const q = form.qs.find(x => x.id === el.dataset.q), before = U.shown(form).map(x => x.id).join();
    const val = JSON.parse(el.dataset.val), off = form.d[q.id] === val;   // a second tap on the same answer takes it back
    if(off) delete form.d[q.id]; else form.d[q.id] = val;
    if(U.shown(form).map(x => x.id).join() !== before){ keep(); document.getElementById('form').outerHTML = formHtml(); }
    else { el.parentNode.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b === el && !off)); const d = document.querySelector(`[data-desc="${q.id}"]`); if(d) d.textContent = U.scaleText(q, form.d[q.id]); refresh(); }
    return; }
  if(form && (el = t.closest('[data-save]'))){
    const miss = U.missing(form)[0];
    if(miss){ const x = document.querySelector(`#app [data-q="${miss.id}"],#form [data-in="${miss.id}"],#form [data-bal="${miss.id}"]`), box = x && x.closest('.q');
      if(box){ box.scrollIntoView({behavior: 'smooth', block: 'center'}); box.classList.remove('flag'); void box.offsetWidth; box.classList.add('flag'); } return; }
    el.disabled = true; el.textContent = 'Saving…';
    try{ await form.submit(); }catch(err){ toast('Couldn’t save: ' + err.message); }
    const b = document.querySelector('[data-save]'); if(b && form){ b.disabled = false; refresh(); }
    return; }
  if(t.closest('[data-noinstall]')){ base.set('noinstall', true); route(); return; }
  if(sheet && (el = t.closest('[data-sheet-save]'))){
    if(!sheet.title.trim()){ toast('Give your sheet a title.'); return; }
    el.disabled = true; const s = sheet;
    try{ const ok = await send('sheet:' + s.id, 'cohort_sheet_save', {p_id: s.id, p_title: s.title.trim(), p_body: s.body, p_shared: s.shared}); if(s.isNew) ls.set('share', s.shared); ls.del(s.key); location.hash = s.back; toast(ok ? 'Sheet saved.' : kept); }
    catch(err){ el.disabled = false; toast('Couldn’t save: ' + err.message); } return; }
  if(sheet && (el = t.closest('[data-sheet-del]'))){
    if(!el.dataset.sure){ el.dataset.sure = 1; el.textContent = 'Tap again to delete it for good'; return; }
    const s = sheet; ls.del(s.key);
    try{ await send('sheet:' + s.id, 'cohort_sheet_delete', {p_id: s.id}); location.hash = s.back; toast('Sheet deleted.'); }catch(err){ toast('Couldn’t delete: ' + err.message); } }
});

/* ---------- start ---------- */
async function sync(){ if(!CODE) return; await load(); await flush(); if(!form && !sheet) route(); }
(async () => { if(S) route(); if(CODE) await load(); if(!form && !sheet) route(); else if(!S) route(); flush(); })();
addEventListener('online', sync);
document.addEventListener('visibilitychange', () => { if(!document.hidden) sync(); });
if('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
