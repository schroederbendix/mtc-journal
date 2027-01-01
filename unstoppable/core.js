/* PROJECT UNSTOPPABLE: shared by the player app (app.js) and the coach page (coach.js).
   Helpers, the database call, question types and how a module looks. */
window.U = (function(){
'use strict';
const CFG = window.JOURNAL || {};
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2, '0');
const dkey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const today = () => dkey(new Date());
const parse = k => { const [y, m, d] = String(k).split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (k, n) => { const d = parse(k); d.setDate(d.getDate() + n); return dkey(d); };
const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
const fmt = k => parse(k).toLocaleDateString('en-US', {weekday: 'short', month: 'short', day: 'numeric'});
const fmtLong = k => parse(k).toLocaleDateString('en-US', {weekday: 'long', month: 'long', day: 'numeric'});
const fmtTs = ts => ts ? fmt(dkey(new Date(ts))) : '';
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
const store = pre => ({
  get(k, d){ try{ const v = localStorage.getItem(pre + k); return v == null ? d : JSON.parse(v); }catch(e){ return d; } },
  set(k, v){ try{ localStorage.setItem(pre + k, JSON.stringify(v)); }catch(e){} },
  del(k){ try{ localStorage.removeItem(pre + k); }catch(e){} }
});
const toastEl = document.getElementById('toast');
function toast(m){ toastEl.textContent = m; toastEl.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => toastEl.hidden = true, 3600); }

async function rpc(fn, body){
  const r = await fetch(CFG.supabaseUrl + '/rest/v1/rpc/' + fn, {method: 'POST',
    headers: {'apikey': CFG.supabaseKey, 'Content-Type': 'application/json'}, body: JSON.stringify(body || {})});
  const txt = await r.text();
  let data = null, bad = false; try{ data = txt ? JSON.parse(txt) : null; }catch(e){ bad = true; }
  if(!r.ok || bad){
    const err = new Error((data && data.message) || 'HTTP ' + r.status); err.status = r.status;
    // server: the database itself said no. Everything else (WiFi filter, outage) is worth trying again.
    err.server = !!(data && data.code) && (r.status < 500 || data.code === 'P0002'); throw err;   // P0002 ("not found") arrives as a 500
  }
  return data;
}

/* ---------- links, video, simple text formatting ---------- */
const safeUrl = u => { u = String(u || '').trim(); return /^https?:\/\/\S+$/i.test(u) ? u : ''; };
const ytId = url => { const m = String(url || '').match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:\S*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/); return m ? m[1] : null; };
const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
// blank line = new paragraph, "- " = bullet, "1. " = numbered, "## " = heading, **bold**
function rich(text){
  const out = []; let list = null, para = [];
  const endP = () => { if(para.length){ out.push('<p>' + para.join('<br>') + '</p>'); para = []; } };
  const endL = () => { if(list){ out.push(`<${list.t}>${list.i.map(x => '<li>' + x + '</li>').join('')}</${list.t}>`); list = null; } };
  String(text || '').replace(/\r/g, '').split('\n').forEach(l => {
    const s = l.trim(); let m;
    if(!s){ endP(); endL(); }
    else if((m = s.match(/^#{1,3}\s+(.*)/))){ endP(); endL(); out.push('<h3>' + inline(m[1]) + '</h3>'); }
    else if((m = s.match(/^[-•*]\s+(.*)/)) || /^\d+[.)]\s+/.test(s)){
      const t = m ? 'ul' : 'ol'; endP(); if(list && list.t !== t) endL();
      list = list || {t, i: []}; list.i.push(inline(m ? m[1] : s.replace(/^\d+[.)]\s+/, ''))); }
    else { endL(); para.push(inline(s)); }
  });
  endP(); endL(); return out.join('');
}

/* ---------- questions ----------
   f = {qs: questions, d: {questionId: value}}. Types: text, choice, yesno, scale, balance, average.
   show: {q, is} (or a list) shows a question only after a certain answer. */
const conds = q => !q.show ? [] : Array.isArray(q.show) ? q.show : [q.show];
const visible = (f, q) => conds(q).every(c => f.d[c.q] === c.is && f.qs.some(x => x.id === c.q && visible(f, x)));
const shown = f => f.qs.filter(q => visible(f, q));
const scoreOf = (q, v) => q && q.type === 'balance' && typeof v === 'number' ? 10 - Math.abs(v) : v;   // the middle is 10
const avgOf = (f, q) => { const v = (q.of || []).map(id => scoreOf(f.qs.find(x => x.id === id), f.d[id])).filter(x => typeof x === 'number');
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10 : null; };
const blank = v => v == null || (typeof v === 'string' && !v.trim());
const missing = f => shown(f).filter(q => q.required && q.type !== 'average' && blank(f.d[q.id]));
const collect = f => shown(f).map(q => ({id: q.id, q: q.store || q.label, v: q.type === 'average' ? avgOf(f, q) : typeof f.d[q.id] === 'string' ? f.d[q.id].trim() : f.d[q.id]})).filter(a => !blank(a.v));
const scaleText = (q, v) => { const s = (q.scale || []).slice().sort((a, b) => b[0] - a[0]).find(x => v >= x[0]); return s ? s[1] : ''; };
const balText = (q, v) => { const bit = Math.abs(v) <= (q.range || 5) * .4;
  return (q.score ? scoreOf(q, v) + '/10 · ' : '') + (v === 0 ? 'In the middle' : v < 0 ? (bit ? 'A bit too loose' : 'Too loose, unfocused') : (bit ? 'A bit too tight' : 'Too tight, tense')); };
const valueText = (q, v) => {
  if(typeof v === 'boolean') return v ? 'Yes' : 'No';
  if(q.type === 'balance' && typeof v === 'number') return balText(q, v) + ' (' + (v > 0 ? '+' : '') + v + ')';
  if((q.type === 'scale' || q.type === 'average') && typeof v === 'number') return v + '/10';
  return String(v == null ? '' : v);
};
// the day's score, who you were, best trait and the one to work on
function dayOf(A, J){
  const sq = (J.questions || []).find(q => q.type === 'average' && q.hide), a = sq && (A || []).find(x => x.id === sq.id); if(!a || typeof a.v !== 'number') return null;
  const T = sq.of.map(id => ({name: (J.questions.find(q => q.id === id) || {}).short || id, v: scoreOf(J.questions.find(q => q.id === id), ((A.find(x => x.id === id)) || {}).v)})).filter(x => typeof x.v === 'number'), vs = T.map(x => x.v), hi = Math.max(...vs), lo = Math.min(...vs);
  return {score: a.v, type: (J.types || []).find(t => a.v >= t.min) || {name: '', text: ''}, traits: T, best: hi > lo ? T.filter(x => x.v === hi).map(x => x.name) : [], next: hi > lo ? T.filter(x => x.v === lo).map(x => x.name) : []};
}
const answersList = (A, qs, skip) => `<dl>${(A || []).filter(a => a !== skip && !blank(a.v)).map(a =>
  `<dt>${esc(a.q)}</dt><dd>${esc(valueText((qs || []).find(q => q.id === a.id) || {}, a.v))}</dd>`).join('')}</dl>`;

function inputFor(f, q){
  const v = f.d[q.id], id = esc(q.id), opt = q.required ? '' : ' <span class="opt">(optional)</span>';
  const help = (q.help ? `<span class="help">${esc(q.help)}</span>` : '') + (q.task ? `<div class="wtask"><b>${esc(q.taskTitle || 'This week’s task')}</b>${rich(q.task)}</div>` : '');
  const lbl = `<span class="lbl">${esc(q.label)}${opt}</span>${help}`;
  if(q.type === 'average'){ const a = avgOf(f, q);
    return `<div class="q avg"><span><span class="lbl">${esc(q.label)}</span>${help}</span><span class="avgval" data-avg="${id}">${a == null ? '–' : a + '<small>/10</small>'}</span></div>`; }
  if(q.type === 'choice' || q.type === 'yesno'){
    const opts = q.type === 'yesno' ? [['Yes', true], ['No', false]] : (q.options || []).map(o => [o, o]);
    return `<div class="q" role="group" aria-label="${esc(q.label)}">${lbl}<div class="seg">${opts.map(([l, x]) =>
      `<button type="button" data-q="${id}" data-val="${esc(JSON.stringify(x))}" aria-pressed="${v === x}">${esc(l)}</button>`).join('')}</div></div>`; }
  if(q.type === 'balance'){ const R = q.range || 5, e = q.ends || ['Too loose, unfocused', 'In the middle', 'Too tight, tense'], set = typeof v === 'number';
    return `<div class="q">${lbl}<input type="range" class="bal${set ? '' : ' unset'}" min="-${R}" max="${R}" step="1" value="${set ? v : 0}" data-bal="${id}" aria-label="${esc(q.label)}">
      <div class="ends three"><span>${esc(e[0])}</span><span>${esc(e[1])}</span><span>${esc(e[2])}</span></div>
      <div class="sdesc" data-desc="${id}">${set ? esc(balText(q, v)) : 'Move the dot to where you were'}</div></div>`; }
  if(q.type === 'scale'){ const min = q.min == null ? 0 : q.min, e = q.ends || [String(min), '10'];
    return `<div class="q" role="group" aria-label="${esc(q.label)}">${lbl}<div class="scale" style="grid-template-columns:repeat(${11 - min},1fr)">${Array.from({length: 11 - min}, (_, k) => { const i = k + min;
      return `<button type="button" data-q="${id}" data-val="${i}" aria-pressed="${v === i}" style="--h:${Math.round(120 * (i - min) / (10 - min))}">${i}</button>`; }).join('')}</div>
      <div class="ends"><span>${esc(e[0])}</span><span>${esc(e[1])}</span></div><div class="sdesc" data-desc="${id}">${v == null ? '' : esc(scaleText(q, v))}</div></div>`; }
  return `<label class="q">${lbl}<textarea class="line" data-in="${id}" rows="${q.rows || 3}" placeholder="${esc(q.placeholder || 'Write a few sentences')}">${esc(v || '')}</textarea></label>`;
}

/* ---------- a module, exactly as the player sees it ---------- */
const hasVideo = m => !!safeUrl((m.data || {}).video);
const watchBtn = (on, fixed) => `<div class="q watch"><button type="button" ${fixed ? 'disabled' : 'data-q="_video" data-val="true"'} aria-pressed="${!!on}"><i><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg></i>I’ve watched the video</button></div>`;
function moduleView(m, o){
  const d = m.data || {}, vid = ytId(d.video), link = safeUrl(d.video), res = (d.resources || []).filter(r => safeUrl(r.url));
  return `<div class="head"><p class="wk">${weekName(m.week)}</p><h1>${esc(m.title || 'Untitled module')}</h1>${d.summary ? `<p>${esc(d.summary)}</p>` : ''}${o.status || ''}</div>
    ${vid ? `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${esc(vid)}?rel=0&playsinline=1" title="${esc(m.title)}" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe></div>` : ''}
    ${link ? `<p class="under"><a href="${esc(link)}" target="_blank" rel="noopener">${vid ? 'Open in YouTube' : 'Open the video'}</a></p>${o.watch == null ? watchBtn(false) : o.watch}` : ''}
    ${d.lesson ? `<section class="card rich"><h2>Lesson</h2>${rich(d.lesson)}</section>` : ''}
    ${d.task ? `<section class="card rich"><h2>On court this week</h2>${rich(d.task)}</section>` : ''}
    ${d.sheet ? `<section class="card rich" id="sheet"><h2>Your sheet: ${esc(d.sheet)}</h2><p class="mute">Write it in your own notebook, or keep it here in your archive.</p>${o.sheetBtn || '<span class="btn sm">Write this sheet</span>'}</section>` : ''}
    ${(d.questions || []).length ? `<section class="card" id="assignment"><h2>Assignment</h2>${o.form}</section>` : o.noQ || ''}
    ${res.length ? `<section class="card optional"><h2>Go deeper <span class="tag">Optional</span></h2><p class="mute">Not part of your week. Only if you want more on this topic.</p><ul class="res">${res.map(r => `<li><a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener">${esc(r.title || r.url)}${r.note ? `<span class="note">${esc(r.note)}</span>` : ''}</a></li>`).join('')}</ul></section>` : ''}`;
}
const weekName = w => Number(w) === 0 ? 'Before we start' : 'Week ' + w;

/* ---------- charts: the last ratings of one question ---------- */
function chart(list, q, n){
  const pts = list.map(e => ({e, v: ((e.answers || []).find(a => a.id === q.id) || {}).v})).filter(p => typeof p.v === 'number').slice(0, n || 20).reverse();
  if(pts.length < 2) return '';
  const W = 600, H = 150, P = 24, X = i => P + i * (W - 2 * P) / (pts.length - 1), Y = v => H - 20 - (v / 10) * (H - 36);
  const avg = Math.round(pts.reduce((a, p) => a + p.v, 0) / pts.length * 10) / 10;
  return `<div class="card chart"><div class="chh"><b>${esc(q.short || q.label)}</b><span class="big">${avg}<small> average, last ${pts.length}</small></span></div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(q.short || q.label)}: last ${pts.length} ratings, average ${avg}">
      ${[0, 5, 10].map(v => `<line x1="${P}" x2="${W - P}" y1="${Y(v)}" y2="${Y(v)}" stroke="rgba(255,255,255,.14)"/><text x="${P - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="12" fill="#A6B1C8">${v}</text>`).join('')}
      <polyline points="${pts.map((p, i) => X(i).toFixed(1) + ',' + Y(p.v).toFixed(1)).join(' ')}" fill="none" stroke="#7FAEF7" stroke-width="2.4" stroke-linejoin="round"/>
      ${pts.map((p, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="4" fill="#7FAEF7"><title>${esc(fmt(p.e.date))}: ${p.v}/10</title></circle>`).join('')}
    </svg></div>`;
}
const charts = (entries, J) => { const c = (J.headline || []).map(h => (J.questions || []).find(q => q.id === h)).filter(Boolean).map(q => chart(entries, q)).join(''); return c ? `<div class="charts">${c}</div>` : ''; };
// one journal entry, one handed-in assignment, one sheet (same look for player and coach)
function entryCard(e, J, foot, o){
  const A = e.answers || [], qs = J.questions || [], day = dayOf(A, J), val = id => (A.find(a => a.id === id) || {}).v, type = A.find(a => a.id === 'type'), top = (J.headline || []).map(h => A.find(a => a.id === h)).find(Boolean), tq = top && qs.find(q => q.id === top.id);
  return `<article class="entry"><div class="h"><span><b>${esc(fmt(e.date))}</b>${type ? ` <span class="tag">${esc(type.v)}</span>` : ''}${e.shared === false ? ' <span class="tag priv">Private</span>' : ''}</span>
    ${top && typeof top.v === 'number' ? `<span class="score"><small class="lbl">${esc(tq ? tq.short || tq.label : top.q)}</small> ${top.v}<small>/10</small></span>` : ''}</div>
    ${day && day.type.name ? `<p class="small">${o && o.coach ? 'Was' : 'You were'} <b>${esc(day.type.name)}</b></p>` : ''}${val('opponent') ? `<p class="mute small">vs. ${esc(val('opponent'))}${val('result') ? ', ' + esc(val('result')) : ''}</p>` : ''}
    ${e.pending ? '<p class="pending">Not sent yet. It goes out by itself when the connection works.</p>' : ''}
    <details><summary>All answers</summary>${answersList(A.filter(a => a !== type && !(day && a === top)), qs)}</details>${foot || ''}</article>`;
}
function workCard(w, foot){
  return `<article class="entry"><div class="h"><span><b>${esc(w.title)}</b> <span class="tag">${weekName(w.week)}</span></span></div>
    <p class="mute small">Handed in ${esc(fmtTs(w.created_at))}${w.updated_at ? ', changed ' + esc(fmtTs(w.updated_at)) : ''}</p>
    ${w.pending ? '<p class="pending">Not sent yet. It goes out by itself when the connection works.</p>' : ''}
    <details><summary>Answers</summary>${answersList(w.answers, w.questions)}</details>${foot || ''}</article>`;
}
// "Bendix can see this": above Save on journal entries and sheets
const shareRow = (on, what) => `<button type="button" class="share" role="switch" aria-checked="${!!on}" data-share data-what="${esc(what)}"><span><b>Bendix can see this</b><small>${on ? 'Turn it off to keep it to yourself.' : what === 'sheet' ? 'Off. He only sees that you have a private sheet.' : 'Off. He only sees the date, not what you wrote.'}</small></span><i></i></button>`;
return {dayOf, shareRow, esc, today, parse, addDays, daysBetween, fmt, fmtLong, fmtTs, uuid, plural, store, toast, rpc, safeUrl, ytId, rich, visible, shown, avgOf, missing, collect,
  scaleText, balText, answersList, inputFor, hasVideo, watchBtn, moduleView, weekName, charts, entryCard, workCard};
})();
