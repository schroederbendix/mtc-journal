/* PROJECT UNSTOPPABLE: coach page (Bendix only), opened with …/unstoppable/coach.html?c=COACHCODE
   Modules: build each week, switch it on for the players when it's ready.
   Players: add players, copy their link, read journals, assignments and sheets. */
(function(){
'use strict';
const {esc, today, addDays, fmt, fmtTs, uuid, plural, toast, moduleView, weekName} = U;
const app = document.getElementById('app'), nav = document.getElementById('nav'), ls = U.store('mtcuc-');
const urlC = new URLSearchParams(location.search).get('c');
if(urlC){ ls.set('code', urlC.trim());
  // hidden from the address bar on a laptop (screen sharing); kept on a phone so "Add to Home Screen" works
  if(innerWidth >= 900) history.replaceState(null, '', location.pathname + location.hash); }
const CC = (urlC || ls.get('code', '') || '').trim();
const rpc = (fn, body) => U.rpc(fn, Object.assign({p_coach: CC}, body || {}));

let S = null, cur = null, B = null;    // everything; open player; open module in the builder
const load = async () => { S = await rpc('cohort_coach_get'); };
const program = () => Object.assign({start: '2027-01-24', weeks: 12}, S.settings.program);
const opens = w => addDays(program().start, 7 * (w - 1));
const active = () => S.players.filter(p => p.active);

/* ---------- modules ---------- */
const todo = m => { const d = m.data || {}, a = []; if(!d.video) a.push('video'); if(!d.lesson) a.push('lesson'); if(!d.task) a.push('task'); if(!(d.questions || []).length) a.push('assignment'); return a; };
const sw = m => `<button class="sw" role="switch" aria-checked="${!!m.visible}" data-vis="${esc(m.id)}" aria-label="Players can see ${esc(m.title || 'this module')}"><i></i>${m.visible ? 'Visible' : 'Hidden'}</button>`;
function viewModules(){
  const n = active().length, on = S.modules.filter(m => m.visible).length;
  return `<div class="head"><h1>Modules</h1><p>Build them during the week. A week opens for a player when you’ve switched it to Visible, its Sunday has come and they’ve finished the week before.</p></div>
    <div class="actions"><button class="btn pri" data-new>New module</button><span class="mute small">${on} of ${S.modules.length} visible</span></div>
    <div class="rows one">${S.modules.map(m => { const miss = todo(m); return `<div class="mrow${m.visible ? ' on' : ''}"><a href="#module/${esc(m.id)}"><span class="num">${m.week || '•'}</span>
      <span class="rt"><b>${esc(m.title || 'Untitled')}</b><small>${m.visible ? `${m.week > 1 && opens(m.week) > today() ? 'Opens ' + esc(fmt(opens(m.week))) + '. ' : ''}${m.done} of ${n} handed in` : `${m.week && opens(m.week) >= today() ? 'Planned for ' + esc(fmt(opens(m.week))) + '. ' : ''}${miss.length ? 'Still missing: ' + miss.join(', ') : 'Ready'}`}</small></span></a>${sw(m)}</div>`; }).join('') || '<p class="mute empty">No modules yet.</p>'}</div>`;
}
async function setVisible(id, v){
  if(B && B.id === id){ const bad = v && problem(B); if(bad){ toast(bad + '.'); return; } if(!await save()) return; }
  const m = S.modules.find(x => x.id === id);
  if(v && m && (!m.title || todo(m).length === 4)){ toast('Give it a title and some content first.'); return; }
  await rpc('cohort_coach_module_visible', {p_id: id, p_visible: v});
  if(m) m.visible = v; if(B && B.id === id) B.visible = v;
  toast(v ? weekName(m.week) + (m.week > 1 ? (opens(m.week) > today() ? ' is on. It opens ' + fmt(opens(m.week)) : ' is open now') + ' for everyone who finished the week before.' : ' is visible to all players now.') : weekName(m.week) + ' is hidden. Handed-in work stays saved.');
}

/* ---------- module builder ---------- */
const KINDS = [['text', 'Written answer'], ['scale1', 'Scale 1 to 10'], ['scale0', 'Scale 0 to 10'], ['yesno', 'Yes / No'], ['choice', 'Pick one']];
const newQ = () => ({id: 'q' + Math.random().toString(36).slice(2, 8), kind: 'text', label: '', options: '', lo: '', hi: '', desc: '', hint: ''});
const toRow = q => ({id: q.id, kind: q.type === 'scale' ? (q.min === 1 ? 'scale1' : 'scale0') : q.type === 'yesno' || q.type === 'choice' ? q.type : 'text', label: q.label || '',
  options: (q.options || []).join('\n'), lo: (q.ends || [])[0] || '', hi: (q.ends || [])[1] || '', desc: (q.scale || []).map(s => s[0] + ': ' + s[1]).join('\n'), hint: q.placeholder || ''});
function toQ(r){
  const q = {id: r.id, label: r.label.trim(), required: true}, L = s => s.split('\n').map(x => x.trim()).filter(Boolean);
  if(r.kind === 'scale1' || r.kind === 'scale0'){ const min = r.kind === 'scale1' ? 1 : 0; Object.assign(q, {type: 'scale', min});
    if(r.lo.trim() || r.hi.trim()) q.ends = [r.lo.trim() || String(min), r.hi.trim() || '10'];
    const sc = L(r.desc).map((s, i) => { const m = s.match(/^(\d{1,2})\s*[:.)-]\s*(.+)$/); return m ? [Number(m[1]), m[2]] : [min + i, s]; }).filter(x => x[0] >= min && x[0] <= 10); if(sc.length) q.scale = sc; }
  else if(r.kind === 'yesno') q.type = 'yesno';
  else if(r.kind === 'choice'){ q.type = 'choice'; q.options = L(r.options); }
  else { q.type = 'text'; q.rows = 4; if(r.hint.trim()) q.placeholder = r.hint.trim(); }
  return q;
}
const FIELDS = ['summary', 'video', 'lesson', 'task', 'sheet'];
function openB(m){
  const d = m.data || {}, fresh = {id: m.id, week: m.week, title: m.title || '', visible: !!m.visible, base: m.updated_at || null, rows: (d.questions || []).map(toRow), res: (d.resources || []).map(r => ({title: r.title || '', note: r.note || '', url: r.url || ''}))};
  FIELDS.forEach(k => fresh[k] = d[k] || '');
  const dr = ls.get('draft-' + m.id, null);
  // unsaved text from this device; if the module was changed elsewhere since, ask instead of overwriting
  B = dr && dr.base === fresh.base ? Object.assign(fresh, dr, {visible: fresh.visible}) : fresh;
  B.dirty = !!(dr && dr.base === fresh.base); B.old = dr && dr.base !== fresh.base ? dr : null; B.rev = 0; B.show = 'edit';
}
const toData = () => { const d = {}; FIELDS.forEach(k => { if(B[k].trim()) d[k] = B[k].trim(); });
  d.questions = B.rows.filter(r => r.label.trim()).map(toQ).filter(q => q.type !== 'choice' || q.options.length > 1); d.resources = B.res.filter(r => U.safeUrl(r.url)).map(r => ({title: r.title.trim(), note: (r.note || '').trim(), url: r.url.trim()})); return d; };
const asModule = () => ({id: B.id, week: Number(B.week), title: B.title.trim(), visible: B.visible, data: toData()});
const keepDraft = () => ls.set('draft-' + B.id, Object.assign({}, B, {old: null, dirty: true}));
let timer = 0, saving = null;
function changed(){
  B.dirty = true; B.rev++; B.err = ''; keepDraft(); status(); preview();
  clearTimeout(timer); if(!B.visible) timer = setTimeout(save, 1500);   // hidden: saves by itself. Visible: only when Bendix taps the button
}
// what has to be fixed before players can see it
const problem = b => b.rows.some(r => !r.label.trim()) ? 'One question has no text yet' : b.rows.some(r => r.kind === 'choice' && r.options.split('\n').filter(x => x.trim()).length < 2) ? 'A “Pick one” question needs two answers' : b.res.some(r => (r.url || r.title || r.note) && !U.safeUrl(r.url)) ? 'An optional link has to start with https://' : '';
async function save(){
  clearTimeout(timer);
  if(saving) await saving;
  const b = B; if(!b || !b.dirty) return true;
  if(!b.title.trim()){ b.err = 'Add a title to save it'; status(); return false; }
  const bad = b.visible && problem(b);
  if(bad){ b.err = bad; status(); return false; }
  const m = asModule(), rev = b.rev; let done; saving = new Promise(r => done = r); b.err = ''; status('Saving…');
  try{
    const ts = await rpc('cohort_coach_module_save', {p_id: m.id, p_week: m.week, p_title: m.title, p_data: m.data});
    b.base = ts; m.updated_at = ts;
    const i = S.modules.findIndex(x => x.id === m.id); if(i < 0) S.modules.push(Object.assign(m, {done: 0})); else Object.assign(S.modules[i], m);
    S.modules.sort((x, y) => x.week - y.week);
    // unfinished questions or links aren't saved for players; they stay in the draft on this device
    const half = b.rows.length !== m.data.questions.length || b.res.length !== m.data.resources.length;
    if(b.rev === rev) b.dirty = false;
    if(b.rev !== rev || half) ls.set('draft-' + b.id, Object.assign({}, b, {old: null, dirty: true})); else ls.del('draft-' + b.id);
    return true;
  }catch(e){ b.err = 'Not saved: ' + (e.server ? e.message : 'no connection. Your text is kept here'); return false; }
  finally{ saving = null; done(); if(B === b) status(); }
}
function status(txt){
  const el = document.getElementById('st'), bt = document.querySelector('[data-save]'); if(!el || !B) return;
  el.textContent = txt || B.err || (B.dirty ? (B.visible ? 'Players don’t see your changes yet' : 'Saving in a moment…') : B.base ? 'Saved' : 'Not saved yet');
  bt.hidden = !B.dirty; bt.textContent = B.visible ? 'Update for players' : 'Save now';
}
let pt = 0;
function preview(now){ clearTimeout(pt); pt = setTimeout(() => { const el = document.getElementById('pv'); if(!el || !B) return; const m = asModule(), f = {qs: m.data.questions, d: {}};
  const old = el.querySelector('iframe'), html = moduleView(m, {form: U.shown(f).map(q => U.inputFor(f, q)).join('') + '<span class="btn pri wide locked">Hand in</span>'});
  const box = document.createElement('div'); box.innerHTML = html; const fr = box.querySelector('iframe');
  if(old && fr && old.src === fr.src){ [...el.children].forEach(c => { if(!c.contains(old)) c.remove(); }); const keep = old.closest('.video'), at = fr.closest('.video'); let after = false;   // don't reload the video on every letter
    [...box.children].forEach(c => { if(c === at){ after = true; return; } after ? el.appendChild(c) : el.insertBefore(c, keep); }); }
  else el.innerHTML = html; }, now ? 0 : 350); }
const F = (k, label, help, input) => `<label class="q"><span class="lbl">${label}</span>${help ? `<span class="help">${help}</span>` : ''}${input}</label>`;
const inp = (k, ph) => `<input class="field" data-b="${k}" value="${esc(B[k])}" placeholder="${esc(ph)}">`;
const area = (k, rows, ph) => `<textarea class="line" rows="${rows}" data-b="${k}" placeholder="${esc(ph)}">${esc(B[k])}</textarea>`;
function rowHtml(r, i){
  const sc = r.kind.indexOf('scale') === 0, min = r.kind === 'scale1' ? 1 : 0, f = (k, ph) => `<input class="field" data-f="${k}" data-i="${i}" value="${esc(r[k])}" placeholder="${esc(ph)}">`, ta = (k, n, ph) => `<textarea class="line" rows="${n}" data-f="${k}" data-i="${i}" placeholder="${esc(ph)}">${esc(r[k])}</textarea>`;
  return `<div class="rowed"><div class="bhead"><b>Question ${i + 1}</b><span class="bctl"><button class="icon" data-mv="-1" data-i="${i}"${i ? '' : ' disabled'} aria-label="Move up">↑</button><button class="icon" data-mv="1" data-i="${i}"${i < B.rows.length - 1 ? '' : ' disabled'} aria-label="Move down">↓</button><button class="icon" data-rm="${i}" aria-label="Delete question">✕</button></span></div>
    <select class="field" data-kind="${i}" aria-label="Type of answer">${KINDS.map(([v, l]) => `<option value="${v}"${v === r.kind ? ' selected' : ''}>${l}</option>`).join('')}</select>
    ${`<label>${ta('label', 2, 'What do you want them to answer?')}</label>`}
    ${r.kind === 'choice' ? F('', 'Answers', 'One per line', ta('options', 3, 'Practice\nMatch')) : ''}${r.kind === 'text' ? F('', 'Hint in the answer box', 'Optional', f('hint', 'Write a few sentences')) : ''}
    ${sc ? `<div class="row2">${F('', 'Text under ' + min, '', f('lo', 'Not at all'))}${F('', 'Text under 10', '', f('hi', 'Every point'))}</div>${F('', 'What each number means', 'Optional, one per line. It shows when a player taps the number.', ta('desc', 4, min + ': Not at all\n5: Half the time\n10: Every point'))}` : ''}</div>`;
}
function viewBuilder(){
  const weeks = Array.from({length: Math.max(program().weeks, B.week) + 1}, (_, w) => `<option value="${w}"${Number(B.week) === w ? ' selected' : ''}>${weekName(w)}${w ? ' (' + fmt(opens(w)) + ')' : ''}</option>`).join('');
  return `<a class="back" href="#weeks">‹ Modules</a>
    <div class="seg viewseg"><button data-show="edit" aria-pressed="${B.show === 'edit'}">Edit</button><button data-show="preview" aria-pressed="${B.show === 'preview'}">Player view</button></div>
    ${B.old ? `<div class="card hint"><div><b>There is older unsaved text on this device</b><p class="mute small">This module was changed somewhere else since then.</p></div><div class="bctl"><button class="btn sm" data-old="use">Use it</button><button class="btn sm" data-old="drop">Delete it</button></div></div>` : ''}
    <div class="build" data-show="${B.show}"><div class="edit">
      <div class="card">${F('', 'Week', '', `<select class="field" data-b="week">${weeks}</select>`)}${F('', 'Title', '', inp('title', 'This point only'))}${F('', 'One sentence about it', 'Shows under the title', inp('summary', 'What this week is about'))}</div>
      <div class="card">${F('', 'Video link', 'YouTube plays inside the app. Upload it as “Unlisted” if only the players should find it. Players have to tick off that they watched it.', inp('video', 'https://youtu.be/…'))}
        ${F('', 'Lesson', 'Write **bold** for bold, start a line with - for a bullet, with ## for a heading.', area('lesson', 10, 'The lesson in your own words'))}</div>
      <div class="card">${F('', 'Task on court', 'Also shows in their journal as this week’s task', area('task', 4, 'Say “this point only” before each point.'))}
        ${F('', 'Sheet', 'Optional: the notebook page they write this week. They can keep it in their archive.', inp('sheet', 'My thoughts under pressure'))}</div>
      <div class="card"><h2>Assignment</h2><p class="mute small">Every question has to be answered before they can hand it in.</p>${B.rows.map(rowHtml).join('')}<button class="btn sm" data-addq style="margin-top:16px">Add question</button></div>
      <div class="card"><h2>Optional: go deeper</h2><p class="mute small">Videos, articles or books on this topic. Players see them at the end of the week, marked as optional.</p>${B.res.map((r, i) => `<div class="rowed"><div class="bhead"><b>Link ${i + 1}</b><button class="icon" data-rmres="${i}" aria-label="Delete link">✕</button></div>
        <input class="field" data-r="title" data-i="${i}" value="${esc(r.title)}" placeholder="Name" aria-label="Name of link ${i + 1}"><input class="field" data-r="note" data-i="${i}" value="${esc(r.note || '')}" placeholder="Why it’s worth it (one sentence)" aria-label="Why link ${i + 1} is worth it"><input class="field" data-r="url" data-i="${i}" inputmode="url" value="${esc(r.url)}" placeholder="https://…" aria-label="Address of link ${i + 1}"></div>`).join('')}<button class="btn sm" data-addres style="margin-top:16px">Add link</button></div>
      <button class="linkbtn danger" data-del>Delete this module</button>
    </div><div class="preview"><p class="ph">This is what players see</p><div id="pv" inert></div></div></div>
    <div class="savebar"><span class="st" id="st" role="status"></span><span class="actions" style="margin:0;flex-wrap:nowrap"><button class="btn sm pri" data-save hidden>Save now</button><span id="vis">${sw(B)}</span></span></div>`;
}
function redraw(){ const y = scrollY; app.innerHTML = viewBuilder(); scrollTo(0, y); status(); preview(true); }

/* ---------- players ---------- */
const linkOf = p => location.origin + location.pathname.replace(/[^/]*$/, '') + '?p=' + p.code;
function viewPlayers(){
  const vis = S.modules.filter(m => m.visible).length;
  return `<div class="head"><h1>Players</h1><p>${plural(active().length, 'player')}. Each one gets their own link. Never send one player’s link to another.</p></div>
    <form class="addp" id="addp"><input class="field" name="name" maxlength="80" placeholder="Name of a new player" aria-label="Name of a new player" autocomplete="off"><button class="btn pri">Add</button></form>
    <div class="rows one">${S.players.map(p => { const quiet = p.active && (!p.last_entry || p.last_entry < addDays(today(), -6)); return `<div class="mrow"><a href="#player/${esc(p.id)}"><span class="rt"><b>${esc(p.name)}${p.active ? '' : ' <span class="tag">paused</span>'}</b>
      <small>${p.last_seen ? `${p.last_entry ? 'Last journal ' + esc(fmt(p.last_entry)) : 'No journal yet'}, ${plural(p.entries, 'entry', 'entries')}, ${p.work} of ${Math.max(vis, p.work)} assignments${quiet && p.last_entry ? ' <span class="danger">(quiet for a week)</span>' : ''}` : 'Hasn’t opened the link yet'}</small></span></a><button class="btn sm" data-copy="${esc(p.id)}">Copy link</button></div>`; }).join('') || '<p class="mute empty">No players yet. Add the first one above.</p>'}</div>`;
}
function viewPlayer(p, tab){
  const J = S.settings.journal || {}, T = [['journal', 'Journal', cur.entries], ['work', 'Assignments', cur.work], ['sheets', 'Sheets', cur.sheets]], none = t => `<p class="mute empty">${t}</p>`, hidden = (a, b) => `<article class="entry hid"><div class="h"><span><b>${esc(a)}</b> <span class="tag priv">Private</span></span><span class="mute small">${esc(b)}</span></div></article>`;
  const body = tab === 'work' ? cur.work.map(w => U.workCard(w)).join('') || none('Nothing handed in yet.')
    : tab === 'sheets' ? cur.sheets.map(s => s.shared === false ? hidden('Private sheet', fmtTs(s.updated_at || s.created_at)) : `<article class="entry"><div class="h"><b>${esc(s.title)}</b><span class="mute small">${esc(fmtTs(s.updated_at || s.created_at))}</span></div><dl><dd>${esc(s.body)}</dd></dl></article>`).join('') || none('No sheets yet.')
    : cur.entries.length ? U.charts(cur.entries, J) + cur.entries.map(e => e.shared === false ? hidden(fmt(e.date), 'Journal entry') : U.entryCard(e, J, '', {coach: true})).join('') : none('No journal entries yet.');
  return `<a class="back" href="#players">‹ Players</a><div class="head"><h1>${esc(p.name)}</h1><p>${p.last_seen ? 'Last opened the app ' + esc(fmtTs(p.last_seen)) : 'Hasn’t opened the link yet'}${p.active ? '' : '. Paused, the link doesn’t work right now'}</p></div>
    <div class="actions"><button class="btn sm" data-copy="${esc(p.id)}">Copy link</button><button class="linkbtn" data-pause="${esc(p.id)}">${p.active ? 'Pause this player' : 'Let them back in'}</button></div>
    <div class="seg folders">${T.map(([k, l, x]) => `<a href="#player/${esc(p.id)}/${k}"${k === tab ? ' aria-current="true"' : ''}>${l} <small>${x.length}</small></a>`).join('')}</div>${body}`;
}

/* ---------- router ---------- */
const locked = msg => { nav.hidden = true; app.innerHTML = `<div class="head"><h1>Coach page</h1><p>${esc(msg)}</p></div>`; };
let nth = 0;
async function route(){
  const mine = ++nth, h = location.hash || '#weeks'; let m, tab = 'weeks';
  if(!CC) return locked('Open your personal coach link.');
  if(B && h !== '#module/' + B.id){ if(B.dirty && !B.visible && B.title.trim()) save(); B = null; }
  try{
    if(!S) await load();
    if((m = h.match(/^#player\/([\w-]+)(?:\/(\w+))?/))){ if(!cur || cur.id !== m[1]) cur = await rpc('cohort_coach_player', {p_player: m[1]}); }
    else if(h === '#players') cur = null;
  }catch(e){ if(mine !== nth) return; return /not allowed/i.test(e.message) ? locked('This coach link doesn’t work. Ask Jarvis for the right one.') : (app.innerHTML = `<div class="head"><h1>Couldn’t load</h1><p>Check your internet and reload. (${esc(e.message)})</p></div>`); }
  if(mine !== nth) return;
  nav.hidden = false; let x;
  if((x = h.match(/^#module\/([\w-]+)$/)) && (B || S.modules.some(k => k.id === x[1]))){ if(!B) openB(S.modules.find(k => k.id === x[1])); redraw(); }
  else if(m && (x = S.players.find(p => p.id === m[1]))){ tab = 'players'; app.innerHTML = viewPlayer(x, m[2] || 'journal'); }
  else if(h === '#players'){ tab = 'players'; app.innerHTML = viewPlayers(); }
  else app.innerHTML = viewModules();
  nav.querySelectorAll('a').forEach(a => a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
}
addEventListener('hashchange', () => { scrollTo(0, 0); route(); });
// back on this page (maybe edited on another device): get the newest version, unless something is unsaved
document.addEventListener('visibilitychange', async () => {
  if(document.hidden || !S || (B && B.dirty)) return;
  const id = cur && cur.id;
  try{ await load(); if(id) cur = await rpc('cohort_coach_player', {p_player: id}); }catch(e){ return; }
  if(B && !B.dirty){ const m = S.modules.find(x => x.id === B.id); if(m && m.updated_at !== B.base){ openB(m); redraw(); } } else if(!B && !document.querySelector('#addp input:focus')) route();
});
addEventListener('beforeunload', e => { if(B && B.dirty && B.title.trim()) e.preventDefault(); });

/* ---------- events ---------- */
document.addEventListener('input', e => {
  const t = e.target, d = t.dataset; if(!B) return;
  if(d.b){ B[d.b] = d.b === 'week' ? Number(t.value) : t.value; changed(); }
  else if(d.f){ B.rows[d.i][d.f] = t.value; changed(); }
  else if(d.r){ B.res[d.i][d.r] = t.value; changed(); }
});
document.addEventListener('change', e => { const t = e.target; if(B && t.dataset.kind){ B.rows[t.dataset.kind].kind = t.value; changed(); redraw(); } });
document.addEventListener('submit', async e => {
  if(e.target.id !== 'addp') return; e.preventDefault();
  const name = e.target.elements.name.value.trim(), btn = e.target.querySelector('button'); if(!name) return;
  btn.disabled = true;
  try{ await rpc('cohort_coach_player_add', {p_id: uuid(), p_name: name}); await load(); route(); toast(name + ' is in. Copy the link and send it to them.'); }catch(err){ btn.disabled = false; toast('Couldn’t add: ' + err.message); }
});
const sure = (el, txt) => { if(el.dataset.sure) return true; el.dataset.sure = 1; el.textContent = txt; return false; };
document.addEventListener('click', async e => {
  const t = e.target; let el;
  try{
    if((el = t.closest('[data-vis]'))){ if(el.disabled) return; const on = el.getAttribute('aria-checked') !== 'true'; el.disabled = true;
      try{ await setVisible(el.dataset.vis, on); }finally{ el.disabled = false; }
      if(B){ document.getElementById('vis').innerHTML = sw(B); status(); } else route(); return; }
    if(t.closest('[data-new]')){ const used = S.modules.map(m => m.week); let w = 1; while(used.includes(w)) w++; openB({id: uuid(), week: Math.min(w, 52), data: {}}); location.hash = '#module/' + B.id; return; }
    if((el = t.closest('[data-copy]'))){ const p = S.players.find(x => x.id === el.dataset.copy), l = linkOf(p);
      try{ await navigator.clipboard.writeText(l); toast('Link copied. Send it only to ' + p.name + '.'); }catch(err){ prompt('Copy ' + p.name + '’s link:', l); } return; }
    if((el = t.closest('[data-pause]'))){ const p = S.players.find(x => x.id === el.dataset.pause); if(p.active && !sure(el, 'Tap again: their link stops working')) return;
      await rpc('cohort_coach_player_set', {p_id: p.id, p_name: p.name, p_active: !p.active}); await load(); route(); return; }
    if(!B) return;
    if(t.closest('[data-save]')){ if(await save()) toast(B.visible ? 'Players see the new version now.' : 'Saved.'); return; }
    if((el = t.closest('button[data-show]'))){ B.show = el.dataset.show; document.querySelector('.build').dataset.show = B.show; document.querySelectorAll('button[data-show]').forEach(b => b.setAttribute('aria-pressed', b === el)); preview(true); scrollTo(0, 0); return; }
    if((el = t.closest('[data-old]'))){ if(el.dataset.old === 'use'){ const o = B.old; Object.assign(B, o, {base: B.base, visible: B.visible, show: B.show, old: null}); changed(); } else { ls.del('draft-' + B.id); B.old = null; } redraw(); return; }
    if(t.closest('[data-addq]')){ B.rows.push(newQ()); redraw(); const a = document.querySelectorAll('[data-f="label"]'); a[a.length - 1].focus(); return; }
    if(t.closest('[data-addres]')){ B.res.push({title: '', url: ''}); redraw(); const a = document.querySelectorAll('[data-r="title"]'); a[a.length - 1].focus(); return; }
    if((el = t.closest('[data-rm]'))){ const i = Number(el.dataset.rm); if(B.rows[i].label.trim() && !sure(el, 'Delete?')) return; B.rows.splice(i, 1); changed(); redraw(); return; }
    if((el = t.closest('[data-rmres]'))){ B.res.splice(Number(el.dataset.rmres), 1); changed(); redraw(); return; }
    if((el = t.closest('[data-mv]'))){ const i = Number(el.dataset.i), j = i + Number(el.dataset.mv); [B.rows[i], B.rows[j]] = [B.rows[j], B.rows[i]]; changed(); redraw(); return; }
    if((el = t.closest('[data-del]'))){ if(!sure(el, 'Tap again to delete this module for good')) return;
      clearTimeout(timer); if(saving) await saving; await rpc('cohort_coach_module_delete', {p_id: B.id}); ls.del('draft-' + B.id); S.modules = S.modules.filter(m => m.id !== B.id); B = null; location.hash = '#weeks'; toast('Module deleted.'); }
  }catch(err){ toast(err.server ? 'That didn’t work: ' + err.message : 'No connection. Try again.'); }
});
route();
})();
