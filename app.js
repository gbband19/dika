// DIKA – Kroatischer Kulturverein Augsburg
// Prijava Google računom (Firebase Authentication), podaci u Cloud Firestoreu.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, getDoc, onSnapshot, setDoc, addDoc, updateDoc, deleteDoc, query, where, serverTimestamp, arrayUnion, arrayRemove } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { T } from "./i18n.js";
window.__splash?.(45);

/* ---------- Razine pristupa ----------
   0 čeka odobrenje · 1 predsjednik · 2 zamjenik · 3 blagajnik · 4 tajnica
   5 član odbora · 6 član KUD-a · 7 neaktivni član
   can(n) = razina je između 1 i n (manji broj = više ovlasti) */
const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
let db;
try { db = initializeFirestore(fbApp, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
catch (e) { db = initializeFirestore(fbApp, {}); }
/* ---------- Jezik i pomoćne funkcije ---------- */
const LK = 'dika-lang';
let L; try { L = localStorage.getItem(LK); } catch (e) {}
if (!T[L]) L = /^de/i.test(navigator.language) ? 'de' : /^en/i.test(navigator.language) ? 'en' : 'hr';
let t = T[L];

const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const parse = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const skN = i => t.sk[i] ?? '';
// Član može biti u više sekcija: sks = [..]; sk = glavna (prva) sekcija
const memberSks = c => (Array.isArray(c?.sks) && c.sks.length ? c.sks : [c?.sk ?? 0]).map(Number);
const hasSk = (c, s) => memberSks(c).includes(+s);
const skNames = c => memberSks(c).map(skN).join(', ');
const fmt = s => { const d = parse(s); return L === 'en' ? `${t.mj[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}` : `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}${L === 'hr' ? '.' : ''}`; };
const empty = x => `<div class="empty">${x}</div>`;

let toastT;
function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), 3200); }
function errText(e) {
  const c = e?.code || '';
  if (/invalid-credential|wrong-password|user-not-found/.test(c)) return t.e_cred;
  if (/email-already-in-use/.test(c)) return t.e_inuse;
  if (/weak-password/.test(c)) return t.e_weak;
  if (/invalid-email|missing-email/.test(c)) return t.e_email;
  if (/too-many-requests/.test(c)) return t.e_many;
  if (/network|unavailable/.test(c)) return t.e_net;
  if (/permission-denied/.test(c)) return t.e_perm;
  if (/quota_exceeded|resource_exhausted/.test(c)) return t.e_many;
  return t.e_gen + (c || e?.message || e);
}
const fail = e => { console.error(e); toast(errText(e)); };

/* ---------- Stanje ---------- */
const S = { uid: null, me: null, info: {}, obavijesti: [], nastupi: [], probe: [], clanovi: [], dolasci: {}, clanarine: [], pozivnice: [], radionice: [], potvrde: {}, djeca: [], _fa: [], _fb: [], albumi: null };
let meUnsub = null, dataUnsubs = [];
// Administrator = vlasnik aplikacije (samo jedna osoba); ima sve ovlasti bez obzira na razinu u KUD-u
// 8 = voditelj/ica – ista prava kao tajnica (razina 4)
const effLvl = r => r === 8 ? 4 : r;
const lvl = () => owner ? 1 : effLvl(S.me?.role ?? 0);
const can = n => lvl() >= 1 && lvl() <= n;

function screen(name) {
  if (name !== 'load') window.__splashDone?.();
  for (const s of ['login', 'auth', 'load', 'pending', 'app']) $('s-' + s).hidden = s !== name;
  $('nav').hidden = name !== 'app';
  $('meBtn').hidden = !(name === 'app' || name === 'pending');
}

/* ---------- Prijava Google računom ---------- */
let owner = false, adminUid = null, myEmail = '', myName = '', creating = false, creatingAdmin = false, adminUnsub = null, slowT = null;
const isAdm = c => !!c && !!adminUid && c.id === adminUid;
$('gBtn').onclick = async () => {
  const msg = $('gMsg'); msg.className = 'msg'; msg.textContent = '';
  const prov = new GoogleAuthProvider(); prov.setCustomParameters({ prompt: 'select_account' });
  try { await signInWithPopup(auth, prov); }
  catch (err) {
    if (/popup-blocked|operation-not-supported|popup-closed-by-user|cancelled-popup/.test(err?.code || '')) {
      if (!/closed-by-user|cancelled/.test(err.code)) return signInWithRedirect(auth, prov);
      return;
    }
    msg.className = 'msg err'; msg.textContent = errText(err);
  }
};
$('regForm').onsubmit = async e => {
  e.preventDefault();
  const ime = $('aIme').value.trim(); if (!ime) return $('aIme').focus();
  $('aBtn').disabled = true;
  try { await setDoc(doc(db, 'clanovi', S.uid), { ime, email: myEmail, sk: +$('aSk').value, sks: [+$('aSk').value], tel: '', uloga: '', role: 0, racun: true, created: serverTimestamp() }); }
  catch (err) { $('aMsg').className = 'msg err'; $('aMsg').textContent = errText(err); }
  finally { $('aBtn').disabled = false; }
};
function watchMe() {
  window.__splash?.(80);
  meUnsub = onSnapshot(doc(db, 'clanovi', S.uid), snap => {
    clearTimeout(slowT);
    const prev = S.me?.role;
    S.me = snap.exists() ? { id: snap.id, ...snap.data() } : null;
    if (!S.me) {
      stopData();
      if (owner) {   // administrator se sam upisuje kao član
        if (!creating) { creating = true; setDoc(doc(db, 'clanovi', S.uid), { ime: myName || 'Administrator', email: myEmail, sk: 0, tel: '', uloga: '', role: 6, racun: true, created: serverTimestamp() }).catch(fail); }
        return;
      }
      if (!$('aIme').value) $('aIme').value = myName; screen('auth'); return;
    }
    if (!can(7)) { stopData(); screen('pending'); renderMe(); return; }
    if (prev !== S.me.role || !dataUnsubs.length) startData();
    screen('app'); applyAccess(); render();
  }, e => { clearTimeout(slowT); fail(e); });
}
onAuthStateChanged(auth, u => {
  window.__splash?.(65);
  meUnsub?.(); meUnsub = null; adminUnsub?.(); adminUnsub = null; stopData();
  S.me = null; S.uid = u?.uid || null; owner = false; adminUid = null; creating = false;
  if (!u) { screen('login'); return; }
  myEmail = u.email || ''; myName = u.displayName || '';
  screen('load');
  slowT = setTimeout(() => { $('s-load').textContent = t.slow; }, 10000);
  adminUnsub = onSnapshot(doc(db, 'config', 'admin'), async s => {
    if (!s.exists()) {   // prvi korisnik postaje Administrator
      if (!creatingAdmin) { creatingAdmin = true; try { await setDoc(doc(db, 'config', 'admin'), { uid: u.uid, created: serverTimestamp() }); } catch (err) { fail(err); } }
      return;
    }
    adminUid = s.data().uid; const was = owner; owner = adminUid === u.uid;
    if (!meUnsub) watchMe();
    else if (was !== owner && S.me) { startData(); applyAccess(); render(); }
  }, e => { clearTimeout(slowT); fail(e); });
});

/* ---------- Pretplate na podatke prema razini ---------- */
function stopData() { dataUnsubs.forEach(f => f()); dataUnsubs = []; Object.assign(S, { info: {}, obavijesti: [], nastupi: [], probe: [], clanovi: [], dolasci: {}, clanarine: [], pozivnice: [], radionice: [], potvrde: {}, djeca: [], _fa: [], _fb: [], albumi: null }); galSub = false; }
const listOf = snap => snap.docs.map(d => ({ id: d.id, ...d.data() }));
function sub(ref, set) { dataUnsubs.push(onSnapshot(ref, s => { set(s); render(); }, fail)); }
function startData() {
  stopData();
  sub(doc(db, 'info', 'main'), s => S.info = s.exists() ? s.data() : {});
  sub(collection(db, 'obavijesti'), s => S.obavijesti = listOf(s));
  sub(collection(db, 'nastupi'), s => S.nastupi = listOf(s));
  if (can(6)) {
    sub(collection(db, 'probe'), s => S.probe = listOf(s));
    sub(collection(db, 'radionice'), s => S.radionice = listOf(s));
    sub(collection(db, 'potvrde'), s => { S.potvrde = {}; s.docs.forEach(d => S.potvrde[d.id] = d.data()); });
    sub(collection(db, 'clanovi'), s => S.clanovi = listOf(s));
    sub(collection(db, 'dolasci'), s => { S.dolasci = {}; s.docs.forEach(d => S.dolasci[d.id] = d.data()); });
  }
  if (can(4)) sub(collection(db, 'pozivnice'), s => S.pozivnice = listOf(s));
  sub(query(collection(db, 'clanovi'), where('roditelji', 'array-contains', S.uid)), s => S.djeca = listOf(s));
  if (can(3)) sub(collection(db, 'clanarine'), s => S.clanarine = listOf(s));
  else {
    const merge = () => { const m = {}; [...S._fa, ...S._fb].forEach(f => m[f.id] = f); S.clanarine = Object.values(m); };
    sub(query(collection(db, 'clanarine'), where('clan', '==', S.uid)), s => { S._fa = listOf(s); merge(); });
    sub(query(collection(db, 'clanarine'), where('vidi', 'array-contains', S.uid)), s => { S._fb = listOf(s); merge(); });
  }
}

/* ---------- Prikaz ---------- */
function staticText() {
  if (typeof renderInstall === 'function' && !$('instBar').hidden) renderInstall();
  document.documentElement.lang = L;
  document.querySelectorAll('[data-t]').forEach(e => e.textContent = t[e.dataset.t]);
  document.querySelectorAll('[data-tf]').forEach(e => e.textContent = t.f[e.dataset.tf]);
  document.querySelectorAll('#lang button').forEach(b => b.classList.toggle('on', b.dataset.l === L));
  $('kudTag').textContent = t.tag; $('q').placeholder = t.search; $('fClose').setAttribute('aria-label', t.close);
  const opts = t.sk.map((n, i) => `<option value="${i}">${esc(n)}</option>`).join('');
  for (const id of ['aSk', 'attSk']) { const v = $(id).value; $(id).innerHTML = opts; if (v) $(id).value = v; }
}
function applyAccess() {
  document.querySelectorAll('[data-need]').forEach(e => e.hidden = !can(+e.dataset.need));
  const cur = document.querySelector('nav button.on');
  if (cur?.hidden) showView('home');
}
function showView(v) {
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  document.querySelectorAll('.view').forEach(x => x.classList.toggle('on', x.id === 'v-' + v));
  scrollTo(0, 0);
}
const initials = n => String(n || '?').trim().split(/\s+/).map(x => x[0] || '').join('').slice(0, 2).toUpperCase();
function renderMe() { $('meBtn').textContent = initials(S.me?.ime); $('meBtn').setAttribute('aria-label', t.ft.profil); }

const delBtn = (k, need) => can(need) ? `<button class="x" data-del="${k}" aria-label="${esc(t.del)}">×</button>` : '';
const dateBox = s => { const d = parse(s); return `<div class="date"><b>${d.getDate()}</b><span>${t.mj[d.getMonth()]}</span></div>`; };
const chips = a => (Array.isArray(a) ? a : []).map(i => `<span class="chip">${esc(skN(i))}</span>`).join('');
const gigCard = g => `<div class="card row">${dateBox(g.datum)}<div class="grow"><b>${esc(g.naziv)}</b><div class="mute">${esc(g.vrijeme)}${g.mjesto ? ' · ' + esc(g.mjesto) : ''}</div>${g.opis ? `<div style="font-size:15px;margin-top:4px">${esc(g.opis)}</div>` : ''}<div>${chips(g.sk)}</div></div>${delBtn('nastupi:' + g.id, 5)}</div>`;
const readers = () => S.clanovi.filter(c => (c.role >= 1 && c.role <= 8) && c.racun !== false);
const isRead = n => !!(n.procitali && n.procitali[S.uid]);
const newsCard = n => {
  const mine = isRead(n);
  let foot = mine ? `<div class="readok">✓ ${esc(t.readOk)}</div>` : `<button class="btn sm" style="margin-top:10px;width:100%" data-read="${esc(n.id)}">${esc(t.confirmRead)}</button>`;
  if (can(5)) { const rs = readers(), a = rs.filter(c => n.procitali && n.procitali[c.id]).length; foot += `<div class="row" style="margin-top:8px"><span class="mute grow">${esc(t.readCount(a, rs.length))}</span>${a < rs.length ? `<button class="link" data-unread="${esc(n.id)}">${esc(t.whoNot)}</button>` : ''}</div>`; }
  return `<div class="card${mine ? '' : ' unread'}"><div class="row"><b class="grow">${esc(n.naslov)}</b>${can(5) ? `<button class="x" data-nedit="${esc(n.id)}" aria-label="${esc(t.edit)}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg></button>` : ''}${delBtn('obavijesti:' + n.id, 5)}</div><div class="mute">${fmt(n.datum)}${n.uredeno ? ' · ' + esc(t.edited) + ' ' + fmt(n.uredeno) : ''}</div><p style="margin:6px 0 0;white-space:pre-line">${esc(n.tekst)}</p>${foot}</div>`;
};
const wsCard = r => {
  const p = r.p || {}, sk = Array.isArray(r.sk) && r.sk.length ? r.sk : null;
  const exp = S.clanovi.filter(c => (c.role >= 1 && c.role <= 6 || c.role === 8) && (!sk || memberSks(c).some(x => sk.includes(x)))).length, came = Object.values(p).filter(Boolean).length;
  return `<div class="card row" style="align-items:flex-start">${dateBox(r.datum)}<div class="grow"><b>${esc(r.naziv)}</b><div class="mute">${esc(r.od || '')}${r.do ? '–' + esc(r.do) : ''}${r.mjesto ? ' · ' + esc(r.mjesto) : ''}</div>${r.voditelj ? `<div class="mute">${esc(t.f.voditelj)}: ${esc(r.voditelj)}</div>` : ''}${r.opis ? `<div style="font-size:15px;margin-top:4px;white-space:pre-line">${esc(r.opis)}</div>` : ''}<div>${chips(r.sk)}</div>${can(5) ? `<button class="btn sm ghost" style="margin-top:8px" data-wsatt="${esc(r.id)}">${esc(t.attShort)}${Object.keys(p).length ? ` · ${came}/${exp}` : ''}</button>` : ''}</div>${delBtn('radionice:' + r.id, 5)}</div>`;
};
const active = c => (c.role >= 1 && c.role <= 6 || c.role === 8);
/* ---------- Probe: sljedeći datum, potvrde dolaska, kašnjenje ---------- */
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const dayIdx = ds => (parse(ds).getDay() + 6) % 7;
function nextDate(dan) { const d = new Date(); for (let i = 0; i < 7; i++) { if ((d.getDay() + 6) % 7 === +dan) return ymd(d); d.setDate(d.getDate() + 1); } return ymd(d); }
const shortDay = ds => { const d = parse(ds), w = t.days[dayIdx(ds)].slice(0, 3); return L === 'en' ? `${w} ${t.mj[d.getMonth()]} ${d.getDate()}` : `${w} ${d.getDate()}. ${d.getMonth() + 1}.`; };
const skMembers = sk => S.clanovi.filter(c => hasSk(c, sk) && (c.role >= 1 && c.role <= 6 || c.role === 8));
const odg = (pid, ds) => (S.potvrde[pid + '_' + ds] || {}).odgovori || {};
// tko se broji za probu: članovi te sekcije + svi ostali koji su se javili
const canAnswer = c => c.racun !== false || (Array.isArray(c.roditelji) && c.roditelji.length);
const potPeople = (x, o) => S.clanovi.filter(c => canAnswer(c) && (c.role >= 1 && c.role <= 6 || c.role === 8) && (hasSk(c, x.sk) || o[c.id]));
// moja djeca (članovi bez računa povezani s mojim računom)
const myKids = () => S.djeca.filter(k => (k.role >= 1 && k.role <= 6 || k.role === 8));
function potRows(x, nd, o, me) {
  const btns = (who, v) => `<div class="potbtns"><button class="${v === 'da' ? 'on yes' : ''}" data-pot="${esc(x.id)}|${nd}|da|${esc(who)}">✓ ${esc(t.coming)}</button><button class="${v === 'ne' ? 'on no' : ''}" data-pot="${esc(x.id)}|${nd}|ne|${esc(who)}">✗ ${esc(t.notComing)}</button></div>`;
  const kids = myKids().filter(k => hasSk(k, x.sk));
  if (!kids.length) return me ? btns(S.uid, o[S.uid]) : '';
  return (me ? `<div class="potname">${esc(t.me)}</div>` + btns(S.uid, o[S.uid]) : '') + kids.map(k => `<div class="potname">${esc(k.ime)}</div>` + btns(k.id, o[k.id])).join('');
}
function probeCard(x) {
  const nd = nextDate(x.dan), o = odg(x.id, nd), ms = potPeople(x, o);
  const da = ms.filter(c => o[c.id] === 'da').length, ne = ms.filter(c => o[c.id] === 'ne').length, mine = o[S.uid];
  const inSk = can(6);
  const edit = can(5);
  return `<div class="card${edit ? ' clickable' : ''}"${edit ? ` data-pedit="${esc(x.id)}"` : ''}><div class="row"><div class="grow"><b>${esc(x.od)}–${esc(x.do)}</b> · ${esc(skN(x.sk))}<div class="mute">${esc(x.mj)}</div></div>${delBtn('probe:' + x.id, 5)}</div>`
    + (x.kor ? `<div class="kor"><span class="mute">${esc(t.f.kor)}:</span> ${esc(x.kor)}</div>` : '')
    + `<div class="potbox"><div class="mute">${esc(t.nextReh)}: <b style="color:var(--ink)">${esc(shortDay(nd))}</b></div>`
    + potRows(x, nd, o, inSk)
    + `<div class="row" style="margin-top:6px"><span class="mute grow">${esc(t.potCount(da, ne, ms.length - da - ne))}</span>${can(5) ? `<button class="link" data-potlist="${esc(x.id)}|${nd}">${esc(t.list)}</button>` : ''}</div></div></div>`;
}
/* ---------- Statistika proba i radionica ---------- */
const tile = (n, l) => `<div class="stat"><b>${n}</b><span>${esc(l)}</span></div>`;
function renderStats(td) {
  if (!can(6)) return;
  const y = String(new Date().getFullYear());
  const recs = Object.values(S.dolasci), ry = recs.filter(r => String(r.datum).startsWith(y));
  let tot = 0, yes = 0; ry.forEach(r => { const v = Object.values(r.p || {}); tot += v.length; yes += v.filter(Boolean).length; });
  const per = t.sk.map((n, i) => [n, ry.filter(r => +r.sk === i).length]).filter(x => x[1]);
  $('probeStats').innerHTML = `<div class="sec"><h2>${esc(t.statReh)}</h2></div><div class="card stbox"><div class="hero">${tile(ry.length, t.inYear(y))}${tile(recs.length, t.total)}${tile(tot ? Math.round(yes / tot * 100) + ' %' : '–', t.avgAtt)}</div>`
    + (per.length ? `<div class="stsk">${per.map(([n, c]) => `<span class="chip">${esc(n)}: ${c}</span>`).join('')}</div>` : '')
    + `<p class="stnote">${esc(t.statNote)}</p></div>`;
  const held = S.radionice.filter(r => r.datum < td || (r.datum === td && Object.keys(r.p || {}).length)), hy = held.filter(r => String(r.datum).startsWith(y));
  const upc = S.radionice.filter(r => r.datum >= td && !held.includes(r)).length;
  let wt = 0, wy = 0; hy.forEach(r => { const v = Object.values(r.p || {}); wt += v.length; wy += v.filter(Boolean).length; });
  $('radStats').innerHTML = `<div class="sec"><h2>${esc(t.statWs)}</h2></div><div class="card stbox"><div class="hero">${tile(hy.length, t.inYear(y))}${tile(held.length, t.total)}${tile(upc, t.upcomingN)}</div>`
    + (wt ? `<p class="stnote">${esc(t.avgAtt)}: ${Math.round(wy / wt * 100)} %</p>` : '') + `</div>`;
}
/* Razdoblje evidencije: postotak dolazaka i kašnjenja broje se od datuma evOd (stari upisi ostaju spremljeni) */
const evOd = () => S.info.evOd || '';
const inPer = r => !evOd() || String(r.datum) >= evOd();
function lateCount(id) { let n = 0; for (const k in S.dolasci) { if (!inPer(S.dolasci[k])) continue; const l = S.dolasci[k].kasni || {}; if (+l[id] > 0) n++; } return n; }
function attPct(id) { let tot = 0, yes = 0; for (const k in S.dolasci) { if (!inPer(S.dolasci[k])) continue; const p = S.dolasci[k].p || {}; if (id in p) { tot++; if (p[id]) yes++; } } return tot ? Math.round(yes / tot * 100) : null; }

/* ---------- Ikonice sekcija (crtež linijom, kao logo) ---------- */
const SVG = b => `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${b}</svg>`;
const SKI = [
  // Folklor (odrasli): par u plesu, drže se za ruke
  SVG('<circle cx="14" cy="8.5" r="4"/><path d="M14 12.5V27M14 27l-4 13M14 27l7 9M14 17l-6-7M14 18l10 3"/><circle cx="34" cy="8.5" r="4"/><path d="M34 12.5V22M34 22l-8 14h16zM31 36l-1 6M37 36l1 6M34 17l-10 4M34 17l6-6"/>'),
  // Dječji folklor: dječak i djevojčica
  SVG('<circle cx="14" cy="15" r="4.5"/><path d="M14 19.5V30M14 30l-3 12M14 30l3 12M14 23l-5 6M14 23l10 3"/><circle cx="34" cy="15" r="4.5"/><circle cx="28.6" cy="12.5" r="1.8"/><circle cx="39.4" cy="12.5" r="1.8"/><path d="M34 19.5V25M34 25l-6 10h12zM32 35l-1 7M36 35l1 7M34 23l-10 3M34 23l5 6"/>'),
  // Tamburaši: tambura
  SVG('<g transform="rotate(-28 24 24)"><path d="M24 45c-9 0-11.5-9-7.5-15 2.5-3.8 5.2-5 7.5-5s5 1.2 7.5 5c4 6 1.5 15-7.5 15z"/><circle cx="24" cy="34" r="3"/><path d="M22 25V8h4v17M21 8l1-5h4l1 5M19.5 5h2M26.5 5h2M20.5 41h7"/><path d="M23.3 9v32M24.7 9v32" stroke-width="0.8"/></g>'),
  // Član KUD-a: osoba sa srcem
  SVG('<circle cx="20" cy="11" r="5"/><path d="M20 16v14M20 30l-5 12M20 30l5 12M20 21l-8 6M20 21l8 6"/><path d="M36 22c-2.2-3.2-7-1.6-6 2.2.6 2.3 3.6 4.5 6 6.3 2.4-1.8 5.4-4 6-6.3 1-3.8-3.8-5.4-6-2.2z"/>')
];
/* ---------- GALERIJA ----------
   Slike se smanjuju na mobitelu i spremaju u Firestore (besplatni tarif, bez Storagea):
   albumi/{id}: naslov, datum, opis, slike:[{id, t (mala slika), w, h}]  ·  slike/{id}: data (velika slika) */
let galSub = false;
const MAXPH = 30;
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
function startGallery() {
  if (galSub || !can(7)) return; galSub = true;
  sub(collection(db, 'albumi'), s => { S.albumi = listOf(s); renderAlbumOv(); });
}
function renderGallery() {
  if (S.albumi === null) return;
  const l = [...S.albumi].sort((a, b) => String(b.datum).localeCompare(String(a.datum)) || (b.created || 0) - (a.created || 0));
  $('albums').innerHTML = l.length ? `<div class="albums">${l.map(a => { const th = (a.slike || []).slice(0, 4); return `<button class="alb" data-album="${esc(a.id)}"><div class="cov${th.length < 4 ? ' one' : ''}">${(th.length < 4 ? th.slice(0, 1) : th).map(x => `<img src="${esc(x.t)}" alt="" loading="lazy">`).join('')}</div><div class="meta"><b>${esc(a.naziv)}</b><span class="mute">${esc(fmt(a.datum))} · ${esc(t.photos((a.slike || []).length))}</span></div></button>`; }).join('')}</div>` : empty(t.noAlbums);
}
const imgCache = new Map();
async function loadImg(file) { const url = URL.createObjectURL(file); try { const img = new Image(); img.src = url; await img.decode(); return img; } finally { setTimeout(() => URL.revokeObjectURL(url), 2000); } }
function shrink(img, max, q) { const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)); const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height); return { url: c.toDataURL('image/jpeg', q), w: c.width, h: c.height }; }
async function prep(file) {
  const img = await loadImg(file);
  let full = shrink(img, 1600, 0.8);
  for (const [m, q] of [[1600, 0.68], [1280, 0.68], [1024, 0.62], [800, 0.6]]) { if (full.url.length <= 720000) break; full = shrink(img, m, q); }
  return { full, th: shrink(img, 300, 0.6) };
}
function prog(a, b) { const p = $('prog'); if (a == null) { p.classList.remove('on'); return; } p.classList.add('on'); $('progTxt').textContent = t.uploading(a, b); $('progBar').style.width = Math.round(a / b * 100) + '%'; }
async function uploadPhotos(albumId, files) {
  const a = (S.albumi || []).find(x => x.id === albumId), room = MAXPH - ((a && a.slike) || []).length;
  if (files.length > room) toast(t.tooMany(Math.max(room, 0)));
  files = files.slice(0, Math.max(room, 0)); if (!files.length) return;
  let i = 0, bad = 0;
  for (const f of files) {
    prog(++i, files.length);
    try {
      const { full, th } = await prep(f), id = rid();
      await setDoc(doc(db, 'slike', id), { album: albumId, data: full.url, w: full.w, h: full.h, autor: S.uid, created: Date.now() });
      await updateDoc(doc(db, 'albumi', albumId), { slike: arrayUnion({ id, t: th.url, w: full.w, h: full.h }) });
    } catch (err) { bad++; console.error(err); if (/permission|quota|exhausted/.test(err?.code || '')) { fail(err); break; } }
  }
  prog(null); toast(bad ? t.photosBad(bad) : t.photosDone);
}
let ovAlbum = null;
function openAlbum(id) { ovAlbum = id; $('albumOv').hidden = false; document.body.style.overflow = 'hidden'; renderAlbumOv(); $('albumOv').scrollTop = 0; }
function closeAlbum() { ovAlbum = null; $('albumOv').hidden = true; $('albumOv').innerHTML = ''; document.body.style.overflow = ''; }
function renderAlbumOv() {
  renderGallery();
  if (!ovAlbum) return;
  const a = (S.albumi || []).find(x => x.id === ovAlbum); if (!a) return closeAlbum();
  const ph = a.slike || [];
  $('albumOv').innerHTML = `<div class="bar"><button class="x" data-closealbum aria-label="${esc(t.close)}" style="font-size:26px">‹</button><div class="grow"><h2 style="font-size:20px">${esc(a.naziv)}</h2><div class="mute">${esc(fmt(a.datum))} · ${esc(t.photos(ph.length))}</div></div>${can(5) ? `<label class="btn sm filebtn">${esc(t.addPhotos)}<input type="file" accept="image/*" multiple data-addphotos="${esc(a.id)}"></label>` : ''}</div>`
    + (a.opis ? `<p style="max-width:900px;margin:0 auto 10px;white-space:pre-line">${esc(a.opis)}</p>` : '')
    + (ph.length ? `<div class="grid">${ph.map((p, i) => `<button data-ph="${i}" aria-label="${i + 1}"><img src="${esc(p.t)}" alt="" loading="lazy"></button>`).join('')}</div>` : empty(t.noPhotos))
    + (can(5) ? `<div style="max-width:900px;margin:18px auto 0"><button class="btn ghost" data-delalbum="${esc(a.id)}">${esc(t.delAlbum)}</button></div>` : '');
}
let vIdx = 0, vArmed = false;
async function showPhoto(i) {
  const a = (S.albumi || []).find(x => x.id === ovAlbum); if (!a) return; const ph = a.slike || []; if (!ph.length) { closeViewer(); return; }
  vIdx = (i + ph.length) % ph.length; const p = ph[vIdx];
  $('viewer').classList.add('on'); $('vCount').textContent = `${vIdx + 1} / ${ph.length}`; $('vCap').textContent = a.naziv;
  $('vDel').hidden = !can(5); vArmed = false; $('vDel').textContent = '🗑';
  $('vImg').src = p.t; $('vDown').href = p.t; $('vDown').setAttribute('download', `DIKA-${vIdx + 1}.jpg`);
  let full = imgCache.get(p.id);
  if (!full) { try { const s = await getDoc(doc(db, 'slike', p.id)); full = s.exists() ? s.data().data : null; if (full) imgCache.set(p.id, full); } catch (err) { fail(err); } }
  if (full && ph[vIdx] && ph[vIdx].id === p.id) { $('vImg').src = full; $('vDown').href = full; }
}
function closeViewer() { $('viewer').classList.remove('on'); $('vImg').removeAttribute('src'); }
$('vClose').onclick = closeViewer;
$('vPrev').onclick = () => showPhoto(vIdx - 1);
$('vNext').onclick = () => showPhoto(vIdx + 1);
$('vDel').onclick = async () => {
  if (!vArmed) { vArmed = true; $('vDel').textContent = t.sureDel; return; }
  const a = (S.albumi || []).find(x => x.id === ovAlbum); if (!a) return; const p = (a.slike || [])[vIdx]; if (!p) return;
  try { await updateDoc(doc(db, 'albumi', a.id), { slike: (a.slike || []).filter(x => x.id !== p.id) }); await deleteDoc(doc(db, 'slike', p.id)); imgCache.delete(p.id); }
  catch (err) { return fail(err); }
  const n = (a.slike || []).length - 1; if (n <= 0) closeViewer(); else showPhoto(Math.min(vIdx, n - 1));
};
{ let x0 = null; const v = $('viewer');
  v.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
  v.addEventListener('touchend', e => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 50) showPhoto(vIdx + (dx < 0 ? 1 : -1)); });
  document.addEventListener('keydown', e => { if (!v.classList.contains('on')) return; if (e.key === 'ArrowRight') showPhoto(vIdx + 1); else if (e.key === 'ArrowLeft') showPhoto(vIdx - 1); else if (e.key === 'Escape') closeViewer(); });
}
document.addEventListener('change', async e => {
  const inp = e.target.closest('[data-addphotos]'); if (!inp) return;
  const files = [...inp.files]; inp.value = ''; if (files.length) await uploadPhotos(inp.dataset.addphotos, files);
});
let memTab = -1;
function render() {
  if (!S.me) return;
  renderMe();
  const I = S.info;
  $('kudName').textContent = I.naziv || 'DIKA';
  const td = today();
  const up = S.nastupi.filter(g => g.datum >= td).sort((a, b) => a.datum.localeCompare(b.datum));
  const past = S.nastupi.filter(g => g.datum < td).sort((a, b) => b.datum.localeCompare(a.datum));
  const news = [...S.obavijesti].sort((a, b) => String(b.datum).localeCompare(String(a.datum)));
  const st = [[t.sk.length, t.stS], [up.length, t.stG]];
  if (can(6)) st.unshift([S.clanovi.filter(active).length, t.stM]);
  $('stats').innerHTML = st.map(([n, l]) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`).join('');
  $('nextGig').innerHTML = up[0] ? gigCard(up[0]) : empty(t.noGig);
  $('homeNews').innerHTML = news.slice(0, 2).map(newsCard).join('') || empty(t.noNews);
  const mySlots = S.me ? S.probe.filter(x => hasSk(S.me, x.sk) || myKids().some(k => hasSk(k, x.sk))).sort((a, b) => (nextDate(a.dan) + a.od).localeCompare(nextDate(b.dan) + b.od)) : [];
  $('myProbeBox').hidden = !(can(6) && mySlots.length);
  $('myProbe').innerHTML = mySlots.slice(0, 3).map(probeCard).join('');
  $('homeSk').innerHTML = t.sk.map((s, i) => {
    const n = S.clanovi.filter(c => hasSk(c, i) && active(c)).length;
    const p = S.probe.filter(x => x.sk === i).sort((a, b) => a.dan - b.dan).map(x => t.days[x.dan].slice(0, 3) + ' ' + x.od).join(', ');
    return `<div class="card"><div class="skhead"><span class="skico" aria-hidden="true">${SKI[i] || ''}</span><h3>${esc(s)}</h3></div>${can(6) ? `<div class="mute">${n} ${t.nMem}</div><div style="font-size:14px;margin-top:4px">${p ? t.rehe + esc(p) : t.noRehe}</div>` : ''}</div>`;
  }).join('');
  $('gigs').innerHTML = (up.length ? `<div class="day">${t.upc}</div>` + up.map(gigCard).join('') : empty(t.noUpc)) + (past.length ? `<div class="day">${t.past}</div>` + past.map(gigCard).join('') : '');
  const bd = [...S.probe].sort((a, b) => a.dan - b.dan || String(a.od).localeCompare(String(b.od)));
  $('sched').innerHTML = bd.length ? t.days.map((d, i) => { const l = bd.filter(x => x.dan === i); return l.length ? `<div class="day">${d}</div>` + l.map(probeCard).join('') : ''; }).join('') : empty(t.noSlot);
  $('news').innerHTML = news.map(newsCard).join('') || empty(t.noNews);
  const unread = news.filter(n => !isRead(n)).length, nb = document.querySelector('nav button[data-v=vise]');
  nb.querySelector('.badge')?.remove(); if (unread) nb.insertAdjacentHTML('beforeend', `<span class="badge">${unread}</span>`);
  const wsU = S.radionice.filter(r => r.datum >= td).sort((a, b) => (a.datum + (a.od || '')).localeCompare(b.datum + (b.od || ''))), wsP = S.radionice.filter(r => r.datum < td).sort((a, b) => b.datum.localeCompare(a.datum));
  renderStats(td); renderGallery();
  $('rad').innerHTML = (wsU.length ? `<div class="day">${t.upc}</div>` + wsU.map(wsCard).join('') : empty(t.noWorkshop)) + (wsP.length ? `<div class="day">${t.past}</div>` + wsP.map(wsCard).join('') : '');
  const F = t.f, web = I.web ? (/^https:\/\//.test(I.web) ? I.web : 'https://' + String(I.web).replace(/^http:\/\//, '')) : '';
  $('info').innerHTML = `<dl class="kv"><dt>${F.naziv}</dt><dd>${esc(I.naziv || 'DIKA')}</dd><dt>${F.about}</dt><dd>${esc(I.opis)}</dd><dt>${F.adresa}</dt><dd>${esc(I.adresa)}</dd><dt>${F.telefon}</dt><dd>${esc(I.telefon)}</dd><dt>${F.email}</dt><dd>${esc(I.email)}</dd><dt>${F.web}</dt><dd>${web ? `<a href="${esc(web)}" target="_blank" rel="noopener">${esc(I.web)}</a>` : ''}</dd>${can(3) ? `<dt>${F.clanarina}</dt><dd>${esc(I.clanarina)}</dd>` : ''}</dl>`;
  renderMembers(); renderAtt(); renderFees();
}
function renderMembers() {
  if (!can(6)) return;
  const inv = [...S.pozivnice].sort((a, b) => String(a.ime).localeCompare(String(b.ime), 'hr'));
  $('invBox').innerHTML = can(4) && inv.length ? `<div class="sec"><h2>${t.invites}</h2></div>` + inv.map(p => `<div class="card row"><div class="grow"><b>${esc(p.ime)}</b><span class="role">${esc(t.roles[p.role] || '')}</span><div class="mute">${esc(skNames(p))} · ${t.code}: <b style="letter-spacing:.08em">${esc(p.id)}</b></div></div><button class="btn sm ghost" data-invmsg="${esc(p.id)}">${t.message}</button>${delBtn('pozivnice:' + p.id, 4)}</div>`).join('') : '';
  const pend = S.clanovi.filter(c => c.role === 0);
  $('pendBox').innerHTML = can(4) && pend.length ? `<div class="sec"><h2>${t.pending}</h2></div>` + pend.map(c => `<div class="card row"><div class="av">${esc(initials(c.ime))}</div><div class="grow"><b>${esc(c.ime)}</b><div class="mute">${esc(c.email)} · ${esc(skNames(c))}</div></div><button class="btn sm" data-approve="${esc(c.id)}">${t.approve}</button>${delBtn('clanovi:' + c.id, 2)}</div>`).join('') : '';
  $('memTabs').innerHTML = [t.all, ...t.sk].map((n, i) => `<button class="${i - 1 === memTab ? 'on' : ''}" data-tab="${i - 1}">${esc(n)}</button>`).join('');
  const q = $('q').value.trim().toLowerCase();
  const l = S.clanovi.filter(c => c.role >= 1 && (memTab < 0 || hasSk(c, memTab)) && String(c.ime).toLowerCase().includes(q))
    .sort((a, b) => (a.role === 7) - (b.role === 7) || String(a.ime).localeCompare(String(b.ime), 'hr'));
  $('members').innerHTML = l.map(c => {
    const p = c.role !== 7 ? attPct(c.id) : null, edit = can(4) && (!isAdm(c) || owner);
    const lc = can(5) ? lateCount(c.id) : 0, contact = can(5) ? [c.tel, c.email, lc ? t.lateCount(lc) : ''].filter(Boolean).map(esc).join(' · ') : '';
    const par = (c.roditelji || []).map(id => S.clanovi.find(x => x.id === id)?.ime).filter(Boolean), kids = S.clanovi.filter(k => (k.roditelji || []).includes(c.id)).map(k => k.ime);
    const famLine = par.length ? `${t.parent}: ${par.join(', ')}` : kids.length ? `${t.family}: ${kids.join(', ')}` : '';
    return `<div class="card row${edit ? ' clickable' : ''}"${edit ? ` data-edit="${esc(c.id)}"` : ''} style="${c.role === 7 ? 'opacity:.6' : ''}"><div class="av">${esc(initials(c.ime))}</div><div class="grow"><b>${esc(c.ime)}</b>${isAdm(c) ? `<span class="role" style="background:var(--ink);color:var(--on)">${esc(t.roleAdmin)}</span>` : ''}${c.role <= 5 || c.role >= 7 ? `<span class="role">${esc(t.roles[c.role])}</span>` : ''}<div class="mute">${esc(skNames(c))}${c.uloga ? ' · ' + esc(c.uloga) : ''}${c.racun === false ? ' · ' + t.noAccount : ''}</div>${contact ? `<div class="mute">${contact}</div>` : ''}${famLine ? `<div class="mute">${esc(famLine)}</div>` : ''}${p !== null ? `<div class="bar"><i style="width:${p}%"></i></div>` : ''}</div>${p !== null ? `<span class="pct">${p} %</span>` : ''}</div>`;
  }).join('') || empty(t.noMem);
}
function renderAtt() {
  if (!can(5)) return;
  $('evBox').innerHTML = `<span class="grow">${esc(evOd() ? t.evFrom(fmt(evOd())) : t.evAll)}</span>`
    + (can(4) ? `<button class="btn sm ghost" data-evreset>${esc(t.evReset)}</button>${evOd() ? `<button class="link" data-evundo>${esc(t.evUndo)}</button>` : ''}` : '');
  const s = +($('attSk').value || 0), d = $('attDate').value || today(), rec = S.dolasci[s + '_' + d];
  const l = S.clanovi.filter(c => hasSk(c, s) && active(c)).sort((a, b) => String(a.ime).localeCompare(String(b.ime), 'hr'));
  const keep = {}; $('attList').querySelectorAll('input').forEach(i => keep[i.value] = i.checked);
  const dirty = $('attList').dataset.key === s + '_' + d && $('attList').dataset.dirty === '1';
  $('attList').dataset.key = s + '_' + d;
  const keepL = {}; $('attList').querySelectorAll('.late').forEach(i => keepL[i.dataset.id] = i.value);
  const conf = {}; S.probe.filter(x => x.sk === s && x.dan === dayIdx(d)).forEach(x => Object.assign(conf, odg(x.id, d)));
  $('attList').innerHTML = (l.length ? `<div class="atthead"><span class="grow"></span><span>${esc(t.lateHead)}</span></div>` : '') + l.map(c => {
    const on = dirty ? keep[c.id] : rec ? rec.p?.[c.id] : conf[c.id] === 'da';
    const late = dirty ? keepL[c.id] : (rec?.kasni?.[c.id] || '');
    const tag = conf[c.id] === 'da' ? `<span class="ptag yes">✓</span>` : conf[c.id] === 'ne' ? `<span class="ptag no">✗</span>` : '';
    return `<div class="attrow"><label class="grow"><input type="checkbox" value="${esc(c.id)}" ${on ? 'checked' : ''}><span>${esc(c.ime)}</span>${tag}</label><input class="late" type="number" min="0" step="1" inputmode="numeric" data-id="${esc(c.id)}" value="${esc(late)}" placeholder="${esc(t.lateMin)}" aria-label="${esc(t.lateMin)}"></div>`;
  }).join('') || empty(t.noSkMem);
  const lateN = rec ? Object.values(rec.kasni || {}).filter(v => +v > 0).length : 0;
  $('attInfo').textContent = rec ? t.saved(Object.values(rec.p || {}).filter(Boolean).length, Object.keys(rec.p || {}).length) + (lateN ? ' · ' + t.lateN(lateN) : '') : (Object.keys(conf).length ? t.prefilled : t.mark);
}
function renderFees() {
  if (!can(3)) return;
  const sel = $('feeYear'), y0 = new Date().getFullYear();
  if (!sel.options.length) { sel.innerHTML = [y0 + 1, y0, y0 - 1, y0 - 2].map(y => `<option>${y}</option>`).join(''); sel.value = y0; }
  const y = +sel.value, ms = S.clanovi.filter(c => c.role >= 1).sort((a, b) => String(a.ime).localeCompare(String(b.ime), 'hr'));
  const by = {}; S.clanarine.filter(f => f.god === y).forEach(f => by[f.clan] = f);
  const paid = ms.filter(c => by[c.id]?.placeno), sum = paid.reduce((a, c) => a + (+by[c.id].iznos || 0), 0);
  $('feeSum').textContent = t.feesSum(paid.length, ms.length, sum.toLocaleString(L));
  $('feeList').innerHTML = ms.map(c => { const f = by[c.id]; return `<label><input type="checkbox" data-fee="${esc(c.id)}" ${f?.placeno ? 'checked' : ''}><span class="grow">${esc(c.ime)}</span>${f?.placeno ? `<span class="mute">${esc(f.iznos)} € · ${esc(fmt(f.datum))}</span>` : ''}</label>`; }).join('') || empty(t.noMem);
}

/* ---------- Obrasci ---------- */
const sel = (arr) => arr.map(([v, l]) => [String(v), l]);
function roleOptions(target) {
  const tr = target.role, me = lvl();
  if (isAdm(target) && !owner) return [];
  if (target.id === S.uid && me !== 1) return [];
  if (me === 1) return sel([1, 2, 3, 4, 8, 5, 6, 7].map(r => [r, t.roles[r]]));
  if (me === 2 && tr !== 1) return sel([2, 3, 4, 8, 5, 6, 7].map(r => [r, t.roles[r]]));
  if ((me === 3 || me === 4) && [0, 6, 7].includes(tr)) return sel([6, 7].map(r => [r, t.roles[r]]));
  return [];
}
let cur = null;
function openForm(title, fields, values, onSave, extra = '') {
  cur = { fields, onSave };
  $('fTitle').textContent = title;
  $('fBody').innerHTML = fields.map(([n, ty, r, opts, label]) => {
    const lab = label || t.f[n], req = r ? 'required' : '', v = values[n] ?? (ty === 'date' ? today() : '');
    let el;
    if (ty === 'area') el = `<textarea name="${n}" ${req}>${esc(v)}</textarea>`;
    else if (ty === 'select' || ty === 'ssel') el = `<select name="${n}">${opts.map(([ov, ol]) => `<option value="${esc(ov)}" ${String(v) === ov ? 'selected' : ''}>${esc(ol)}</option>`).join('')}</select>`;
    else if (ty === 'multi' || ty === 'smulti') return `<label>${lab}</label>` + opts.map(([ov, ol]) => `<label style="display:flex;gap:10px;align-items:center;font-weight:400"><input type="checkbox" name="${n}" value="${esc(ov)}" ${!Array.isArray(values[n]) || values[n].map(String).includes(ov) ? 'checked' : ''} style="width:22px;min-height:22px">${esc(ol)}</label>`).join('');
    else if (ty === 'files') el = `<input name="${n}" type="file" accept="image/*" multiple>`;
    else if (ty === 'check') return `<label style="display:flex;gap:10px;align-items:center;font-weight:400;margin-top:14px"><input type="checkbox" name="${n}" style="width:22px;min-height:22px">${esc(lab)}</label>`;
    else el = `<input name="${n}" type="${ty}" value="${esc(v)}" ${req}${ty === 'number' ? ' min="0" step="0.01" inputmode="decimal"' : ''}>`;
    return `<label>${lab}${r ? ' *' : ''}</label>${el}`;
  }).join('');
  $('fExtra').innerHTML = extra; $('fSave').hidden = false;
  $('sheet').classList.add('on');
  setTimeout(() => $('fBody').querySelector('input,textarea')?.focus(), 50);
}
const close = () => { $('sheet').classList.remove('on'); cur = null; };
$('fClose').onclick = close;
$('sheet').onclick = e => { if (e.target.id === 'sheet') close(); };
$('frm').onsubmit = async e => {
  e.preventDefault(); if (!cur) return;
  const fd = new FormData(e.target), o = {};
  for (const [n, ty] of cur.fields) o[n] = ty === 'files' ? fd.getAll(n).filter(f => f && f.size) : ty === 'check' ? fd.get(n) === 'on' : ty === 'smulti' ? fd.getAll(n).map(String) : ty === 'multi' ? fd.getAll(n).map(Number) : ty === 'select' || ty === 'number' ? Number(fd.get(n)) : String(fd.get(n) || '').trim();
  const fn = cur.onSave; close();
  try { await fn(o); toast(t.savedOk); } catch (err) { fail(err); }
};
const skOpts = () => sel(t.sk.map((s, i) => [i, s]));
const APP_URL = location.origin + location.pathname.replace(/index\.html$/, '');
function newCode() { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', r = crypto.getRandomValues(new Uint8Array(8)); return [...r].map(x => A[x % A.length]).join(''); }
function showInvite(p) {
  cur = null;
  $('fTitle').textContent = t.inviteTitle;
  $('fBody').innerHTML = `<p class="mute" style="margin-top:4px">${esc(t.inviteHint)}</p><textarea id="invTxt" readonly style="min-height:190px">${esc(t.msgTpl(p.ime, APP_URL, p.id))}</textarea><button type="button" class="btn" id="invCopy" style="width:100%;margin-top:10px">${esc(t.copyMsg)}</button>`;
  $('fExtra').innerHTML = ''; $('fSave').hidden = true;
  $('sheet').classList.add('on');
}
function editProbe(id) {
  const x = S.probe.find(p => p.id === id); if (!x) return;
  openForm(t.ft.probaEdit, [['sk', 'select', 1, skOpts()], ['dan', 'select', 1, sel(t.days.map((d, i) => [i, d]))], ['od', 'time', 1], ['do', 'time', 1], ['mj', 'text'], ['kor', 'area']], x, o => updateDoc(doc(db, 'probe', id), o));
}
function showPot(pid, ds) {
  const x = S.probe.find(p => p.id === pid); if (!x) return;
  const o = odg(pid, ds), ms = potPeople(x, o).sort((a, b) => String(a.ime).localeCompare(String(b.ime), 'hr'));
  const grp = (title, l) => `<div class="day">${esc(title)} (${l.length})</div>` + (l.map(c => `<div style="min-height:36px;border-bottom:1px solid var(--line);padding:6px 0">${esc(c.ime)}</div>`).join('') || '<div class="mute">–</div>');
  sheet(t.potTitle, `<p class="mute" style="margin-top:4px">${esc(skN(x.sk))} · ${esc(shortDay(ds))} · ${esc(x.od)}</p>` + grp(t.gYes, ms.filter(c => o[c.id] === 'da')) + grp(t.gNo, ms.filter(c => o[c.id] === 'ne')) + grp(t.gNone, ms.filter(c => !o[c.id])));
}
function editNews(id) {
  const n = S.obavijesti.find(x => x.id === id); if (!n) return;
  openForm(t.ft.obavijestEdit, [['naslov', 'text', 1], ['tekst', 'area', 1], ['reset', 'check', 0, null, t.resetRead]], n, o => {
    const data = { naslov: o.naslov, tekst: o.tekst, uredeno: today() };
    if (o.reset) data.procitali = { [S.uid]: Date.now() };
    return updateDoc(doc(db, 'obavijesti', id), data);
  });
}
function sheet(title, body) {
  cur = null; $('fTitle').textContent = title; $('fBody').innerHTML = body; $('fExtra').innerHTML = ''; $('fSave').hidden = true; $('sheet').classList.add('on');
}
function showUnread(id) {
  const n = S.obavijesti.find(x => x.id === id); if (!n) return;
  const l = readers().filter(c => !(n.procitali && n.procitali[c.id])).sort((a, b) => String(a.ime).localeCompare(String(b.ime), 'hr'));
  sheet(t.notReadTitle, `<p class="mute" style="margin-top:4px">${esc(n.naslov)}</p>` + (l.map(c => `<div class="row" style="min-height:44px;border-bottom:1px solid var(--line)"><div class="av" style="width:32px;height:32px;font-size:13px">${esc(initials(c.ime))}</div><span class="grow">${esc(c.ime)}</span><span class="mute">${esc(skNames(c))}</span></div>`).join('') || `<p>${esc(t.allRead)}</p>`));
}
let wsCur = null;
function showWsAtt(id) {
  const r = S.radionice.find(x => x.id === id); if (!r) return; wsCur = id;
  const sk = Array.isArray(r.sk) && r.sk.length ? r.sk : null, p = r.p || {};
  const l = S.clanovi.filter(c => (c.role >= 1 && c.role <= 6 || c.role === 8) && (!sk || memberSks(c).some(x => sk.includes(x)))).sort((a, b) => String(a.ime).localeCompare(String(b.ime), 'hr'));
  sheet(t.attWs, `<p class="mute" style="margin-top:4px">${esc(r.naziv)} · ${esc(fmt(r.datum))}</p><div class="att" id="wsList">` + (l.map(c => `<label><input type="checkbox" value="${esc(c.id)}" ${p[c.id] ? 'checked' : ''}><span class="grow">${esc(c.ime)}</span><span class="mute">${esc(skNames(c))}</span></label>`).join('') || empty(t.noMem)) + `</div><button type="button" class="btn" id="wsSave" style="width:100%;margin-top:12px">${esc(t.attSave)}</button>`);
}
const accHolders = () => S.clanovi.filter(c => c.racun !== false && (c.role >= 1 && c.role <= 8)).sort((a, b) => String(a.ime).localeCompare(String(b.ime), 'hr'));
const parentOpts = () => [['', '—'], ...accHolders().map(c => [c.id, c.ime])];
const ADD = {
  album: () => openForm(t.ft.album, [['naziv', 'text', 1], ['datum', 'date', 1], ['opis', 'area'], ['slike', 'files', 0, null, t.f.slike]], {}, async o => {
    const id = rid(), files = o.slike || [];
    await setDoc(doc(db, 'albumi', id), { naziv: o.naziv, datum: o.datum, opis: o.opis, slike: [], autor: S.uid, created: Date.now() });
    if (!S.albumi) S.albumi = [];
    if (!S.albumi.find(x => x.id === id)) S.albumi.push({ id, naziv: o.naziv, datum: o.datum, opis: o.opis, slike: [] });
    openAlbum(id);
    if (files.length) await uploadPhotos(id, files);
  }),
  poziv: () => openForm(t.inviteTitle, [['ime', 'text', 1], ['sks', 'multi', 1, skOpts(), t.f.sks], ['uloga', 'text'], ['tel', 'tel'], ['role', 'select', 1, roleOptions({ role: 0, id: '' })]], { role: 6, sks: [] }, async o => {
    if (!o.sks.length) o.sks = [0]; o.sk = o.sks[0];
    const code = newCode(), p = { ...o, autor: S.uid, created: serverTimestamp() };
    await setDoc(doc(db, 'pozivnice', code), p);
    setTimeout(() => showInvite({ ...p, id: code }), 50);
  }),
  nastup: () => openForm(t.ft.nastup, [['naziv', 'text', 1], ['datum', 'date', 1], ['vrijeme', 'time'], ['mjesto', 'text'], ['sk', 'multi', 0, skOpts(), t.f.sks], ['opis', 'area']], {}, o => addDoc(collection(db, 'nastupi'), { ...o, autor: S.uid, created: serverTimestamp() })),
  proba: () => openForm(t.ft.proba, [['sk', 'select', 1, skOpts()], ['dan', 'select', 1, sel(t.days.map((d, i) => [i, d]))], ['od', 'time', 1], ['do', 'time', 1], ['mj', 'text'], ['kor', 'area']], { od: '19:00', do: '21:00' }, o => addDoc(collection(db, 'probe'), o)),
  radionica: () => openForm(t.ft.radionica, [['naziv', 'text', 1], ['datum', 'date', 1], ['od', 'time'], ['do', 'time'], ['mjesto', 'text'], ['voditelj', 'text'], ['sk', 'multi', 0, skOpts(), t.f.sks], ['opis', 'area']], { od: '18:00', do: '20:00' }, o => addDoc(collection(db, 'radionice'), { ...o, p: {}, autor: S.uid, created: serverTimestamp() })),
  obavijest: () => openForm(t.ft.obavijest, [['naslov', 'text', 1], ['tekst', 'area', 1]], {}, o => addDoc(collection(db, 'obavijesti'), { ...o, datum: today(), autor: S.uid, procitali: { [S.uid]: Date.now() }, created: serverTimestamp() })),
  clan: () => openForm(t.ft.clan, [['ime', 'text', 1], ['sks', 'multi', 1, skOpts(), t.f.sks], ['uloga', 'text'], ['tel', 'tel'], ['roditelj', 'ssel', 0, parentOpts()]], { sks: [] }, o => { if (!o.sks.length) o.sks = [0]; o.sk = o.sks[0]; o.roditelji = o.roditelj ? [o.roditelj] : []; delete o.roditelj; return addDoc(collection(db, 'clanovi'), { ...o, email: '', role: 6, racun: false, created: serverTimestamp() }); }),
};
function editMember(id) {
  const c = S.clanovi.find(x => x.id === id); if (!c) return;
  const ro = roleOptions(c), fields = [['ime', 'text', 1], ['sks', 'multi', 1, skOpts(), t.f.sks], ['uloga', 'text'], ['tel', 'tel']];
  if (c.racun === false) fields.splice(3, 0, ['email', 'email']);
  const noAcc = S.clanovi.filter(k => k.racun === false && k.id !== c.id).sort((a, b) => String(a.ime).localeCompare(String(b.ime), 'hr'));
  if (c.racun === false) fields.push(['roditelj', 'ssel', 0, parentOpts()]);
  else if (noAcc.length) fields.push(['djeca', 'smulti', 0, noAcc.map(k => [k.id, k.ime]), t.f.djeca]);
  const kidsNow = noAcc.filter(k => (k.roditelji || []).includes(c.id)).map(k => k.id);
  if (ro.length) fields.push(['role', 'select', 1, ro]);
  const extra = can(2) && c.id !== S.uid && !isAdm(c) && (c.role !== 1 || lvl() === 1) ? `<button type="button" class="btn ghost" style="width:100%;margin-top:10px" data-del="clanovi:${esc(c.id)}">${esc(t.del)}</button>` : '';
  openForm(t.ft.editClan, fields, { ...c, sks: memberSks(c), djeca: kidsNow, roditelj: (c.roditelji || [])[0] || '' }, async o => {
    if (!o.sks.length) o.sks = memberSks(c);
    const data = {}; for (const k of ['ime', 'uloga', 'tel', 'email']) if (k in o && o[k] !== c[k]) data[k] = o[k];
    if (JSON.stringify(o.sks) !== JSON.stringify(memberSks(c))) { data.sks = o.sks; data.sk = o.sks[0]; }
    if ('roditelj' in o) { const old = (c.roditelji || [])[0] || ''; if (o.roditelj !== old) data.roditelji = [...(c.roditelji || []).filter(x => x !== old), ...(o.roditelj ? [o.roditelj] : [])]; }
    if (Object.keys(data).length) await updateDoc(doc(db, 'clanovi', id), data);
    if ('djeca' in o) {
      for (const k of o.djeca) if (!kidsNow.includes(k)) await updateDoc(doc(db, 'clanovi', k), { roditelji: arrayUnion(id) });
      for (const k of kidsNow) if (!o.djeca.includes(k)) await updateDoc(doc(db, 'clanovi', k), { roditelji: arrayRemove(id) });
    }
    if ('role' in o && o.role !== c.role) await updateDoc(doc(db, 'clanovi', id), { role: o.role });
  }, extra);
}
const curTheme = () => document.documentElement.dataset.theme || 'auto';
function setTheme(k) {
  if (k === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = k;
  try { k === 'auto' ? localStorage.removeItem('dika-theme') : localStorage.setItem('dika-theme', k); } catch (e) {}
  document.querySelectorAll('[data-theme-set]').forEach(b => b.classList.toggle('on', b.dataset.themeSet === k));
}
function openProfile() {
  const me = S.me; if (!me) return;
  const y = new Date().getFullYear(), f = S.clanarine.find(x => x.clan === S.uid && x.god === y);
  const extra = `<div class="card" style="margin-top:14px"><dl class="kv"><dt>${t.f.email}</dt><dd>${esc(me.email)}</dd><dt>${t.f.role}</dt><dd>${owner ? esc(t.roleAdmin) + ' · ' : ''}${esc(t.roles[me.role] || '')}</dd><dt>${t.f.sk}</dt><dd>${esc(skNames(me))}</dd>${can(7) ? `<dt>${t.myFee} ${y}</dt><dd>${f?.placeno ? t.feePaid : t.feeOpen}</dd>` : ''}${S.djeca.map(k => { const kf = S.clanarine.find(x => x.clan === k.id && x.god === y); return `<dt>${esc(k.ime)}</dt><dd>${esc(skNames(k))} · ${t.fee} ${y}: ${kf?.placeno ? t.feePaid : t.feeOpen}</dd>`; }).join('')}</dl></div><div class="mute" style="margin-top:6px">${esc(t.theme)}</div><div class="thsel">${['auto','light','dark'].map(k => `<button type="button" data-theme-set="${k}" class="${curTheme() === k ? 'on' : ''}">${esc(t['th_' + k])}</button>`).join('')}</div><button type="button" class="btn ghost" style="width:100%" data-logout>${esc(t.logout)}</button>`;
  openForm(t.ft.profil, [['ime', 'text', 1], ['tel', 'tel']], me, async o => {
    const data = {}; for (const k of ['ime', 'tel']) if (o[k] !== me[k]) data[k] = o[k];
    if (Object.keys(data).length) await updateDoc(doc(db, 'clanovi', S.uid), data);
  }, extra);
}

/* ---------- Događaji ---------- */
let armed = null;
document.addEventListener('click', async e => {
  const ts = e.target.closest('[data-theme-set]'); if (ts) return setTheme(ts.dataset.themeSet);
  if (e.target.closest('[data-logout]')) { close(); return signOut(auth); }
  const lg = e.target.closest('[data-l]');
  if (lg) { L = lg.dataset.l; t = T[L]; try { localStorage.setItem(LK, L); } catch (x) {} staticText(); return render(); }
  const nb = e.target.closest('nav button'); if (nb) return showView(nb.dataset.v);
  const a = e.target.closest('[data-add]'); if (a) return ADD[a.dataset.add]?.();
  const d = e.target.closest('[data-del]');
  if (d) {
    e.stopPropagation();
    if (armed !== d) { armed = d; d.dataset.old = d.textContent; d.textContent = d.classList.contains('x') ? '?' : t.sureDel; return; }
    armed = null; const [k, id] = d.dataset.del.split(':'); close();
    try { await deleteDoc(doc(db, k, id)); } catch (err) { fail(err); }
    return;
  }
  const po = e.target.closest('[data-pot]');
  if (po) { const [pid, ds, v, who] = po.dataset.pot.split('|'); po.disabled = true; try { await setDoc(doc(db, 'potvrde', pid + '_' + ds), { proba: pid, datum: ds, za: who || S.uid, odgovori: { [who || S.uid]: v } }, { merge: true }); } catch (err) { fail(err); } po.disabled = false; return; }
  const pl = e.target.closest('[data-potlist]'); if (pl) { const [pid, ds] = pl.dataset.potlist.split('|'); return showPot(pid, ds); }
  const pe = e.target.closest('[data-pedit]'); if (pe && !e.target.closest('button')) return editProbe(pe.dataset.pedit);
  const ne = e.target.closest('[data-nedit]'); if (ne) return editNews(ne.dataset.nedit);
  const rd = e.target.closest('[data-read]');
  if (rd) { rd.disabled = true; try { await updateDoc(doc(db, 'obavijesti', rd.dataset.read), { ['procitali.' + S.uid]: Date.now() }); } catch (err) { rd.disabled = false; fail(err); } return; }
  const ur = e.target.closest('[data-unread]'); if (ur) return showUnread(ur.dataset.unread);
  const wa = e.target.closest('[data-wsatt]'); if (wa) return showWsAtt(wa.dataset.wsatt);
  if (e.target.id === 'wsSave') { const p = {}; $('wsList').querySelectorAll('input').forEach(i => p[i.value] = i.checked); try { await updateDoc(doc(db, 'radionice', wsCur), { p }); close(); toast(t.savedOk); } catch (err) { fail(err); } return; }
  const vt = e.target.closest('[data-vtab]'); if (vt) { document.querySelectorAll('[data-vtab]').forEach(b => b.classList.toggle('on', b === vt)); $('vNews').hidden = vt.dataset.vtab !== 'news'; $('vGal').hidden = vt.dataset.vtab !== 'gal'; if (vt.dataset.vtab === 'gal') { startGallery(); renderGallery(); } return; }
  const al = e.target.closest('[data-album]'); if (al) return openAlbum(al.dataset.album);
  if (e.target.closest('[data-closealbum]')) return closeAlbum();
  const ph = e.target.closest('[data-ph]'); if (ph) return showPhoto(+ph.dataset.ph);
  const da = e.target.closest('[data-delalbum]');
  if (da) {
    if (!da.dataset.armed) { da.dataset.armed = '1'; da.textContent = t.sureDel; return; }
    const a = (S.albumi || []).find(x => x.id === da.dataset.delalbum); if (!a) return;
    try { for (const p of a.slike || []) await deleteDoc(doc(db, 'slike', p.id)); await deleteDoc(doc(db, 'albumi', a.id)); closeAlbum(); toast(t.savedOk); } catch (err) { fail(err); }
    return;
  }
  const pt = e.target.closest('[data-prtab]'); if (pt) { document.querySelectorAll('[data-prtab]').forEach(b => b.classList.toggle('on', b === pt)); $('prProbe').hidden = pt.dataset.prtab !== 'probe'; $('prRad').hidden = pt.dataset.prtab !== 'rad'; return; }
  const im = e.target.closest('[data-invmsg]'); if (im) { const p = S.pozivnice.find(x => x.id === im.dataset.invmsg); if (p) showInvite(p); return; }
  if (e.target.id === 'invCopy') { const ta = $('invTxt'); try { await navigator.clipboard.writeText(ta.value); toast(t.copiedMsg); } catch (x) { ta.select(); toast(t.selectMsg); } return; }
  if (e.target.closest('[data-evreset]')) { openForm(t.evTitle, [['evOd', 'date', 1, null, t.evDate]], { evOd: today() }, o => setDoc(doc(db, 'info', 'main'), { evOd: o.evOd }, { merge: true }), `<p class="mute" style="margin-top:10px">${esc(t.evNote)}</p>`); return; }
  if (e.target.closest('[data-evundo]')) { try { await setDoc(doc(db, 'info', 'main'), { evOd: '' }, { merge: true }); toast(t.savedOk); } catch (err) { fail(err); } return; }
  const ap = e.target.closest('[data-approve]');
  if (ap) { try { await updateDoc(doc(db, 'clanovi', ap.dataset.approve), { role: 6 }); toast(t.savedOk); } catch (err) { fail(err); } return; }
  const ed = e.target.closest('[data-edit]'); if (ed && !e.target.closest('button')) return editMember(ed.dataset.edit);
  const tb = e.target.closest('[data-tab]'); if (tb) { memTab = +tb.dataset.tab; return renderMembers(); }
});
$('meBtn').onclick = openProfile;
$('editInfo').onclick = () => openForm(t.ft.info, [['naziv', 'text', 1], ['opis', 'text', 0, null, t.f.about], ['adresa', 'text'], ['telefon', 'tel'], ['email', 'email'], ['web', 'text'], ['clanarina', 'number']], S.info, o => setDoc(doc(db, 'info', 'main'), o, { merge: true }));
$('q').oninput = renderMembers;
$('attDate').value = today();
$('attSk').onchange = $('attDate').onchange = () => { $('attList').dataset.dirty = '0'; renderAtt(); };
$('attList').onchange = $('attList').oninput = e => { $('attList').dataset.dirty = '1'; const li = e.target.closest('.late'); if (li && +li.value > 0) { const cb = li.closest('.attrow').querySelector('input[type=checkbox]'); if (cb) cb.checked = true; } };
$('attSave').onclick = async () => {
  const s = +$('attSk').value, d = $('attDate').value || today(), p = {};
  const kasni = {};
  $('attList').querySelectorAll('input[type=checkbox]').forEach(i => p[i.value] = i.checked);
  $('attList').querySelectorAll('.late').forEach(i => { const m = Math.round(+i.value); if (m > 0) { kasni[i.dataset.id] = m; p[i.dataset.id] = true; } });
  if (!Object.keys(p).length) return;
  try { await setDoc(doc(db, 'dolasci', s + '_' + d), { sk: s, datum: d, p, kasni, autor: S.uid }); $('attList').dataset.dirty = '0'; toast(t.savedOk); } catch (err) { fail(err); }
};
$('feeYear').onchange = renderFees;
$('feeList').onchange = async e => {
  const cb = e.target.closest('[data-fee]'); if (!cb) return;
  const y = +$('feeYear').value, id = cb.dataset.fee;
  try { await setDoc(doc(db, 'clanarine', y + '_' + id), { god: y, clan: id, vidi: [id, ...((S.clanovi.find(c => c.id === id) || {}).roditelji || [])], placeno: cb.checked, iznos: Number(S.info.clanarina) || 0, datum: today(), autor: S.uid }); }
  catch (err) { cb.checked = !cb.checked; fail(err); }
};

/* ---------- Instalacija aplikacije (gumb + QR kod) ---------- */
let deferredInstall = null;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /android/i.test(navigator.userAgent);
const instDismissed = () => { try { return +localStorage.getItem('dika-inst-x') > Date.now(); } catch (e) { return false; } };
function showInstall(mode) { if (isStandalone() || instDismissed()) return; $('instBar').dataset.mode = mode; $('instBar').hidden = false; renderInstall(); }
function renderInstall() {
  const m = $('instBar').dataset.mode;
  $('instTxt').textContent = m === 'prompt' ? t.instTxt : m === 'ios' ? t.instIos : t.instAndroid;
  $('instBtn').hidden = m !== 'prompt'; $('instBtn').textContent = t.instBtn;
}
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; showInstall('prompt'); });
window.addEventListener('appinstalled', () => { $('instBar').hidden = true; deferredInstall = null; toast(t.instDone); });
setTimeout(() => { if (!deferredInstall && !isStandalone()) { if (isIOS) showInstall('ios'); else if (isAndroid) showInstall('android'); } }, 4000);
$('instBtn').onclick = async () => {
  if (!deferredInstall) return;
  deferredInstall.prompt();
  try { const r = await deferredInstall.userChoice; if (r.outcome === 'accepted') $('instBar').hidden = true; } catch (e) {}
  deferredInstall = null;
};
$('instX').onclick = () => { $('instBar').hidden = true; try { localStorage.setItem('dika-inst-x', String(Date.now() + 7 * 864e5)); } catch (e) {} };
const INST_URL = location.origin + location.pathname.replace(/index\.html$/, '');
$('appUrl').textContent = INST_URL;
$('copyUrl').onclick = async () => { try { await navigator.clipboard.writeText(INST_URL); toast(t.copiedMsg); } catch (e) { toast(INST_URL); } };
function drawQR() {
  if (typeof qrcode !== 'function') return;
  const q = qrcode(0, 'M'); q.addData(INST_URL); q.make();
  const n = q.getModuleCount(), m = 4, px = 10, c = document.createElement('canvas');
  c.width = c.height = (n + m * 2) * px;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#111';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect((k + m) * px, (r + m) * px, px, px);
  $('qrBox').innerHTML = ''; $('qrBox').appendChild(c); $('qrDown').href = c.toDataURL('image/png');
}
{ const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js'; sc.onload = drawQR; document.head.appendChild(sc); }

/* ---------- Početak ---------- */
$('codeForm').onsubmit = async e => {
  e.preventDefault();
  const c = $('aCode').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''), msg = $('cMsg');
  msg.className = 'msg'; msg.textContent = '';
  if (!c) return $('aCode').focus();
  $('cBtn').disabled = true;
  try {
    const ref = doc(db, 'pozivnice', c), snap = await getDoc(ref);
    if (!snap.exists()) throw { code: 'badcode' };
    const d = snap.data();
    await setDoc(doc(db, 'clanovi', S.uid), { ime: d.ime, sk: +d.sk || 0, sks: Array.isArray(d.sks) && d.sks.length ? d.sks : [+d.sk || 0], uloga: d.uloga || '', tel: d.tel || '', email: myEmail || '', role: +d.role || 6, kod: c, racun: true, created: serverTimestamp() });
    await deleteDoc(ref);
  } catch (err) { msg.className = 'msg err'; msg.textContent = err?.code === 'badcode' ? t.badCode : errText(err); }
  finally { $('cBtn').disabled = false; }
};
staticText();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
