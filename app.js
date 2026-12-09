{
const CFG = window.TERRITORI_CONFIG || {};
const COLORS = ['#e8505b','#2f80ed','#27ae60','#f2994a','#9b51e0','#00a3a3','#eb5fa4','#c9a227','#4c6ef5','#8d6e63','#16a085','#d35400'];
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILES_ATTR = '© OpenStreetMap';
const SAT = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const SAT_NOMI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}';
const SAT_ATTR = 'Immagini © Esri, Maxar, Earthstar Geographics';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const chiave = (via, num) => norm(via) + '|' + norm(num);
let msgT;
const msg = (t, err) => {
  const m = $('msg'); clearTimeout(msgT);
  if (!t) { m.classList.remove('show'); return; }
  m.textContent = t; m.className = 'show' + (err ? ' err' : '');
  msgT = setTimeout(() => m.classList.remove('show'), err ? 6000 : (/…$/.test(t) ? 15000 : 2600));
};
const fail = e => { console.error(e); msg('Errore: ' + (e?.message || e), true); };
const natCmp = (a, b) => String(a).localeCompare(String(b), 'it', { numeric: true });

const show = v => { for (const id of ['vLogin', 'vSetup', 'vApp']) $(id).classList.toggle('hidden', id !== v); };

if (!CFG.supabaseUrl || CFG.supabaseUrl.startsWith('INCOLLA')) { show('vSetup'); throw new Error('config mancante'); }
const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
// link personale di un territorio (?t=codice): chi lo apre vede solo quel territorio e può riconsegnarlo
const CODICE = (new URLSearchParams(location.search).get('t') || '').trim() || null;

// ---------------- offline: copia locale dei dati e coda delle modifiche ----------------
const K_COPIA = CODICE ? 'territori-link-' + CODICE : 'territori-copia-v1', K_CODA = CODICE ? 'territori-coda-link-' + CODICE : 'territori-coda-v1';
const leggi = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
const scrivi = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
let coda = leggi(K_CODA) || {}; // { idCivico: campanelli }
const K_CODA_NV = CODICE ? 'territori-coda-nv-link-' + CODICE : 'territori-coda-nv-v1';
let codaNv = leggi(K_CODA_NV) || {}; // { idCivico: true/false }
let offline = !navigator.onLine;
const erroreRete = e => !navigator.onLine || e instanceof TypeError || /fetch|network|Load failed/i.test(e?.message || '');
function serveRete() {
  if (navigator.onLine && !offline) return true;
  msg('Serve la connessione per questa operazione.', true); return false;
}
function aggiornaNet() {
  const n = Object.keys(coda).length + Object.keys(codaNv).length, el = $('net'); if (!el) return;
  el.classList.toggle('hidden', !offline && !n);
  el.classList.toggle('off', offline);
  el.textContent = offline ? (n ? `Offline · ${n} da inviare` : 'Offline') : `Invio ${n} modifiche…`;
}
let tCopia = null;
function scriviCopia() {
  clearTimeout(tCopia); tCopia = null;
  if (!ter.size && !civ.size) return;
  const tutti = [...civ.values()];
  const scelti = tutti.filter(c => c.territorio_id).concat(tutti.filter(c => !c.territorio_id).slice(0, 8000));
  scrivi(K_COPIA, { quando: Date.now(), ter: [...ter.values()], riep: [...riep], persone, uscite, civ: scelti.slice(0, 25000) });
}
function salvaCopia() { clearTimeout(tCopia); tCopia = setTimeout(scriviCopia, 800); }
function caricaCopia() {
  const k = leggi(K_COPIA); if (!k) return false;
  ter.clear(); for (const t of k.ter) ter.set(t.id, t);
  riep.clear(); for (const [id, r] of k.riep) riep.set(id, r);
  persone = k.persone || []; uscite = k.uscite || [];
  civ.clear(); for (const c of k.civ) civ.set(c.id, c);
  for (const [id, n] of Object.entries(coda)) { const c = civ.get(+id); if (c) { c.campanelli = n; c.campanelli_manuale = true; } }
  for (const [id, v] of Object.entries(codaNv)) { const c = civ.get(+id); if (c) c.non_visitare = v; }
  return k.quando;
}
let inInvio = false;
async function inviaCoda() {
  if (inInvio || !navigator.onLine || !(Object.keys(coda).length + Object.keys(codaNv).length)) { aggiornaNet(); return; }
  inInvio = true; let inviate = 0; aggiornaNet();
  try {
    for (const [id, n] of Object.entries(coda)) {
      try { await rpc('imposta_campanelli', { p_civico: +id, p_campanelli: n }); delete coda[id]; inviate++; scrivi(K_CODA, coda); }
      catch (e) { if (erroreRete(e)) { offline = true; break; } delete coda[id]; scrivi(K_CODA, coda); fail(e); }
    }
    if (!offline) for (const [id, v] of Object.entries(codaNv)) {
      try { await rpc('imposta_non_visitare', { p_civico: +id, p_valore: v }); delete codaNv[id]; inviate++; scrivi(K_CODA_NV, codaNv); }
      catch (e) { if (erroreRete(e)) { offline = true; break; } delete codaNv[id]; scrivi(K_CODA_NV, codaNv); fail(e); }
    }
    if (inviate) { offline = false; await loadRiepilogo(); renderTer(); renderTable(); renderStats(); salvaCopia(); msg(`Inviate ${inviate} modifiche fatte offline ✓`); }
  } finally { inInvio = false; aggiornaNet(); }
}
window.addEventListener('online', () => { offline = false; aggiornaNet(); inviaCoda(); if (me) loadAll().catch(() => {}); });
window.addEventListener('offline', () => { offline = true; aggiornaNet(); if (tCopia) scriviCopia(); });
window.addEventListener('pagehide', () => { if (tCopia) scriviCopia(); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

const applicaCoda = c => { if (coda[c.id] != null) { c.campanelli = coda[c.id]; c.campanelli_manuale = true; } if (codaNv[c.id] != null) c.non_visitare = codaNv[c.id]; return c; };

// ---------------- stato ----------------
let me = null, admin = false, map = null, rend, gTer, gCiv, meMarker;
const ter = new Map(), civ = new Map(), riep = new Map();
let persone = [], selTer = null;
let CONFINE = null; // [[lat,lon]] del confine della congregazione, se presente
let fondo = null, fondoAttivo = null, maschera = null;
// mappa stradale o satellite (Esri World Imagery con i nomi delle strade); la scelta resta sul dispositivo
function impostaFondo(tipo) {
  if (fondoAttivo) map.removeLayer(fondo[fondoAttivo]);
  fondoAttivo = tipo; fondo[tipo].addTo(map);
  if (fondo[tipo].bringToBack) fondo[tipo].bringToBack(); else fondo[tipo].eachLayer(l => l.bringToBack());
  if (tipo === 'sat') fondo.sat.getLayers()[1].bringToFront();
  scrivi('territori-fondo', tipo);
  document.body.classList.toggle('satellite', tipo === 'sat');
  if (maschera) maschera.setStyle(stileMaschera());
  const b = $('bSat'); if (b) { b.title = b.ariaLabel = tipo === 'sat' ? 'Mappa stradale' : 'Satellite'; b.classList.toggle('attivo', tipo === 'sat'); }
}
const stileMaschera = () => fondoAttivo === 'sat' ? { fillColor: '#0b1418', fillOpacity: .55 } : { fillColor: '#ffffff', fillOpacity: .7 };
// civici: si mostrano solo quelli dentro il confine della congregazione
const dentroConfine = c => !CONFINE || pip(c.lat, c.lon, CONFINE);

async function fetchAll(make) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make().range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
}
async function rpc(name, args) {
  if (CODICE && name === 'imposta_campanelli') { name = 'campanelli_codice'; args = { p_codice: CODICE, ...args }; }
  else if (CODICE && name === 'imposta_non_visitare') { name = 'non_visitare_codice'; args = { p_codice: CODICE, ...args }; }
  const { data, error } = await sb.rpc(name, args); if (error) throw error; return data;
}

// ---------------- accesso ----------------
$('fLogin').onsubmit = async e => {
  e.preventDefault();
  const email = $('email').value.trim();
  $('loginMsg').textContent = 'Invio in corso…';
  const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } });
  $('loginMsg').textContent = error ? 'Email non abilitata o errore: chiedi all\'amministratore di invitarti.' : 'Fatto: apri il link che ti è arrivato via email.';
};
$('bLogout').onclick = async () => { await sb.auth.signOut(); location.reload(); };

let started = false;
if (CODICE) {
  started = true;
  $('bLogout').classList.add('hidden');
  startLink().catch(fail);
} else if (CFG.senzaLogin) {
  started = true;
  $('bLogout').classList.add('hidden');
  start(null).catch(fail);
} else sb.auth.onAuthStateChange((_ev, session) => {
  if (session && !started) { started = true; start(session).catch(fail); }
  if (!session) { started = false; show('vLogin'); }
});

async function startLink() {
  me = { id: null, nome: '', ruolo: 'link' }; admin = false;
  document.body.classList.add('link');
  $('hTer').textContent = 'Il tuo territorio';
  $('who').textContent = 'Territorio assegnato';
  show('vApp'); initMap(); await loadAll();
  if (ter.size) await apriTerritorio([...ter.keys()][0]);
}
async function loadLink() {
  msg('Carico…');
  const d = await rpc('territorio_per_codice', { p_codice: CODICE });
  if (!d) { ter.clear(); civ.clear(); uscite = []; renderAll(); msg('Link non valido: chiedi un nuovo link a chi gestisce i territori.', true); return; }
  ter.clear(); ter.set(d.territorio.id, d.territorio);
  civ.clear(); for (const c of d.civici || []) civ.set(c.id, applicaCoda(c));
  uscite = [d.assegnazione]; riepLocale();
  $('who').textContent = d.assegnazione.persona;
  renderAll(); msg('');
}
function riepLocale() {
  riep.clear();
  for (const t of ter.values()) {
    const cs = [...civ.values()].filter(c => c.territorio_id === t.id);
    riep.set(t.id, { n: cs.length, c: cs.reduce((s, c) => s + (c.non_visitare ? 0 : c.campanelli), 0), v: cs.filter(c => c.campanelli_manuale).length, nv: cs.filter(c => c.non_visitare).length });
  }
}

async function start(session) {
  if (!session) { // modalità aperta: tutti amministratori, nessun profilo personale
    me = { id: null, nome: 'Modalità aperta', ruolo: 'admin' }; admin = true;
    document.body.classList.add('admin', 'aperta');
    $('who').textContent = 'Accesso libero';
    show('vApp'); initMap(); await loadAll(); return;
  }
  let prof = null;
  for (let i = 0; i < 5 && !prof; i++) {
    const { data } = await sb.from('profili').select('*').eq('id', session.user.id).maybeSingle();
    prof = data; if (!prof) await new Promise(r => setTimeout(r, 800));
  }
  if (!prof) { show('vLogin'); $('loginMsg').textContent = 'Profilo non trovato: contatta l\'amministratore.'; return; }
  me = prof; admin = me.ruolo === 'admin';
  document.body.classList.toggle('admin', admin);
  $('who').textContent = (me.nome || me.email) + (admin ? ' · amministratore' : '');
  $('hTer').textContent = admin ? 'Territori' : 'I miei territori';
  show('vApp');
  initMap();
  await loadAll();
}

// inquadra tenendo conto del pannello sopra la mappa (su PC sta a sinistra)
function inquadra(b, opt = {}) {
  const pad = (opt.padding && opt.padding[0]) || 30;
  const o = { maxZoom: opt.maxZoom || 18 };
  if (matchMedia('(min-width:801px)').matches) { o.paddingTopLeft = [440 + pad, pad]; o.paddingBottomRight = [pad + 60, pad]; }
  else o.padding = [pad, pad];
  map.fitBounds(b, o);
}

// ---------------- collegamenti a Maps ----------------
const isApple = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document;
const urlGoogle = (lat, lon) => `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}`;
const urlApple = (lat, lon) => `https://maps.apple.com/?daddr=${lat.toFixed(6)},${lon.toFixed(6)}`;
// punto di partenza del territorio: il civico più vicino al baricentro dei civici (sempre su una strada vera)
function partenza(t) {
  const cs = [...civ.values()].filter(c => c.territorio_id === t.id);
  if (!cs.length) { const p = t.poligono; return { lat: p.reduce((s, q) => s + q[0], 0) / p.length, lon: p.reduce((s, q) => s + q[1], 0) / p.length, nome: t.nome }; }
  const la = cs.reduce((s, c) => s + c.lat, 0) / cs.length, lo = cs.reduce((s, c) => s + c.lon, 0) / cs.length;
  const c = cs.reduce((b, c) => ((c.lat - la) ** 2 + (c.lon - lo) ** 2 < (b.lat - la) ** 2 + (b.lon - lo) ** 2 ? c : b));
  return { lat: c.lat, lon: c.lon, nome: `${c.via} ${c.numero}` };
}
function linkMaps(lat, lon, etichetta) {
  return `<a class="btn" href="${urlGoogle(lat, lon)}" target="_blank" rel="noopener">${etichetta || 'Google Maps'}</a>`
    + (isApple ? `<a class="btn" href="${urlApple(lat, lon)}" target="_blank" rel="noopener">Mappe di Apple</a>` : '');
}

// ---------------- schede ----------------
function mostraTab(id) {
  for (const b of document.querySelectorAll('.tab')) b.classList.toggle('on', b.dataset.tab === id);
  for (const sct of ['tTer', 'tCrea', 'tDati']) $(sct).classList.toggle('hidden', sct !== id);
}
for (const b of document.querySelectorAll('.tab')) b.onclick = () => mostraTab(b.dataset.tab);

// ---------------- mappa ----------------
function initMap() {
  if (map) return;
  map = L.map('map', { preferCanvas: true }).setView(CFG.centroIniziale || [44.519, 12.279], CFG.zoomIniziale || 15);
  fondo = {
    mappa: L.tileLayer(TILES, { maxZoom: 20, maxNativeZoom: 19, className: 'tiles', attribution: TILES_ATTR }),
    sat: L.layerGroup([L.tileLayer(SAT, { maxZoom: 20, maxNativeZoom: 19, attribution: SAT_ATTR }), L.tileLayer(SAT_NOMI, { maxZoom: 20, maxNativeZoom: 19, opacity: .9 })])
  };
  impostaFondo(leggi('territori-fondo') === 'sat' ? 'sat' : 'mappa');
  map.zoomControl.setPosition('bottomright');
  window.__territori = { map }; // utile per il debug dalla console
  rend = L.canvas({ padding: .5 });
  gTer = L.layerGroup().addTo(map); gCiv = L.layerGroup().addTo(map);
  caricaSfondo();
  let t; map.on('moveend', () => { if (!admin) return; clearTimeout(t); t = setTimeout(() => loadView().then(() => { if (iso) disegnaIso(); }).catch(fail), 400); });
  map.on('click', onMapClick);
  const etichette = () => map.getContainer().classList.toggle('pochi-dettagli', map.getZoom() < 16);
  map.on('zoomend', etichette); etichette();
  map.on('dblclick', () => { if (drawMode) { verts.pop(); finishDraw(); } });
  map.on('locationfound', e => { if (meMarker) map.removeLayer(meMarker); meMarker = L.circleMarker(e.latlng, { radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1 }).addTo(map); });
  map.on('locationerror', () => msg('Posizione non disponibile.', true));
}
// confine della congregazione e retino sulle zone senza abitazioni (file in dati/, facoltativi)
async function caricaSfondo() {
  const leggi = async f => { try { const r = await fetch(f); return r.ok ? await r.json() : null; } catch (e) { return null; } };
  const [confine, vuote] = await Promise.all([leggi('dati/confine_congregazione.json'), leggi('dati/zone_disabitate.json')]);
  if (!confine && !vuote) return;
  map.createPane('sfondo'); map.getPane('sfondo').style.zIndex = 350; map.getPane('sfondo').style.pointerEvents = 'none';
  const svg = L.svg({ pane: 'sfondo', padding: .5 });
  if (vuote) for (const p of vuote.poligoni)
    L.polygon(p, { renderer: svg, interactive: false, stroke: true, color: '#7a8a90', weight: .8, opacity: .5, fillOpacity: 1, className: 'retino' }).addTo(map);
  if (confine) {
    CONFINE = confine.poligono;
    // fuori dal confine la mappa si sbiadisce; non si va oltre la zona
    maschera = L.polygon([[[89, -179], [89, 179], [-89, 179], [-89, -179]], CONFINE], { renderer: svg, interactive: false, stroke: false, ...stileMaschera() }).addTo(map);
    const b = L.latLngBounds(CONFINE);
    map.setMaxBounds(b.pad(.25)); map.setMinZoom(Math.max(9, map.getBoundsZoom(b) - 1));
    for (const [id, c] of civ) if (!c.territorio_id && !dentroConfine(c)) civ.delete(id);
    if (!CODICE && !selTer) inquadra(b, { padding: [10, 10] });
    renderCiv();
  }
  if (confine) L.polygon(confine.poligono, { renderer: svg, interactive: false, fill: false, color: '#13242e', weight: 2.5, opacity: .7, dashArray: '10 6' }).addTo(map);
  const c = svg._container;
  if (c && !c.querySelector('#retino-pat')) {
    const ns = 'http://www.w3.org/2000/svg', defs = document.createElementNS(ns, 'defs'), pat = document.createElementNS(ns, 'pattern'), ln = document.createElementNS(ns, 'line');
    pat.setAttribute('id', 'retino-pat'); pat.setAttribute('patternUnits', 'userSpaceOnUse'); pat.setAttribute('width', '9'); pat.setAttribute('height', '9'); pat.setAttribute('patternTransform', 'rotate(45)');
    ln.setAttribute('x1', '0'); ln.setAttribute('y1', '0'); ln.setAttribute('x2', '0'); ln.setAttribute('y2', '9'); ln.setAttribute('stroke', '#6b7a80'); ln.setAttribute('stroke-width', '1.6'); ln.setAttribute('stroke-opacity', '.45');
    pat.appendChild(ln); defs.appendChild(pat); c.insertBefore(defs, c.firstChild);
  }
}
$('bLoc').onclick = () => map.locate({ setView: true, maxZoom: 17 });
$('bSat').onclick = () => impostaFondo(fondoAttivo === 'sat' ? 'mappa' : 'sat');
$('bReload').onclick = () => loadAll().catch(fail);

async function loadAll() {
  try { await loadAllRete(); offline = false; aggiornaNet(); salvaCopia(); inviaCoda(); }
  catch (e) {
    if (!erroreRete(e)) throw e;
    offline = true; aggiornaNet();
    if (tCopia) scriviCopia();
    const quando = caricaCopia();
    renderAll();
    msg(quando ? `Sei offline: uso i dati salvati il ${new Date(quando).toLocaleString('it', { dateStyle: 'short', timeStyle: 'short' })}` : 'Sei offline e non ci sono dati salvati su questo dispositivo.', !quando);
  }
}
async function loadAllRete() {
  if (CODICE) return loadLink();
  msg('Carico…');
  const ts = await fetchAll(() => sb.from('territori').select('*').order('id'));
  ter.clear(); for (const t of ts) ter.set(t.id, t);
  await loadRiepilogo();
  if (admin) {
    persone = CFG.senzaLogin ? [] : await fetchAll(() => sb.from('profili').select('*').order('nome'));
    await caricaUscite();
    await loadView();
  } else {
    const cs = await fetchAll(() => sb.from('civici').select('*').order('id'));
    civ.clear(); for (const c of cs) civ.set(c.id, applicaCoda(c));
    if (ter.size) inquadra(L.featureGroup([...ter.values()].map(t => L.polygon(t.poligono))).getBounds(), { padding: [20, 20] });
  }
  renderAll(); msg('');
}
async function loadRiepilogo() {
  if (CODICE) { riepLocale(); return; }
  const r = await rpc('riepilogo_territori');
  riep.clear(); for (const x of r || []) riep.set(x.territorio_id, { n: +x.civici, c: +x.campanelli, v: x.verificati == null ? null : +x.verificati, nv: +(x.non_visitare || 0) });
}
function bboxQuery(s, w, n, e) {
  return () => sb.from('civici').select('*').gte('lat', s).lte('lat', n).gte('lon', w).lte('lon', e).order('id');
}
async function loadView() {
  if (!admin || map.getZoom() < 15) { if (admin && map.getZoom() < 15) msg('Avvicinati (zoom 15+) per vedere i civici.'); return; }
  const b = map.getBounds().pad(.1);
  let cs;
  try { cs = await fetchAll(bboxQuery(b.getSouth(), b.getWest(), b.getNorth(), b.getEast())); }
  catch (e) { if (erroreRete(e)) { offline = true; aggiornaNet(); return; } throw e; }
  for (const c of cs) if (c.territorio_id || dentroConfine(c)) civ.set(c.id, applicaCoda(c));
  renderCiv(); renderStats(); salvaCopia(); msg('');
}

// ---------------- disegno ----------------
const nvIcon = L.divIcon({ className: 'nv', iconSize: [22, 22], html: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#d13b3b" stroke="#fff" stroke-width="2"/><rect x="6" y="10.5" width="12" height="3" rx="1" fill="#fff"/></svg>' });
const colorOf = c => ter.get(c.territorio_id)?.colore || '#51636a';
function renderAll() { renderTer(); renderCiv(); renderTable(); renderStats(); renderCivList(); renderPersone(); renderRiconsegna(); salvaCopia(); controllaScoperti(); }
// territori: bordo e retino dello stesso colore, uno per territorio (SVG, per poter usare i motivi a righe)
let rendTer = null;
function retinoDi(colore) {
  const c = rendTer && rendTer._container; if (!c) return null;
  const id = 'tp-' + String(colore || '#d6127e').replace(/[^0-9a-z]/gi, '');
  if (!c.querySelector('#' + id)) {
    const ns = 'http://www.w3.org/2000/svg';
    let defs = c.querySelector('defs'); if (!defs) { defs = document.createElementNS(ns, 'defs'); c.insertBefore(defs, c.firstChild); }
    const pat = document.createElementNS(ns, 'pattern'), bg = document.createElementNS(ns, 'rect'), ln = document.createElementNS(ns, 'line');
    pat.setAttribute('id', id); pat.setAttribute('patternUnits', 'userSpaceOnUse'); pat.setAttribute('width', '8'); pat.setAttribute('height', '8'); pat.setAttribute('patternTransform', 'rotate(45)');
    bg.setAttribute('width', '8'); bg.setAttribute('height', '8'); bg.setAttribute('fill', colore); bg.setAttribute('fill-opacity', '.08');
    ln.setAttribute('x1', '0'); ln.setAttribute('y1', '0'); ln.setAttribute('x2', '0'); ln.setAttribute('y2', '8'); ln.setAttribute('stroke', colore); ln.setAttribute('stroke-width', '2'); ln.setAttribute('stroke-opacity', '.6');
    pat.appendChild(bg); pat.appendChild(ln); defs.appendChild(pat);
  }
  return id;
}
function renderTer() {
  gTer.clearLayers();
  if (!rendTer) rendTer = L.svg({ padding: .5 });
  for (const t of ter.values()) {
    const r = riep.get(t.id) || { n: 0, c: 0 };
    const sel = t.id === selTer;
    const p = L.polygon(t.poligono, { renderer: rendTer, color: t.colore, weight: sel ? 4.5 : 2.5, opacity: .95, fillColor: t.colore, fillOpacity: sel ? 1 : .8 }).addTo(gTer)
      .bindTooltip(`${esc(t.nome)} · ${r.c}`, { permanent: true, direction: 'center', className: 'lbl' })
      .on('click', () => { if (!drawMode && !edit && !iso) apriTerritorio(t.id).catch(fail); });
    const id = retinoDi(t.colore); if (id && p._path) p._path.style.fill = `url(#${id})`;
  }
}
function renderCiv() {
  gCiv.clearLayers();
  for (const c of civ.values()) {
    const m = c.non_visitare
      ? L.marker([c.lat, c.lon], { icon: nvIcon, zIndexOffset: 500, keyboard: false })
      : L.circleMarker([c.lat, c.lon], { renderer: rend, radius: Math.min(4 + Math.sqrt(c.campanelli) * 1.3, 13), color: '#fff', weight: 1.5, fillColor: colorOf(c), fillOpacity: c.campanelli_manuale ? 1 : .55 });
    m.bindTooltip(`${esc(c.via)} ${esc(c.numero)} — ${c.non_visitare ? 'NON VISITARE' : c.campanelli + ' campanell' + (c.campanelli === 1 ? 'o' : 'i')}`);
    m.on('click', () => { if (iso) toccaIsolato(c.lat, c.lon); else if (!drawMode && !edit) openCiv(c, m); });
    m.addTo(gCiv);
  }
}
function renderStats() {
  let n = 0, c = 0; for (const r of riep.values()) { n += r.n; c += r.c; }
  $('sCiv').textContent = admin ? civ.size.toLocaleString('it') : n.toLocaleString('it');
  $('sCamp').textContent = c.toLocaleString('it');
  $('sTer').textContent = ter.size;
  $('sCiv').nextElementSibling.textContent = admin ? 'civici in mappa' : 'civici';
  $('sCamp').nextElementSibling.textContent = 'campanelli';
}
function renderTable() {
  const list = [...ter.values()].sort((a, b) => natCmp(a.nome, b.nome));
  const avg = list.length ? list.reduce((s, t) => s + (riep.get(t.id)?.c || 0), 0) / list.length : 0;
  $('tb').innerHTML = list.map(t => {
    const r = riep.get(t.id) || { n: 0, c: 0, v: null }, d = avg ? (r.c - avg) / avg * 100 : 0;
    const cl = Math.abs(d) <= 5 ? 'ok' : Math.abs(d) <= 15 ? 'warn' : 'bad';
    const chi = persone.find(p => p.id === t.assegnato_a);
    const perc = r.v != null && r.n ? Math.round(r.v / r.n * 100) : null;
    return `<div class="tcard" data-id="${t.id}" tabindex="0" role="button" aria-label="Apri ${esc(t.nome)}">
      <span class="stripe" style="background:${esc(t.colore)}"></span>
      <div class="tmain"><div class="tname">${esc(t.nome)}</div>
        <div class="tmeta">${badgeTerritorio(t.id)} ${r.n} civici · <b>${r.c}</b> campanelli${r.nv ? ` · <span style="color:var(--bad)">🚫 ${r.nv}</span>` : ''}${chi ? ' · ' + esc(chi.nome || chi.email) : ''}</div>
        ${perc != null ? `<div class="bar"><i style="width:${perc}%"></i></div><div class="tmeta">${perc}% verificato</div>` : ''}</div>
      <div class="tside">${admin && list.length > 1 ? `<span class="pill ${cl}" title="Scarto dalla media">${Math.round(d) > 0 ? '+' : ''}${Math.round(d) || 0}%</span>` : '<span></span>'}
        ${`<span><a class="icon" href="${(() => { const p = partenza(t); return urlGoogle(p.lat, p.lon); })()}" target="_blank" rel="noopener" title="Apri in Google Maps" aria-label="Apri ${esc(t.nome)} in Google Maps">🧭</a>${admin ? `<button class="icon" data-ren="${t.id}" title="Rinomina" aria-label="Rinomina">✎</button><button class="icon" data-del="${t.id}" title="Elimina" aria-label="Elimina">✕</button>` : ''}</span>`}</div>
    </div>`;
  }).join('') || `<div class="empty"><b>${admin ? 'Nessun territorio ancora' : 'Nessun territorio assegnato'}</b>${admin ? 'Vai su <i>Crea</i> per dividere una zona.' : 'Chiedi all\'amministratore.'}</div>`;
}
function renderPersone() {
  if (!admin) return;
  $('tbPers').innerHTML = persone.map(p => `<tr><td><input type="text" data-nome="${esc(p.id)}" value="${esc(p.nome)}" aria-label="Nome"><div class="hint">${esc(p.email)}</div></td><td style="width:120px"><select data-ruolo="${esc(p.id)}" aria-label="Ruolo"${p.id === me.id ? ' disabled' : ''}><option value="utente"${p.ruolo === 'utente' ? ' selected' : ''}>utente</option><option value="admin"${p.ruolo === 'admin' ? ' selected' : ''}>admin</option></select></td></tr>`).join('');
}
$('tbPers').addEventListener('change', async e => {
  const d = e.target.dataset;
  try {
    if (d.nome) { const { error } = await sb.from('profili').update({ nome: e.target.value.trim() }).eq('id', d.nome); if (error) throw error; }
    if (d.ruolo) { const { error } = await sb.from('profili').update({ ruolo: e.target.value }).eq('id', d.ruolo); if (error) throw error; }
    persone = await fetchAll(() => sb.from('profili').select('*').order('nome')); renderTable(); renderCivList(); msg('Salvato.');
  } catch (x) { fail(x); }
});

// ---------------- civici: campanelli ----------------
async function setCamp(c, n) {
  n = Math.max(0, parseInt(n) || 0);
  if (n === c.campanelli && c.campanelli_manuale) return;
  // aggiornamento immediato sullo schermo, poi invio (o coda se offline)
  const r = riep.get(c.territorio_id);
  if (r) { if (!c.non_visitare) r.c += n - c.campanelli; if (r.v != null && !c.campanelli_manuale) r.v++; }
  c.campanelli = n; c.campanelli_manuale = true;
  coda[c.id] = n; scrivi(K_CODA, coda);
  renderTer(); renderCiv(); renderTable(); renderStats(); aggiornaRigaCiv(c); renderKpi(); salvaCopia();
  const testo = `${c.via} ${c.numero}: ${n} campanell${n === 1 ? 'o' : 'i'}`;
  if (!navigator.onLine) { offline = true; aggiornaNet(); msg(testo + ' · salvato sul telefono, lo invio appena torna la rete'); return; }
  try { await rpc('imposta_campanelli', { p_civico: c.id, p_campanelli: n }); delete coda[c.id]; scrivi(K_CODA, coda); offline = false; aggiornaNet(); msg(testo + ' ✓'); }
  catch (x) {
    if (erroreRete(x)) { offline = true; aggiornaNet(); msg(testo + ' · salvato sul telefono, lo invio appena torna la rete'); }
    else { delete coda[c.id]; scrivi(K_CODA, coda); fail(x); }
  }
}
async function setNV(c, v) {
  if (!!c.non_visitare === v) return;
  const r = riep.get(c.territorio_id);
  if (r) { r.c += v ? -c.campanelli : c.campanelli; r.nv = (r.nv || 0) + (v ? 1 : -1); }
  c.non_visitare = v; codaNv[c.id] = v; scrivi(K_CODA_NV, codaNv);
  renderTer(); renderCiv(); renderTable(); renderStats(); aggiornaRigaCiv(c); renderKpi(); salvaCopia();
  const testo = `${c.via} ${c.numero}: ${v ? 'da non visitare' : 'si può visitare'}`;
  if (!navigator.onLine) { offline = true; aggiornaNet(); msg(testo + ' · salvato sul telefono'); return; }
  try { await rpc('imposta_non_visitare', { p_civico: c.id, p_valore: v }); delete codaNv[c.id]; scrivi(K_CODA_NV, codaNv); aggiornaNet(); msg(testo + ' ✓'); }
  catch (x) {
    if (erroreRete(x)) { offline = true; aggiornaNet(); msg(testo + ' · salvato sul telefono'); }
    else { delete codaNv[c.id]; scrivi(K_CODA_NV, codaNv); c.non_visitare = !v; renderAll(); fail(/non_visitare/.test(x?.message || '') ? 'manca l\'aggiornamento 3 del database (vedi README)' : x); }
  }
}
function openCiv(c, m) {
  const t = ter.get(c.territorio_id);
  m.bindPopup(`<div class="pop"><b>${esc(c.via)} ${esc(c.numero)}</b><div class="hint">${t ? esc(t.nome) : 'Non assegnato'} · ${c.campanelli_manuale ? 'verificato' : 'stimato'}${c.non_visitare ? ' · <b style="color:var(--bad)">non visitare</b>' : ''}</div>
    <div class="row"><span class="step"><button type="button" id="pm" aria-label="Meno">−</button><input type="number" min="0" id="pc" value="${c.campanelli}" aria-label="Campanelli"><button type="button" id="pp" aria-label="Più">+</button></span><button class="btn pri" id="ps">Salva</button></div>
    <div class="row">${linkMaps(c.lat, c.lon, 'Portami qui')}</div>
    <button class="btn full ${c.non_visitare ? '' : 'nvbtn'}" id="pnv">${c.non_visitare ? '✓ Si può visitare di nuovo' : '🚫 Non visitare'}</button>
    ${admin ? `<select id="pt" aria-label="Sposta in un altro territorio"><option value="">Nessun territorio</option>${[...ter.values()].sort((a, b) => natCmp(a.nome, b.nome)).map(x => `<option value="${x.id}"${x.id === c.territorio_id ? ' selected' : ''}>${x.id === c.territorio_id ? 'Territorio: ' : 'Sposta in: '}${esc(x.nome)}</option>`).join('')}</select>` : ''}</div>`, { minWidth: 240 }).openPopup();
  setTimeout(() => {
    const i = $('pc'); if (!i) return;
    const go = () => { map.closePopup(); setCamp(c, i.value); };
    $('pm').onclick = () => { i.value = Math.max(0, (parseInt(i.value) || 0) - 1); };
    $('pp').onclick = () => { i.value = (parseInt(i.value) || 0) + 1; };
    $('ps').onclick = go; i.onkeydown = e => { if (e.key === 'Enter') go(); };
    $('pnv').onclick = () => { map.closePopup(); setNV(c, !c.non_visitare); };
    if ($('pt')) $('pt').onchange = async () => {
      const v = $('pt').value ? +$('pt').value : null;
      if (!serveRete()) { $('pt').value = c.territorio_id || ''; return; }
      try {
        await assegna(v, [c.id]); await loadRiepilogo(); map.closePopup(); renderAll(); salvaCopia();
        msg(`${c.via} ${c.numero} → ${v ? ter.get(v).nome : 'nessun territorio'} ✓`);
      } catch (x) { fail(x); }
    };
  }, 30);
}

// ---------------- territorio selezionato ----------------
async function apriTerritorio(id) {
  selTer = id; const t = ter.get(id);
  mostraTab('tTer');
  inquadra(L.polygon(t.poligono).getBounds(), { padding: [40, 40] });
  if (admin && navigator.onLine) {
    try { const cs = await fetchAll(() => sb.from('civici').select('*').eq('territorio_id', id).order('id')); for (const c of cs) civ.set(c.id, applicaCoda(c)); salvaCopia(); }
    catch (e) { if (!erroreRete(e)) throw e; offline = true; aggiornaNet(); }
  }
  renderAll();
  document.querySelector('.pbody').scrollTop = 0;
  if (matchMedia('(max-width:800px)').matches) document.querySelector('.panel').scrollIntoView({ behavior: 'smooth' });
}
$('bBack').onclick = () => { selTer = null; chiudiRinomina(); renderAll(); };
$('tb').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList.contains('tcard')) e.target.click(); });
$('tb').addEventListener('click', async e => {
  const d = e.target.dataset;
  if ((d.del || d.ren) && !serveRete()) return;
  try {
    if (d.del) {
      const t = ter.get(+d.del);
      if (!confirm(`Eliminare "${t.nome}"? I suoi civici tornano non assegnati.`)) return;
      const { error } = await sb.from('territori').delete().eq('id', t.id); if (error) throw error;
      if (selTer === t.id) selTer = null;
      for (const c of civ.values()) if (c.territorio_id === t.id) c.territorio_id = null;
      ter.delete(t.id); await loadRiepilogo(); renderAll(); return;
    }
    if (d.ren) { await apriTerritorio(+d.ren); avviaRinomina(); return; }
    if (e.target.closest('a')) return;
    const tr = e.target.closest('.tcard'); if (!tr) return;
    await apriTerritorio(+tr.dataset.id);
  } catch (x) { fail(x); }
});
function renderKpi() {
  const t = ter.get(selTer); if (!t) return;
  const list = [...civ.values()].filter(c => c.territorio_id === t.id);
  const camp = list.reduce((s, c) => s + (c.non_visitare ? 0 : c.campanelli), 0), ver = list.filter(c => c.campanelli_manuale).length;
  $('kCiv').textContent = list.length; $('kCamp').textContent = camp;
  $('kVer').textContent = list.length ? Math.round(ver / list.length * 100) + '%' : '—';
}
function rigaCiv(c) {
  const nv = c.non_visitare;
  return `<div class="civ${nv ? ' civ-nv' : ''}" id="civ-${c.id}"><div><span class="n">${esc(c.numero)}</span>${nv ? '<span class="tag no">🚫 non visitare</span>' : c.campanelli_manuale ? '<span class="tag ok">verificato</span>' : '<span class="tag">stimato</span>'}</div>
    <div class="civact"><button type="button" class="icon nvt${nv ? ' attivo' : ''}" data-nv="${c.id}" title="${nv ? 'Togli non visitare' : 'Segna come da non visitare'}" aria-label="${nv ? 'Togli non visitare' : 'Non visitare'}">🚫</button>
    <span class="step"><button type="button" data-dec="${c.id}" aria-label="Meno">−</button><input type="number" min="0" value="${c.campanelli}" data-civ="${c.id}" aria-label="Campanelli ${esc(c.via)} ${esc(c.numero)}"><button type="button" data-inc="${c.id}" aria-label="Più">+</button></span></div></div>`;
}
function aggiornaRigaCiv(c) { const el = $('civ-' + c.id); if (el) el.outerHTML = rigaCiv(c); }
function renderCivList() {
  const t = ter.get(selTer);
  $('secCiv').classList.toggle('hidden', !t);
  $('listaTer').classList.toggle('hidden', !!t);
  if (!t) return;
  const list = [...civ.values()].filter(c => c.territorio_id === t.id).sort((a, b) => natCmp(a.via, b.via) || natCmp(a.numero, b.numero));
  $('hCiv').textContent = t.nome; $('dDot').style.background = t.colore;
  renderUscite();
  const dv = descrizioneVie(list);
  $('dDesc').innerHTML = dv.length ? dv.map(x => `<b>${esc(x.via)}</b> ${esc(x.txt)}`).join('<br>') : '';
  const pz = partenza(t);
  $('dMaps').innerHTML = `<div class="hint">Portami al territorio (${esc(pz.nome)})</div><div class="row">${linkMaps(pz.lat, pz.lon, 'Google Maps')}</div>`;
  renderKpi();
  if (admin) $('selAss').innerHTML = `<option value="">Non assegnato a nessuno</option>` + persone.map(p => `<option value="${esc(p.id)}"${p.id === t.assegnato_a ? ' selected' : ''}>Assegnato a ${esc(p.nome || p.email)}</option>`).join('');
  const vie = new Map(); for (const c of list) { if (!vie.has(c.via)) vie.set(c.via, []); vie.get(c.via).push(c); }
  $('tbCiv').innerHTML = [...vie].map(([via, cs]) => `<div class="via"><h4>${esc(via)}<span>${cs.length} civici · ${cs.reduce((s, c) => s + (c.non_visitare ? 0 : c.campanelli), 0)} camp.</span></h4>${cs.map(rigaCiv).join('')}</div>`).join('')
    || '<div class="empty"><b>Nessun civico</b>Questo territorio è vuoto.</div>';
}
$('tbCiv').addEventListener('change', e => { const id = +e.target.dataset.civ; if (id) setCamp(civ.get(id), e.target.value); });
$('tbCiv').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.nv) { const c = civ.get(+b.dataset.nv); if (c) setNV(c, !c.non_visitare); return; }
  const id = +(b.dataset.inc || b.dataset.dec); const c = civ.get(id); if (!c) return;
  setCamp(c, c.campanelli + (b.dataset.inc ? 1 : -1));
});
$('selAss').onchange = async () => {
  if (!serveRete()) return;
  try { const v = $('selAss').value || null; const { error } = await sb.from('territori').update({ assegnato_a: v }).eq('id', selTer); if (error) throw error; ter.get(selTer).assegnato_a = v; renderTable(); msg('Assegnazione salvata.'); }
  catch (x) { fail(x); }
};

// ---------------- ricerca di vie e civici ----------------
let gCerca = null, tCerca, cercaN = 0;
const senzaAccenti = x => norm(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/'/g, ' ');
function analizza(q) { // "viale italia 12/a" -> { via: 'viale italia', num: '12/a' }
  const m = q.trim().match(/^(.*?)[\s,]+(\d+\s*(?:\/\s*\w+|[a-z])?)$/i);
  return m && m[1].trim().length >= 2 ? { via: m[1].trim(), num: m[2].replace(/\s+/g, '').toLowerCase() } : { via: q.trim(), num: null };
}
async function cercaVie(testo) {
  const id = ++cercaN, { via, num } = analizza(testo);
  if (via.length < 2) { $('qRes').classList.add('hidden'); return; }
  const chiaveCerca = senzaAccenti(via);
  let righe;
  if (navigator.onLine) {
    // le vocali diventano "_" (una lettera qualsiasi) così "liberta" trova anche "Libertà"; poi si filtra bene qui
    const pattern = '%' + via.replace(/[%_\\]/g, '').replace(/[aeiouàèéìíòóùú']/gi, '_') + '%';
    try {
      const { data, error } = await sb.from('civici').select('via,lat,lon').ilike('via', pattern).limit(5000);
      if (error) throw error; righe = data;
    } catch (e) { if (!erroreRete(e)) { fail(e); return; } righe = [...civ.values()]; }
  } else righe = [...civ.values()];
  if (id !== cercaN) return; // nel frattempo l'utente ha scritto altro
  const conta = new Map();
  for (const r of righe) if (senzaAccenti(r.via).includes(chiaveCerca) && dentroConfine(r)) conta.set(r.via, (conta.get(r.via) || 0) + 1);
  const vie = [...conta].sort((a, b) => (senzaAccenti(a[0]).startsWith(chiaveCerca) ? 0 : 1) - (senzaAccenti(b[0]).startsWith(chiaveCerca) ? 0 : 1) || natCmp(a[0], b[0])).slice(0, 12);
  $('qRes').classList.remove('hidden');
  $('qRes').innerHTML = vie.length
    ? vie.map(([v, n]) => `<button type="button" role="option" data-via="${esc(v)}">${esc(v)}${num ? ' <b>' + esc(num) + '</b>' : ''}<small>${num ? 'vai al civico' : n + ' civic' + (n === 1 ? 'o' : 'i')}</small></button>`).join('')
    : `<div class="vuoto">Nessuna via trovata${navigator.onLine ? '' : ' tra i dati salvati sul telefono'}.</div>`;
}
async function vaiAllaVia(via, num) {
  $('qRes').classList.add('hidden');
  let cs;
  try { cs = navigator.onLine ? await fetchAll(() => sb.from('civici').select('*').eq('via', via).order('id')) : null; }
  catch (e) { if (!erroreRete(e)) { fail(e); return; } }
  if (!cs) cs = [...civ.values()].filter(c => c.via === via);
  cs = cs.filter(dentroConfine);
  if (!cs.length) { msg('Nessun civico visibile in questa via.', true); return; }
  for (const c of cs) civ.set(c.id, applicaCoda(c));
  if (gCerca) map.removeLayer(gCerca);
  const civico = num ? cs.find(c => norm(c.numero).replace(/\s+/g, '') === num) || cs.find(c => norm(c.numero).split('/')[0] === num.replace(/[^0-9]/g, '')) : null;
  gCerca = L.featureGroup(cs.map(c => L.circleMarker([c.lat, c.lon], { radius: c === civico ? 16 : 11, color: '#ff6a3d', weight: c === civico ? 4 : 2.5, fill: false, interactive: false }))).addTo(map);
  if (matchMedia('(max-width:800px)').matches) window.scrollTo({ top: 0, behavior: 'smooth' });
  if (civico) {
    map.setView([civico.lat, civico.lon], 18);
    msg(`${via} ${civico.numero}${civico.territorio_id && ter.get(civico.territorio_id) ? ' · ' + ter.get(civico.territorio_id).nome : ''}`);
  } else {
    inquadra(gCerca.getBounds(), { padding: [50, 50], maxZoom: 18 });
    msg(num ? `Numero ${num} non trovato: ti mostro tutta ${via}` : `${via}: ${cs.length} civici`, !!num);
  }
  renderCiv(); renderStats();
  setTimeout(() => { if (gCerca) { map.removeLayer(gCerca); gCerca = null; } }, 20000);
}
$('q').addEventListener('input', () => {
  $('qx').classList.toggle('hidden', !$('q').value);
  clearTimeout(tCerca); tCerca = setTimeout(() => cercaVie($('q').value).catch(fail), 300);
});
$('qForm').onsubmit = e => { e.preventDefault(); const b = $('qRes').querySelector('button[data-via]'); if (b) b.click(); else cercaVie($('q').value).catch(fail); };
$('qRes').addEventListener('click', e => { const b = e.target.closest('button[data-via]'); if (b) { $('q').blur(); vaiAllaVia(b.dataset.via, analizza($('q').value).num).catch(fail); } });
$('qx').onclick = () => { $('q').value = ''; $('qx').classList.add('hidden'); $('qRes').classList.add('hidden'); if (gCerca) { map.removeLayer(gCerca); gCerca = null; } $('q').focus(); };
$('q').addEventListener('keydown', e => { if (e.key === 'Escape') $('qx').click(); });

// ---------------- rinomina (direttamente sul titolo del territorio) ----------------
function avviaRinomina() {
  const t = ter.get(selTer); if (!t || !admin || !serveRete()) return;
  $('dhead').classList.add('hidden'); $('renForm').classList.remove('hidden');
  const i = $('renNome'); i.value = t.nome; i.focus(); i.select();
}
function chiudiRinomina() { $('dhead').classList.remove('hidden'); $('renForm').classList.add('hidden'); }
$('bRen').onclick = avviaRinomina;
$('renAnnulla').onclick = chiudiRinomina;
$('renNome').onkeydown = e => { if (e.key === 'Escape') chiudiRinomina(); };
$('renForm').onsubmit = async e => {
  e.preventDefault();
  const t = ter.get(selTer), nome = $('renNome').value.trim();
  if (!t || !nome) return;
  if (nome === t.nome) { chiudiRinomina(); return; }
  if (!serveRete()) return;
  try {
    const { error } = await sb.from('territori').update({ nome }).eq('id', t.id); if (error) throw error;
    t.nome = nome; chiudiRinomina(); renderAll(); msg(`Rinominato in "${nome}" ✓`);
  } catch (x) { fail(x); }
};

// ---------------- geometria ----------------
function pip(lat, lon, poly) { let ins = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [yi, xi] = poly[i], [yj, xj] = poly[j]; if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / (yj - yi) + xi)) ins = !ins; } return ins; }
function hull(pts) {
  const p = pts.map(a => [a[1], a[0]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const box = ([x, y]) => { const d = .00008; return [[y - d, x - d], [y - d, x + d], [y + d, x + d], [y + d, x - d]]; };
  if (p.length < 3) return box(p[0]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  const h = lo.slice(0, -1).concat(up.slice(0, -1));
  if (h.length < 3) return box(p[0]);
  const cx = h.reduce((s, q) => s + q[0], 0) / h.length, cy = h.reduce((s, q) => s + q[1], 0) / h.length;
  return h.map(([x, y]) => { const dx = x - cx, dy = y - cy, l = Math.hypot(dx, dy) || 1; return [y + dy / l * .00005, x + dx / l * .00007]; });
}
// bisezione ricorsiva lungo la direzione principale, tagliando al mediano pesato sui campanelli
function balancedSplit(items, k) {
  if (k <= 1 || items.length <= 1) return [items];
  const k1 = Math.floor(k / 2), k2 = k - k1, lat0 = items[0].lat * Math.PI / 180;
  const P = items.map(c => [c.lon * Math.cos(lat0) * 111320, c.lat * 110540, c]);
  const W = items.reduce((s, c) => s + c.campanelli, 0);
  let mx = 0, my = 0; for (const [x, y, c] of P) { mx += x * c.campanelli; my += y * c.campanelli; } mx /= W; my /= W;
  let sxx = 0, syy = 0, sxy = 0; for (const [x, y, c] of P) { const dx = x - mx, dy = y - my; sxx += c.campanelli * dx * dx; syy += c.campanelli * dy * dy; sxy += c.campanelli * dx * dy; }
  const th = .5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(th), uy = Math.sin(th);
  P.sort((a, b) => (a[0] * ux + a[1] * uy) - (b[0] * ux + b[1] * uy));
  const target = W * k1 / k; let acc = 0, cut = 1, best = Infinity;
  for (let i = 0; i < P.length - 1; i++) { acc += P[i][2].campanelli; const d = Math.abs(acc - target); if (d < best) { best = d; cut = i + 1; } }
  return balancedSplit(P.slice(0, cut).map(p => p[2]), k1).concat(balancedSplit(P.slice(cut).map(p => p[2]), k2));
}
async function civiciInPoly(poly) {
  const lats = poly.map(p => p[0]), lons = poly.map(p => p[1]);
  const cs = await fetchAll(bboxQuery(Math.min(...lats), Math.min(...lons), Math.max(...lats), Math.max(...lons)));
  for (const c of cs) civ.set(c.id, c);
  return cs.filter(c => pip(c.lat, c.lon, poly));
}
async function assegna(terId, ids) {
  for (let i = 0; i < ids.length; i += 5000) await rpc('assegna_civici', { p_territorio: terId, p_civici: ids.slice(i, i + 5000) });
  for (const id of ids) { const c = civ.get(id); if (c) c.territorio_id = terId; }
}
async function nuovoTerritorio(poligono, nome) {
  const colore = COLORS[ter.size % COLORS.length];
  const { data, error } = await sb.from('territori').insert({ nome: nome || 'Nuovo territorio', colore, poligono }).select().single();
  if (error) throw error;
  if (!nome) { const n = `Territorio ${data.id}`; await sb.from('territori').update({ nome: n }).eq('id', data.id); data.nome = n; }
  ter.set(data.id, data); return data;
}

// ---------------- modalità disegno ----------------
let drawMode = null, verts = [], tmp = null;
function stopDraw() {
  drawMode = null; verts = []; if (tmp) { map.removeLayer(tmp); tmp = null; }
  $('drawBar').classList.add('hidden');
  $('bClose').disabled = true; map.doubleClickZoom.enable(); map.getContainer().style.cursor = '';
}
function startDraw(mode) {
  if (iso) fineIso(); if (edit) fineModifica();
  if (drawMode) stopDraw();
  drawMode = mode; verts = [];
  $('drawTxt').textContent = mode === 'ter' ? 'Tocca la mappa per segnare il confine' : "Segna il contorno dell'area da dividere";
  $('drawBar').classList.remove('hidden');
  map.doubleClickZoom.disable(); map.getContainer().style.cursor = 'crosshair';
  if (matchMedia('(max-width:800px)').matches) window.scrollTo({ top: 0, behavior: 'smooth' });
}
$('bCancel').onclick = () => iso ? fineIso() : edit ? fineModifica() : stopDraw();
$('bDraw').onclick = () => { if (serveRete()) startDraw('ter'); };
$('bArea').onclick = () => { if (serveRete()) startDraw('area'); };
$('bAreaK').onclick = () => { if (serveRete()) startDraw('areaK'); };
$('bClose').onclick = () => iso ? salvaIso() : edit ? salvaModifica() : finishDraw();
document.addEventListener('keydown', e => { if (e.key === 'Escape' && drawMode) stopDraw(); });
function onMapClick(e) {
  if (!drawMode) return;
  verts.push([e.latlng.lat, e.latlng.lng]);
  if (tmp) map.removeLayer(tmp);
  tmp = L.polygon(verts, { color: '#ff6a3d', weight: 3, dashArray: '6 6', fillOpacity: .1 }).addTo(map);
  $('bClose').disabled = verts.length < 3;
  $('drawTxt').textContent = verts.length < 3 ? `Punti: ${verts.length} — ne servono almeno 3` : `Punti: ${verts.length} — premi Chiudi quando hai finito`;
}
async function finishDraw() {
  if (verts.length < 3) { msg('Servono almeno 3 vertici.', true); return; }
  const poly = verts.slice(), mode = drawMode; stopDraw();
  try {
    msg('Elaboro…');
    const dentro = await civiciInPoly(poly);
    if (mode === 'ter') {
      const t = await nuovoTerritorio(poly);
      await assegna(t.id, dentro.map(c => c.id));
      await loadRiepilogo(); await apriTerritorio(t.id); msg(`${t.nome}: ${dentro.length} civici.`); return;
    }
    if (mode === 'area') { await dividiPerIsolati(dentro); return; }
    const k = Math.max(1, Math.min(200, parseInt($('nK').value) || 1)), scope = $('scope').value;
    const items = dentro.filter(c => c.campanelli > 0 && !c.non_visitare && (scope === 'all' || !c.territorio_id));
    const nvArea = dentro.filter(c => c.non_visitare && (scope === 'all' || !c.territorio_id));
    if (items.length < k) { msg(`Nell'area ci sono solo ${items.length} civici utilizzabili.`, true); return; }
    const vecchi = new Set(items.concat(nvArea).map(c => c.territorio_id).filter(Boolean));
    const parts = balancedSplit(items, k);
    // i civici "non visitare" vanno nel territorio del civico più vicino (non pesano sul bilanciamento)
    const extra = parts.map(() => []);
    for (const c of nvArea) { let best = 0, bd = Infinity; parts.forEach((p, i) => { for (const q of p) { const d = (q.lat - c.lat) ** 2 + (q.lon - c.lon) ** 2; if (d < bd) { bd = d; best = i; } } }); extra[best].push(c); }
    for (const [i, p] of parts.entries()) { const tutti = p.concat(extra[i]); const t = await nuovoTerritorio(hull(tutti.map(c => [c.lat, c.lon]))); await assegna(t.id, tutti.map(c => c.id)); }
    await loadRiepilogo();
    let eliminati = 0;
    for (const id of vecchi) if (!riep.has(id)) { const { error } = await sb.from('territori').delete().eq('id', id); if (!error) { ter.delete(id); eliminati++; } }
    selTer = null; renderAll(); mostraTab('tTer');
    msg(`Creati ${parts.length} territori${eliminati ? `, eliminati ${eliminati} rimasti vuoti` : ''}.`);
  } catch (x) { fail(x); }
}

// ---------------- civici senza territorio nella zona di lavoro ----------------
// Zona di lavoro = l'inviluppo convesso di tutti i territori: dentro, ogni civico dovrebbe avere un territorio.
let scoperti = [], gAlert = null, tScop;
function controllaScoperti() { clearTimeout(tScop); tScop = setTimeout(() => calcolaScoperti().catch(e => { if (!erroreRete(e)) console.error(e); }), 600); }
async function calcolaScoperti() {
  if (!admin || !navigator.onLine) return;
  const pts = [...ter.values()].flatMap(t => t.poligono);
  if (pts.length < 3) { scoperti = []; renderAlert(); return; }
  const zona = CONFINE || hull(pts); // con il confine della congregazione si controlla solo dentro
  const la = zona.map(p => p[0]), lo = zona.map(p => p[1]);
  const cs = await fetchAll(() => sb.from('civici').select('*').is('territorio_id', null)
    .gte('lat', Math.min(...la)).lte('lat', Math.max(...la)).gte('lon', Math.min(...lo)).lte('lon', Math.max(...lo)).order('id'));
  for (const c of cs) civ.set(c.id, applicaCoda(c));
  scoperti = cs.filter(c => !c.non_visitare && pip(c.lat, c.lon, zona));
  renderAlert();
}
function renderAlert() {
  const n = scoperti.length;
  $('alertBox').classList.toggle('hidden', !n);
  if (n) $('alertTxt').innerHTML = `<b>${n} civic${n === 1 ? 'o' : 'i'} senza territorio</b> ${CONFINE ? 'dentro il confine' : 'nella zona dei territori'}`;
  if (gAlert) { map.removeLayer(gAlert); gAlert = null; }
}
$('bAlertShow').onclick = () => {
  if (!scoperti.length) return;
  if (gAlert) map.removeLayer(gAlert);
  gAlert = L.featureGroup(scoperti.map(c => L.circleMarker([c.lat, c.lon], { radius: 13, color: '#d13b3b', weight: 3, fill: false, className: 'pulse' })
    .bindTooltip(`${esc(c.via)} ${esc(c.numero)} — senza territorio`))).addTo(map);
  inquadra(gAlert.getBounds(), { padding: [60, 60], maxZoom: 18 });
  if (matchMedia('(max-width:800px)').matches) window.scrollTo({ top: 0, behavior: 'smooth' });
};
function distPoligono(c, poly) { // distanza approssimata (gradi corretti) dal bordo del poligono
  if (pip(c.lat, c.lon, poly)) return 0;
  const k = Math.cos(c.lat * Math.PI / 180); let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ax = a[1] * k, ay = a[0], bx = b[1] * k, by = b[0], px = c.lon * k, py = c.lat;
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
    best = Math.min(best, (ax + t * dx - px) ** 2 + (ay + t * dy - py) ** 2);
  }
  return best;
}
$('bAlertFix').onclick = async () => {
  if (!scoperti.length || !serveRete()) return;
  if (!confirm(`Assegnare ${scoperti.length} civici al territorio più vicino?`)) return;
  try {
    const gruppi = new Map();
    for (const c of scoperti) {
      let best = null, bd = Infinity;
      for (const t of ter.values()) { const d = distPoligono(c, t.poligono); if (d < bd) { bd = d; best = t.id; } }
      if (!gruppi.has(best)) gruppi.set(best, []); gruppi.get(best).push(c.id);
    }
    for (const [id, ids] of gruppi) await assegna(id, ids);
    const n = scoperti.length; scoperti = [];
    await loadRiepilogo(); renderAll(); renderAlert();
    msg(`${n} civici assegnati al territorio più vicino ✓`);
  } catch (x) { fail(x); }
};

// ---------------- modifica dei confini ----------------
let edit = null; // { t, pts, poly, maniglie }
const vIcon = L.divIcon({ className: 'vh', iconSize: [20, 20] });
const mIcon = L.divIcon({ className: 'mh', iconSize: [14, 14] });
$('bEdit').onclick = () => {
  if (iso) fineIso();
  const t = ter.get(selTer); if (!t || !serveRete()) return;
  if (drawMode) stopDraw();
  edit = { t, pts: t.poligono.map(p => [p[0], p[1]]), poly: null, maniglie: L.layerGroup().addTo(map) };
  edit.poly = L.polygon(edit.pts, { color: '#ff6a3d', weight: 3, dashArray: '6 6', fillOpacity: .12, interactive: false }).addTo(map);
  $('drawTxt').textContent = 'Trascina i punti · tocca un punto per toglierlo · trascina i punti piccoli per aggiungerne';
  $('bClose').textContent = 'Salva'; $('bClose').disabled = false;
  $('drawBar').classList.remove('hidden');
  inquadra(edit.poly.getBounds(), { padding: [60, 60] });
  if (matchMedia('(max-width:800px)').matches) window.scrollTo({ top: 0, behavior: 'smooth' });
  disegnaManiglie();
};
function disegnaManiglie() {
  const e = edit; e.maniglie.clearLayers(); e.poly.setLatLngs(e.pts);
  e.pts.forEach((p, i) => {
    const m = L.marker(p, { icon: vIcon, draggable: true, keyboard: false }).addTo(e.maniglie);
    m.on('drag', ev => { const ll = ev.target.getLatLng(); e.pts[i] = [ll.lat, ll.lng]; e.poly.setLatLngs(e.pts); });
    m.on('dragend', disegnaManiglie);
    m.on('click', () => { if (e.pts.length > 3) { e.pts.splice(i, 1); disegnaManiglie(); } else msg('Servono almeno 3 punti.', true); });
    const q = e.pts[(i + 1) % e.pts.length], mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const h = L.marker(mid, { icon: mIcon, draggable: true, keyboard: false }).addTo(e.maniglie);
    h.on('dragstart', () => { e.pts.splice(i + 1, 0, mid); });
    h.on('drag', ev => { const ll = ev.target.getLatLng(); e.pts[i + 1] = [ll.lat, ll.lng]; e.poly.setLatLngs(e.pts); });
    h.on('dragend', disegnaManiglie);
    h.on('click', () => { e.pts.splice(i + 1, 0, mid); disegnaManiglie(); });
  });
}
function fineModifica() {
  if (!edit) return;
  map.removeLayer(edit.poly); map.removeLayer(edit.maniglie); edit = null;
  $('drawBar').classList.add('hidden'); $('bClose').textContent = 'Chiudi';
}
async function salvaModifica() {
  if (!edit || !serveRete()) return;
  const t = edit.t, nuovo = edit.pts.slice(), vecchio = t.poligono;
  try {
    msg('Salvo i nuovi confini…');
    const { error } = await sb.from('territori').update({ poligono: nuovo }).eq('id', t.id); if (error) throw error;
    t.poligono = nuovo;
    // civici della zona (vecchio + nuovo confine)
    const tutti = vecchio.concat(nuovo), la = tutti.map(p => p[0]), lo = tutti.map(p => p[1]);
    const cs = await fetchAll(bboxQuery(Math.min(...la), Math.min(...lo), Math.max(...la), Math.max(...lo)));
    for (const c of cs) civ.set(c.id, c);
    const entrano = cs.filter(c => c.territorio_id !== t.id && pip(c.lat, c.lon, nuovo));
    const escono = cs.filter(c => c.territorio_id === t.id && !pip(c.lat, c.lon, nuovo));
    if (entrano.length) await assegna(t.id, entrano.map(c => c.id));
    const dest = new Map(); // i civici che escono vanno al territorio vicino che li contiene, altrimenti restano liberi
    for (const c of escono) { const altro = [...ter.values()].find(x => x.id !== t.id && pip(c.lat, c.lon, x.poligono)); const k = altro ? altro.id : null; if (!dest.has(k)) dest.set(k, []); dest.get(k).push(c.id); }
    for (const [k, ids] of dest) await assegna(k, ids);
    fineModifica(); await loadRiepilogo(); renderAll(); salvaCopia();
    msg(`Confini salvati · ${entrano.length} civici entrati, ${escono.length} usciti ✓`);
  } catch (x) { fail(x); }
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && edit) fineModifica(); });


// ---------------- divisione per isolati (sezioni di censimento Istat) ----------------
// I territori si compongono unendo isolati interi confinanti, finché i campanelli stanno nella forbice.
let SEZ = null;
async function caricaSezioniIstat() {
  if (SEZ) return SEZ;
  const r = await fetch(`dati/sezioni_${CFG.comuneIstat || '039014'}.json`);
  if (!r.ok) throw new Error('dati delle sezioni Istat non trovati');
  const sez = (await r.json()).sezioni;
  const griglia = new Map(), cella = 0.005, k = (a, b) => a + ':' + b;
  for (const z of sez) {
    const pts = z.anelli.flat();
    z.bb = [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
    for (let i = Math.floor(z.bb[0] / cella); i <= Math.floor(z.bb[2] / cella); i++)
      for (let j = Math.floor(z.bb[1] / cella); j <= Math.floor(z.bb[3] / cella); j++) { const kk = k(i, j); if (!griglia.has(kk)) griglia.set(kk, []); griglia.get(kk).push(z); }
  }
  SEZ = { sez, trova: (lat, lon) => (griglia.get(k(Math.floor(lat / cella), Math.floor(lon / cella))) || []).find(z => pipAnelli(lat, lon, z.anelli)) };
  return SEZ;
}
function pipAnelli(lat, lon, anelli) { let ins = false; for (const r of anelli) if (pip(lat, lon, r)) ins = !ins; return ins; }
const pesoCiv = c => c.non_visitare ? 0 : c.campanelli;
const metri = (a, b) => Math.hypot((a.lat - b.lat) * 110540, (a.lon - b.lon) * 111320 * Math.cos(a.lat * Math.PI / 180));
const baricentro = cs => ({ lat: cs.reduce((s, c) => s + c.lat, 0) / cs.length, lon: cs.reduce((s, c) => s + c.lon, 0) / cs.length });
const numeroInt = n => parseInt(String(n)) || 0;

// parte di un anello [[lat,lon]] compresa nella fascia da <= proiezione <= a (Sutherland–Hodgman su due semipiani)
function tagliaFetta(r, f) {
  const pr = p => (p[1] - f.c0.lon) * f.kx * f.ax + (p[0] - f.c0.lat) * f.ky * f.ay;
  const taglia = (pts, dentro, lim) => {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length], vp = pr(p), vq = pr(q), ip = dentro(vp), iq = dentro(vq);
      if (ip) out.push(p);
      if (ip !== iq) { const t = (lim - vp) / (vq - vp); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    }
    return out;
  };
  let pts = r.slice(0, -1);
  pts = taglia(pts, v => v >= f.da, f.da);
  pts = taglia(pts, v => v <= f.a, f.a);
  return pts.length >= 3 ? pts.concat([pts[0]]) : [];
}

// unione di sezioni confinanti: si tengono solo i lati non condivisi e si richiudono in anelli.
// I lati vengono prima spezzati nei vertici degli altri anelli che ci cadono sopra (fette di isolati divisi).
function unisciSezioni(sezs) {
  const key = p => p[0].toFixed(6) + ',' + p[1].toFixed(6);
  const vert = new Map();
  for (const z of sezs) for (const r of z.anelli) for (const p of r) vert.set(key(p), p);
  const vs = [...vert.values()];
  const spezza = (p, q) => {
    const dx = q[0] - p[0], dy = q[1] - p[1], l2 = dx * dx + dy * dy; if (!l2) return [p, q];
    const mezzo = [];
    for (const v of vs) {
      const t = ((v[0] - p[0]) * dx + (v[1] - p[1]) * dy) / l2; if (t <= 1e-9 || t >= 1 - 1e-9) continue;
      const ex = p[0] + dx * t - v[0], ey = p[1] + dy * t - v[1];
      if (ex * ex + ey * ey < 1e-14) mezzo.push([t, v]);
    }
    return [p, ...mezzo.sort((a, b) => a[0] - b[0]).map(x => x[1]), q];
  };
  const lati = new Map();
  for (const z of sezs) for (const r0 of z.anelli) for (let i0 = 0; i0 < r0.length - 1; i0++) { const r = spezza(r0[i0], r0[i0 + 1]); for (let i = 0; i < r.length - 1; i++) {
    const a = key(r[i]), b = key(r[i + 1]); if (a === b) continue;
    const kk = a < b ? a + '|' + b : b + '|' + a;
    if (lati.has(kk)) lati.delete(kk); else lati.set(kk, [r[i], r[i + 1]]);
  } }
  const da = new Map();
  for (const [a, b] of lati.values()) { const ka = key(a); if (!da.has(ka)) da.set(ka, []); da.get(ka).push(b); }
  const anelli = [];
  for (const [kInizio, lista] of da) while (lista.length) {
    const anello = [kInizio.split(',').map(Number)]; let cur = lista.pop(), guard = 0;
    while (key(cur) !== kInizio && guard++ < 100000) { anello.push(cur); const nx = da.get(key(cur)); if (!nx || !nx.length) break; cur = nx.pop(); }
    if (anello.length >= 3) anelli.push(anello);
  }
  const area = r => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[1] * q[0] - q[1] * p[0]; }, 0));
  anelli.sort((a, b) => area(b) - area(a));
  if (!anelli.length) return null;
  // i buchi (isolati di altri territori racchiusi dentro) si collegano all'anello esterno con un taglio
  // di larghezza zero: il confine resta un anello unico e chi sta nel buco resta fuori
  let esterno = anelli[0];
  for (const b of anelli.slice(1)) {
    if (!pip(b[0][0], b[0][1], esterno)) continue;
    let best = [0, 0], bd = Infinity;
    for (let i = 0; i < esterno.length; i++) for (let j = 0; j < b.length; j++) {
      const d = (esterno[i][0] - b[j][0]) ** 2 + (esterno[i][1] - b[j][1]) ** 2; if (d < bd) { bd = d; best = [i, j]; }
    }
    const [i, j] = best;
    esterno = [...esterno.slice(0, i + 1), ...b.slice(j), ...b.slice(0, j + 1), ...esterno.slice(i)];
  }
  return esterno;
}

async function dividiPerIsolati(dentro) {
  const lo = Math.max(1, parseInt($('nMin').value) || 50), hi = Math.max(lo + 1, parseInt($('nMax').value) || 80), obiettivo = (lo + hi) / 2;
  const scope = $('scope').value;
  const civs = dentro.filter(c => scope === 'all' || !c.territorio_id);
  if (!civs.length) { msg("Nell'area non ci sono civici da dividere.", true); return; }
  msg('Carico gli isolati…');
  const { trova } = await caricaSezioniIstat();

  // 1) civici -> sezione (isolato)
  const perSez = new Map(), sfusi = [];
  for (const c of civs) { const z = trova(c.lat, c.lon); if (z) { if (!perSez.has(z.id)) perSez.set(z.id, { z, cs: [] }); perSez.get(z.id).cs.push(c); } else sfusi.push(c); }
  for (const c of sfusi) { // civici fuori dalle sezioni: alla sezione con il civico più vicino
    let best = null, bd = Infinity;
    for (const g of perSez.values()) for (const q of g.cs) { const d = metri(c, q); if (d < bd) { bd = d; best = g; } }
    if (best) best.cs.push(c); else perSez.set('sfuso-' + c.id, { z: null, cs: [c] });
  }

  // 2) unità: isolato intero, oppure fette se l'isolato supera il massimo
  const unita = [];
  for (const g of perSez.values()) {
    const w = g.cs.reduce((s, c) => s + pesoCiv(c), 0);
    if (w <= hi || g.cs.length < 2) { unita.push({ sez: g.z, cs: g.cs, w, intera: true }); continue; }
    // isolato troppo grande: fette parallele lungo il lato lungo, così ogni pezzo è una striscia unica
    const c0 = baricentro(g.cs), kx = 111320 * Math.cos(c0.lat * Math.PI / 180), ky = 110540;
    const P = g.cs.map(c => [(c.lon - c0.lon) * kx, (c.lat - c0.lat) * ky]);
    let sxx = 0, syy = 0, sxy = 0; for (const [x, y] of P) { sxx += x * x; syy += y * y; sxy += x * y; }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy), ax = Math.cos(ang), ay = Math.sin(ang);
    const ord = g.cs.map((c, i) => ({ c, t: P[i][0] * ax + P[i][1] * ay })).sort((p, q) => p.t - q.t).map(p => p.c);
    let pezzo = [], pw = 0, fatti = 0, nch = 0;
    const proj = c => (c.lon - c0.lon) * kx * ax + (c.lat - c0.lat) * ky * ay, fette = [];
    const chiudi = () => { if (pezzo.length) { const u = { sez: g.z, cs: pezzo, w: pw, intera: false }; unita.push(u); fette.push(u); } fatti += pw; pezzo = []; pw = 0; };
    for (const c of ord) { if (pw + pesoCiv(c) > obiettivo && pw >= lo) { chiudi(); nch++; } pezzo.push(c); pw += pesoCiv(c); }
    chiudi();
    // confini tra le fette: a metà tra l'ultimo civico di una e il primo della successiva
    for (let i = 0; i < fette.length; i++) {
      const da = i ? (Math.max(...fette[i - 1].cs.map(proj)) + Math.min(...fette[i].cs.map(proj))) / 2 : -1e9;
      const a = i < fette.length - 1 ? (Math.max(...fette[i].cs.map(proj)) + Math.min(...fette[i + 1].cs.map(proj))) / 2 : 1e9;
      fette[i].fetta = { c0, kx, ky, ax, ay, da, a, n: i };
    }
  }
  unita.forEach((u, i) => { u.i = i; u.c = baricentro(u.cs); u.vicini = new Set(); });

  // 3) vicini: isolati interi che condividono un lato (non basta un vertice: due isolati che si toccano
  //    solo in un angolo non formano un territorio unico); i pezzi di un isolato diviso confinano solo con
  //    la fetta accanto dello stesso isolato e le unità confinanti per almeno 2 m di bordo
  const kp = p => p[0].toFixed(6) + ',' + p[1].toFixed(6);
  const perLato = new Map(), sezVicine = new Map();
  for (const u of unita) if (u.sez && !sezVicine.has(u.sez.id)) {
    sezVicine.set(u.sez.id, new Map()); // id isolato vicino -> lati in comune
    for (const r of u.sez.anelli) for (let i = 0; i < r.length - 1; i++) {
      const a = kp(r[i]), b = kp(r[i + 1]); if (a === b) continue;
      const k = a < b ? a + '|' + b : b + '|' + a;
      if (!perLato.has(k)) perLato.set(k, { seg: [r[i], r[i + 1]], ids: new Set() }); perLato.get(k).ids.add(u.sez.id);
    }
  }
  for (const { seg, ids } of perLato.values()) for (const a of ids) for (const b of ids) if (a !== b) {
    const m = sezVicine.get(a); if (!m.has(b)) m.set(b, []); m.get(b).push(seg);
  }
  // tratto [t0,t1] del lato p→q che cade nella fetta f (tutto il lato se l'isolato è intero)
  const nellaFetta = (p, q, f, t0, t1) => {
    if (!f) return [t0, t1];
    const pr = x => (x[1] - f.c0.lon) * f.kx * f.ax + (x[0] - f.c0.lat) * f.ky * f.ay, vp = pr(p), vq = pr(q);
    if (Math.abs(vq - vp) < 1e-9) return vp >= f.da && vp <= f.a ? [t0, t1] : [1, 0];
    let a = (f.da - vp) / (vq - vp), b = (f.a - vp) / (vq - vp); if (a > b) [a, b] = [b, a];
    return [Math.max(t0, a), Math.min(t1, b)];
  };
  const confinano = (u, v) => (sezVicine.get(u.sez.id).get(v.sez.id) || []).some(([p, q]) => {
    let [t0, t1] = nellaFetta(p, q, u.fetta, 0, 1); [t0, t1] = nellaFetta(p, q, v.fetta, t0, t1);
    return (t1 - t0) * metri({ lat: p[0], lon: p[1] }, { lat: q[0], lon: q[1] }) > 2; // almeno 2 m di confine in comune
  });
  const perSezU = new Map();
  for (const u of unita) if (u.sez) { if (!perSezU.has(u.sez.id)) perSezU.set(u.sez.id, []); perSezU.get(u.sez.id).push(u); }
  for (const u of unita) {
    if (!u.sez) continue;
    for (const v of perSezU.get(u.sez.id)) if (v !== u && Math.abs(u.fetta.n - v.fetta.n) === 1) u.vicini.add(v.i); // fette accanto
    for (const id of sezVicine.get(u.sez.id).keys()) for (const v of perSezU.get(id) || [])
      if (!u.vicini.has(v.i) && confinano(u, v)) { u.vicini.add(v.i); v.vicini.add(u.i); }
  }
  const gruppo = (start, ok) => { const vis = new Set([start]), st = [start]; while (st.length) { const x = st.pop(); for (const y of unita[x].vicini) if (ok(y) && !vis.has(y)) { vis.add(y); st.push(y); } } return vis; };
  for (;;) { // rende il grafo connesso collegando le componenti più vicine
    const comp = gruppo(0, () => true); if (comp.size === unita.length) break;
    let best = null, bd = Infinity;
    for (const a of comp) for (const u of unita) if (!comp.has(u.i)) { const d = metri(unita[a].c, u.c); if (d < bd) { bd = d; best = [a, u.i]; } }
    unita[best[0]].vicini.add(best[1]); unita[best[1]].vicini.add(best[0]);
  }

  // 4) crescita: si parte dai bordi e si aggiungono isolati vicini fino all'obiettivo
  const di = new Array(unita.length).fill(-1), terr = [];
  const centro = baricentro(unita.map(u => u.c));
  const liberiVicini = u => [...u.vicini].filter(j => di[j] < 0).length;
  while (di.includes(-1)) {
    const liberi = unita.filter(u => di[u.i] < 0);
    const seme = liberi.sort((a, b) => liberiVicini(a) - liberiVicini(b) || metri(b.c, centro) - metri(a.c, centro))[0];
    const T = { u: [seme.i], w: seme.w }; di[seme.i] = terr.length; terr.push(T);
    while (T.w < obiettivo) {
      const bc = baricentro(T.u.map(i => unita[i].c));
      const cand = [...new Set(T.u.flatMap(i => [...unita[i].vicini]))].filter(j => di[j] < 0 && T.w + unita[j].w <= hi);
      if (!cand.length) break;
      const j = cand.sort((a, b) => metri(unita[a].c, bc) - metri(unita[b].c, bc))[0];
      T.u.push(j); T.w += unita[j].w; di[j] = di[seme.i];
    }
  }

  // 5) sistemazione dei territori sotto il minimo: unione, prestito di un isolato, o redistribuzione
  const vivi = () => terr.filter(t => t.u.length);
  const confinanti = t => new Set(t.u.flatMap(i => [...unita[i].vicini]).map(j => di[j]).filter(x => x !== terr.indexOf(t)));
  const connesso = (t, senza) => { const resto = t.u.filter(i => i !== senza); if (resto.length <= 1) return true; const set = new Set(resto); return gruppo(resto[0], y => set.has(y)).size === resto.length; };
  const sposta = (i, da, a) => { const x = terr[da], y = terr[a]; x.u = x.u.filter(k => k !== i); x.w -= unita[i].w; y.u.push(i); y.w += unita[i].w; di[i] = a; };
  for (let giro = 0; giro < 30; giro++) {
    let cambiato = false;
    for (const t of vivi().sort((a, b) => a.w - b.w)) {
      if (t.w >= lo || !t.u.length) continue;
      const ti = terr.indexOf(t), vic = [...confinanti(t)].map(x => terr[x]);
      const fondi = vic.filter(x => x.w + t.w <= hi).sort((a, b) => a.w - b.w)[0];
      if (fondi) { for (const i of [...t.u]) sposta(i, ti, terr.indexOf(fondi)); cambiato = true; continue; }
      let preso = false;
      for (const x of vic.sort((a, b) => b.w - a.w)) {
        const xi = terr.indexOf(x);
        const bc = baricentro(t.u.map(i => unita[i].c));
        const bordo = x.u.filter(i => [...unita[i].vicini].some(j => di[j] === ti) && x.w - unita[i].w >= lo && t.w + unita[i].w <= hi && connesso(x, i))
          .sort((a, b) => metri(unita[a].c, bc) - metri(unita[b].c, bc));
        if (bordo.length) { sposta(bordo[0], xi, ti); preso = true; cambiato = true; break; }
      }
      if (preso) continue;
      const ok = t.u.every(i => [...unita[i].vicini].some(j => di[j] !== ti && di[j] >= 0 && terr[di[j]].w + unita[i].w <= hi));
      if (ok && vic.length) { for (const i of [...t.u]) { const j = [...unita[i].vicini].find(j => di[j] !== ti && di[j] >= 0 && terr[di[j]].w + unita[i].w <= hi); if (j != null) sposta(i, ti, di[j]); } cambiato = true; }
    }
    if (!cambiato) break;
  }

  // 5a) rifinitura: si spostano isolati di confine tra territori vicini finché migliora la forbice,
  //     senza mai spezzare un territorio
  const pena = w => w <= 0 ? 0 : Math.max(0, lo - w) * 3 + Math.max(0, w - hi) * 3 + Math.abs(w - obiettivo) * 0.05;
  for (let passo = 0; passo < 4000; passo++) {
    let migliore = null, guad = 1e-9;
    for (const u of unita) {
      const da = di[u.i]; if (da < 0) continue; const A = terr[da];
      const verso = new Set([...u.vicini].map(j => di[j]).filter(x => x >= 0 && x !== da));
      for (const b of verso) {
        const B = terr[b];
        const g = pena(A.w) + pena(B.w) - pena(A.w - u.w) - pena(B.w + u.w);
        if (g > guad && connesso(A, u.i)) { guad = g; migliore = [u.i, da, b]; }
      }
    }
    if (!migliore) break;
    sposta(...migliore);
  }

  // 5b) ogni territorio deve essere un pezzo unico: i pezzi staccati passano al territorio confinante
  for (let giro = 0; giro < 10; giro++) {
    let mosso = false;
    for (const t of vivi()) {
      const ti = terr.indexOf(t), set = new Set(t.u), comps = [];
      const visti = new Set();
      for (const i of t.u) if (!visti.has(i)) { const g = gruppo(i, y => set.has(y)); for (const x of g) visti.add(x); comps.push([...g]); }
      if (comps.length < 2) continue;
      comps.sort((a, b) => b.reduce((s, i) => s + unita[i].w, 0) - a.reduce((s, i) => s + unita[i].w, 0));
      for (const comp of comps.slice(1)) {
        const cw = comp.reduce((s, i) => s + unita[i].w, 0), conta = new Map();
        for (const i of comp) for (const j of unita[i].vicini) if (di[j] >= 0 && di[j] !== ti) conta.set(di[j], (conta.get(di[j]) || 0) + 1);
        const scelte = [...conta.keys()].sort((a, b) => ((terr[a].w + cw > hi) - (terr[b].w + cw > hi)) || (conta.get(b) - conta.get(a)) || (terr[a].w - terr[b].w));
        if (!scelte.length) continue;
        for (const i of comp) sposta(i, ti, scelte[0]);
        mosso = true;
      }
    }
    if (!mosso) break;
  }

  // 6) creazione: nomi in ordine da nord a sud, confini = unione degli isolati interi
  const finali = vivi().sort((a, b) => { const A = baricentro(a.u.map(i => unita[i].c)), B = baricentro(b.u.map(i => unita[i].c)); return (B.lat - A.lat) || (A.lon - B.lon); });
  const vecchi = new Set(civs.map(c => c.territorio_id).filter(Boolean));
  if (scope === 'all') for (const c of civs) c.territorio_id = null;
  let n = Math.max(0, ...[...ter.values()].map(t => (t.nome.match(/^Territorio (\d+)$/) || [0, 0])[1] * 1));
  let dentroForbice = 0;
  msg('Creo i territori…');
  for (const T of finali) {
    const us = T.u.map(i => unita[i]), cs = us.flatMap(u => u.cs);
    const sezTutte = new Map(); for (const u of us) if (u.sez) sezTutte.set(u.sez.id, u.sez);
    // una sezione conta come intera se tutti i suoi pezzi sono in questo territorio
    const intere = [...sezTutte.values()].filter(z => unita.filter(u => u.sez === z).every(u => di[u.i] === di[T.u[0]]));
    // isolati divisi: solo la fetta di questo territorio
    const pezzi = us.filter(u => u.fetta && !intere.includes(u.sez)).map(u => ({ anelli: u.sez.anelli.map(r => tagliaFetta(r, u.fetta)).filter(r => r.length >= 4) }));
    let poligono = intere.length + pezzi.length ? unisciSezioni(intere.concat(pezzi)) : null;
    if (!poligono) poligono = hull(cs.map(c => [c.lat, c.lon]));
    const t = await nuovoTerritorio(poligono, `Territorio ${++n}`);
    await assegna(t.id, cs.map(c => c.id));
    if (T.w >= lo && T.w <= hi) dentroForbice++;
  }
  await loadRiepilogo();
  let eliminati = 0;
  for (const id of vecchi) if (!riep.has(id)) { const { error } = await sb.from('territori').delete().eq('id', id); if (!error) { ter.delete(id); eliminati++; } }
  selTer = null; renderAll(); mostraTab('tTer');
  const fuori = finali.length - dentroForbice;
  msg(`Creati ${finali.length} territori: ${dentroForbice} tra ${lo} e ${hi} campanelli${fuori ? `, ${fuori} fuori forbice (isolati troppo grandi o zone staccate)` : ''}${eliminati ? `, ${eliminati} vecchi eliminati` : ''}.`, false);
}


// ---------------- territori scegliendo gli isolati con un tocco ----------------
let iso = null; // { terId, sel: Set(idSezione), layer }
const sezDi = new Map(); // idCivico -> idSezione (cache)
function sezioneDi(c) { if (!sezDi.has(c.id)) { const z = SEZ && SEZ.trova(c.lat, c.lon); sezDi.set(c.id, z ? z.id : null); } return sezDi.get(c.id); }
function statoSezioni() { // per ogni sezione: campanelli totali e per territorio
  const st = new Map();
  for (const c of civ.values()) {
    const id = sezioneDi(c); if (!id) continue;
    if (!st.has(id)) st.set(id, { w: 0, n: 0, per: new Map() });
    const s = st.get(id), w = pesoCiv(c); s.w += w; s.n++;
    s.per.set(c.territorio_id || 0, (s.per.get(c.territorio_id || 0) || 0) + w + 1e-3);
  }
  for (const s of st.values()) s.prop = [...s.per].sort((a, b) => b[1] - a[1])[0][0] || null; // territorio prevalente
  return st;
}
async function avviaIso(terId) {
  if (!serveRete()) return;
  if (drawMode) stopDraw(); if (edit) fineModifica();
  msg('Carico gli isolati…');
  await caricaSezioniIstat();
  if (terId) inquadra(L.polygon(ter.get(terId).poligono).getBounds(), { padding: [60, 60] });
  else if (map.getZoom() < 16) map.setZoom(16);
  await loadView();
  iso = { terId, sel: new Set(), layer: L.layerGroup().addTo(map) };
  if (terId) { const st = statoSezioni(); for (const [id, s] of st) if (s.prop === terId) iso.sel.add(id); }
  $('bClose').textContent = terId ? 'Salva' : 'Crea';
  $('drawBar').classList.remove('hidden');
  if (matchMedia('(max-width:800px)').matches) window.scrollTo({ top: 0, behavior: 'smooth' });
  disegnaIso(); msg('Tocca gli isolati da includere o togliere.');
}
function disegnaIso() {
  if (!iso) return;
  iso.layer.clearLayers();
  const b = map.getBounds().pad(.3), st = statoSezioni();
  for (const z of SEZ.sez) {
    if (z.bb[2] < b.getSouth() || z.bb[0] > b.getNorth() || z.bb[3] < b.getWest() || z.bb[1] > b.getEast()) continue;
    const s = st.get(z.id); if (!s && !iso.sel.has(z.id)) continue; // isolati senza civici: non servono
    const sel = iso.sel.has(z.id), altro = s && s.prop && s.prop !== iso.terId ? ter.get(s.prop) : null;
    L.polygon(z.anelli, sel
      ? { color: '#ff6a3d', weight: 3, fillColor: '#ff6a3d', fillOpacity: .35, className: 'sez-tap' }
      : { color: altro ? altro.colore : '#51636a', weight: 1.5, dashArray: altro ? null : '4 4', fillColor: altro ? altro.colore : '#ffffff', fillOpacity: altro ? .12 : .05, className: 'sez-tap' })
      .bindTooltip(`${s ? s.w : 0} campanelli${altro ? ' · ' + esc(altro.nome) : ''}`, { sticky: true })
      .on('click', () => { iso.sel.has(z.id) ? iso.sel.delete(z.id) : iso.sel.add(z.id); disegnaIso(); })
      .addTo(iso.layer);
  }
  const tot = [...iso.sel].reduce((x, id) => x + (st.get(id)?.w || 0), 0);
  const lo = parseInt($('nMin').value) || 50, hi = parseInt($('nMax').value) || 80;
  $('drawTxt').textContent = `${iso.sel.size} isolat${iso.sel.size === 1 ? 'o' : 'i'} · ${tot} campanelli (obiettivo ${lo}–${hi})`;
  $('drawTxt').className = !iso.sel.size ? '' : tot >= lo && tot <= hi ? 'ok' : 'ko';
  $('bClose').disabled = !iso.sel.size;
}
function toccaIsolato(lat, lon) { const z = SEZ.trova(lat, lon); if (!z) return; iso.sel.has(z.id) ? iso.sel.delete(z.id) : iso.sel.add(z.id); disegnaIso(); }
function fineIso() {
  if (!iso) return;
  map.removeLayer(iso.layer); iso = null;
  $('drawBar').classList.add('hidden'); $('bClose').textContent = 'Chiudi'; $('drawTxt').className = '';
}
async function civiciDelleSezioni(sezs) {
  const pts = sezs.flatMap(z => z.anelli.flat()), la = pts.map(p => p[0]), lo = pts.map(p => p[1]);
  const cs = await fetchAll(bboxQuery(Math.min(...la), Math.min(...lo), Math.max(...la), Math.max(...lo)));
  for (const c of cs) civ.set(c.id, applicaCoda(c));
  const ids = new Set(sezs.map(z => z.id));
  return cs.filter(c => ids.has(sezioneDi(c)));
}
async function ricalcolaPoligono(terId) { // dopo aver ceduto isolati: confine = isolati dove il territorio prevale
  const cs = await fetchAll(() => sb.from('civici').select('*').eq('territorio_id', terId).order('id'));
  if (!cs.length) { await sb.from('territori').delete().eq('id', terId); ter.delete(terId); return 'eliminato'; }
  for (const c of cs) civ.set(c.id, applicaCoda(c));
  const idSez = [...new Set(cs.map(sezioneDi).filter(Boolean))];
  const sezs = SEZ.sez.filter(z => idSez.includes(z.id));
  await civiciDelleSezioni(sezs); // carica anche gli altri civici di quegli isolati
  const st = statoSezioni();
  const mie = sezs.filter(z => st.get(z.id)?.prop === terId);
  const poligono = (mie.length && unisciSezioni(mie)) || hull(cs.map(c => [c.lat, c.lon]));
  const { error } = await sb.from('territori').update({ poligono }).eq('id', terId); if (error) throw error;
  ter.get(terId).poligono = poligono; return 'aggiornato';
}
async function salvaIso() {
  if (!iso || !iso.sel.size || !serveRete()) return;
  const { terId } = iso, sezs = SEZ.sez.filter(z => iso.sel.has(z.id));
  try {
    msg('Salvo…');
    const poligono = unisciSezioni(sezs);
    const dentro = await civiciDelleSezioni(sezs);
    let t;
    if (terId) {
      t = ter.get(terId);
      const { error } = await sb.from('territori').update({ poligono: poligono || t.poligono }).eq('id', t.id); if (error) throw error;
      if (poligono) t.poligono = poligono;
    } else t = await nuovoTerritorio(poligono || hull(dentro.map(c => [c.lat, c.lon])));
    const cedenti = new Set(dentro.map(c => c.territorio_id).filter(x => x && x !== t.id));
    await assegna(t.id, dentro.map(c => c.id));
    let usciti = 0;
    if (terId) { // civici del territorio rimasti fuori dagli isolati scelti
      const miei = await fetchAll(() => sb.from('civici').select('*').eq('territorio_id', t.id).order('id'));
      const fuori = miei.filter(c => !iso.sel.has(sezioneDi(c)));
      const dest = new Map();
      for (const c of fuori) { const altro = [...ter.values()].find(x => x.id !== t.id && pip(c.lat, c.lon, x.poligono)); const k = altro ? altro.id : null; if (!dest.has(k)) dest.set(k, []); dest.get(k).push(c.id); if (k) cedenti.add(k); }
      for (const [k, ids] of dest) await assegna(k, ids);
      usciti = fuori.length;
    }
    let eliminati = 0;
    for (const id of cedenti) if (ter.has(id) && (await ricalcolaPoligono(id)) === 'eliminato') eliminati++;
    fineIso(); await loadRiepilogo(); await apriTerritorio(t.id);
    const r = riep.get(t.id) || { c: 0 };
    msg(`${t.nome}: ${sezs.length} isolati, ${r.c} campanelli${usciti ? `, ${usciti} civici usciti` : ''}${cedenti.size ? ` · aggiornati ${cedenti.size - eliminati} territori vicini` : ''}${eliminati ? `, ${eliminati} rimasti vuoti ed eliminati` : ''} ✓`);
  } catch (x) { fail(x); }
}
$('bIso').onclick = () => avviaIso(null).catch(fail);
$('bIsoEdit').onclick = () => { if (selTer) avviaIso(selTer).catch(fail); };
document.addEventListener('keydown', e => { if (e.key === 'Escape' && iso) fineIso(); });


// ---------------- registro delle uscite ----------------
let uscite = [], usciteOk = true; // usciteOk=false: manca la tabella (aggiornamento 4 non eseguito)
async function caricaUscite() {
  try { uscite = await fetchAll(() => sb.from('assegnazioni').select('*').order('uscita', { ascending: false })); usciteOk = true; }
  catch (e) { if (erroreRete(e)) throw e; uscite = []; usciteOk = false; }
}
const oggiISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const giorni = (a, b) => Math.round((Date.parse(b || oggiISO()) - Date.parse(a)) / 864e5);
const dataIt = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('it', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
const durataTxt = g => g < 1 ? 'meno di un giorno' : g < 60 ? `${g} giorni` : `${Math.round(g / 30.4)} mesi`;
const usciteDi = id => uscite.filter(u => u.territorio_id === id).sort((a, b) => b.uscita.localeCompare(a.uscita));
function statoTerritorio(id) {
  const us = usciteDi(id), aperta = us.find(u => !u.rientro);
  const ultimoRientro = us.filter(u => u.rientro).map(u => u.rientro).sort().pop() || null;
  return { us, aperta, ultimoRientro, fermo: aperta ? 0 : ultimoRientro ? giorni(ultimoRientro) : null };
}
function badgeTerritorio(id) {
  if (!admin || !usciteOk) return '';
  const st = statoTerritorio(id);
  if (st.aperta) return `<span class="badge out" title="In uscita">↗ ${esc(st.aperta.persona)} · ${durataTxt(giorni(st.aperta.uscita))}</span>`;
  if (st.fermo == null) return '<span class="badge mai">mai lavorato</span>';
  return st.fermo > 365 ? `<span class="badge old">fermo da ${durataTxt(st.fermo)}</span>` : `<span class="badge mai">rientrato ${durataTxt(st.fermo)} fa</span>`;
}
function renderUscite() {
  const box = $('dUscite'); if (!box) return;
  const t = ter.get(selTer); if (!t || !admin) { box.innerHTML = ''; return; }
  if (!usciteOk) { box.innerHTML = '<div class="usc"><h4>Uscite</h4><p class="hint">Per il registro delle uscite esegui una volta <code>supabase/aggiornamento_4.sql</code> in Supabase.</p></div>'; return; }
  const st = statoTerritorio(t.id), nomi = [...new Set(uscite.map(u => u.persona))].sort(natCmp);
  const stato = st.aperta
    ? `<div class="stato fuori">In uscita a <b>${esc(st.aperta.persona)}</b> dal ${dataIt(st.aperta.uscita)} · ${durataTxt(giorni(st.aperta.uscita))}${st.aperta.note ? `<br>📝 ${esc(st.aperta.note)}` : ''}</div>
       ${st.aperta.codice ? `<div class="row"><button class="btn pri" type="button" data-invia="${st.aperta.id}">📤 Invia il link a ${esc(st.aperta.persona)}</button><button class="btn" type="button" data-copia="${st.aperta.id}">Copia link</button></div><p class="hint">Con il link vede solo questo territorio, segna i campanelli e lo riconsegna da solo.</p>` : ''}
       <form id="fRientro"><input type="date" id="dRientro" value="${oggiISO()}" min="${st.aperta.uscita}" max="${oggiISO()}" aria-label="Data di rientro"><input type="text" id="dNoteR" placeholder="Note al rientro (facoltative)" maxlength="300" aria-label="Note al rientro"><button class="btn pri" type="submit">Segna rientro</button></form>`
    : `<div class="stato">Disponibile${st.ultimoRientro ? ` · rientrato il ${dataIt(st.ultimoRientro)} (${durataTxt(st.fermo)} fa)` : ' · mai lavorato'}</div>
       <form id="fUscita"><input type="text" id="dPersona" list="nomiPersone" placeholder="Assegna a… (nome)" required maxlength="60" aria-label="Persona"><datalist id="nomiPersone">${nomi.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
       <input type="date" id="dUscita" value="${oggiISO()}" max="${oggiISO()}" aria-label="Data di uscita"><input type="text" id="dNote" placeholder="Note (facoltative)" maxlength="300" aria-label="Note"><button class="btn pri" type="submit">Assegna</button></form>`;
  const storico = st.us.filter(u => u !== st.aperta).slice(0, 12);
  box.innerHTML = `<div class="usc"><h4>Uscite (${st.us.length})</h4>${stato}${storico.length ? `<ol>${storico.map(u => `<li><div><b>${esc(u.persona)}</b> <span>${dataIt(u.uscita)} → ${dataIt(u.rientro)} · ${durataTxt(giorni(u.uscita, u.rientro))}</span>${u.note ? `<br><span>📝 ${esc(u.note)}</span>` : ''}</div><button class="icon" data-delusc="${u.id}" title="Elimina dal registro" aria-label="Elimina uscita">✕</button></li>`).join('')}</ol>` : ''}</div>`;
  if ($('fUscita')) $('fUscita').onsubmit = async e => {
    e.preventDefault(); if (!serveRete()) return;
    const persona = $('dPersona').value.trim(), data = $('dUscita').value || oggiISO(), note = $('dNote').value.trim() || null; if (!persona) return;
    try { const { data: r, error } = await sb.from('assegnazioni').insert({ territorio_id: t.id, persona, uscita: data, note }).select().single(); if (error) throw error; uscite.unshift(r); renderUscite(); renderTable(); salvaCopia(); msg(`${t.nome} assegnato a ${persona} ✓${r.codice ? ' · ora mandagli il link' : ''}`); }
    catch (x) { fail(x); }
  };
  if ($('fRientro')) $('fRientro').onsubmit = async e => {
    e.preventDefault(); if (!serveRete()) return;
    const data = $('dRientro').value || oggiISO(), nr = $('dNoteR').value.trim();
    const note = nr ? [st.aperta.note, nr].filter(Boolean).join(' · ') : st.aperta.note;
    try { const { error } = await sb.from('assegnazioni').update({ rientro: data, note }).eq('id', st.aperta.id); if (error) throw error; st.aperta.rientro = data; st.aperta.note = note; renderUscite(); renderTable(); salvaCopia(); msg(`${t.nome} rientrato · ${durataTxt(giorni(st.aperta.uscita, data))} ✓`); }
    catch (x) { fail(x); }
  };
}
// ---------------- link personale e riconsegna ----------------
const urlLink = codice => location.origin + location.pathname + '?t=' + encodeURIComponent(codice);
function testoLink(t, a) {
  return `Ciao ${a.persona}, ti è stato assegnato il territorio ${t.nome}. Lo trovi qui, con la mappa e l'elenco dei civici: ${urlLink(a.codice)}\nQuando lo hai finito, apri lo stesso link e tocca "Riconsegna il territorio".`;
}
async function inviaLink(t, a) {
  const testo = testoLink(t, a);
  if (navigator.share) { try { await navigator.share({ title: t.nome, text: testo }); return; } catch (e) { if (e?.name === 'AbortError') return; } }
  window.open('https://wa.me/?text=' + encodeURIComponent(testo), '_blank', 'noopener');
}
async function copiaLink(a) {
  try { await navigator.clipboard.writeText(urlLink(a.codice)); msg('Link copiato ✓'); }
  catch (e) { prompt('Copia il link:', urlLink(a.codice)); }
}
function renderRiconsegna() {
  const box = $('dRiconsegna'); if (!box) return;
  if (!CODICE) { box.innerHTML = ''; return; }
  const a = uscite[0];
  if (!a) { box.innerHTML = ''; return; }
  box.innerHTML = a.rientro
    ? `<div class="usc"><div class="stato">Territorio riconsegnato il ${dataIt(a.rientro)}. Grazie!</div></div>`
    : `<div class="usc"><div class="stato fuori">Assegnato a <b>${esc(a.persona)}</b> dal ${dataIt(a.uscita)} · ${durataTxt(giorni(a.uscita))}</div>
       <form id="fRiconsegna"><input type="text" id="rcNote" placeholder="Note per chi gestisce i territori (facoltative)" maxlength="300" aria-label="Note"><button class="btn pri" type="submit">Riconsegna il territorio</button></form></div>`;
  if ($('fRiconsegna')) $('fRiconsegna').onsubmit = async e => {
    e.preventDefault(); if (!serveRete()) return;
    if (!confirm('Riconsegnare il territorio? Dopo non potrai più modificarlo da questo link.')) return;
    try {
      const d = await rpc('riconsegna_territorio', { p_codice: CODICE, p_note: $('rcNote').value.trim() || null });
      a.rientro = d || oggiISO(); salvaCopia(); renderRiconsegna(); msg('Territorio riconsegnato ✓ Grazie!');
    } catch (x) { fail(/riconsegna_territorio/.test(x?.message || '') ? 'manca l\'aggiornamento 5 del database (vedi README)' : x); }
  };
}

$('dUscite').addEventListener('click', async e => {
  const inv = e.target.closest('[data-invia]'), cop = e.target.closest('[data-copia]');
  if (inv || cop) {
    const a = uscite.find(u => u.id === +(inv || cop).dataset[inv ? 'invia' : 'copia']), t = a && ter.get(a.territorio_id);
    if (a && t) inv ? inviaLink(t, a) : copiaLink(a);
    return;
  }
  const id = +e.target.closest('[data-delusc]')?.dataset.delusc; if (!id || !serveRete()) return;
  if (!confirm('Eliminare questa uscita dal registro?')) return;
  try { const { error } = await sb.from('assegnazioni').delete().eq('id', id); if (error) throw error; uscite = uscite.filter(u => u.id !== id); renderUscite(); renderTable(); salvaCopia(); }
  catch (x) { fail(x); }
});

// ---------------- dashboard statistiche ----------------
let dashOrd = { k: 'n', dir: -1 }, dashRighe = [];
function calcolaStatistiche() {
  const oggi = oggiISO(), annoFa = new Date(Date.parse(oggi) - 365 * 864e5).toISOString().slice(0, 10);
  const righe = [...ter.values()].map(t => {
    const st = statoTerritorio(t.id), r = riep.get(t.id) || { n: 0, c: 0, v: null };
    const chiuse = st.us.filter(u => u.rientro), durate = chiuse.map(u => giorni(u.uscita, u.rientro));
    return {
      id: t.id, nome: t.nome, colore: t.colore, n: st.us.length, n12: st.us.filter(u => u.uscita >= annoFa).length,
      durata: durate.length ? Math.round(durate.reduce((a, b) => a + b, 0) / durate.length) : null,
      ultima: st.us[0]?.uscita || null, rientro: st.ultimoRientro, fermo: st.fermo, aperta: st.aperta,
      camp: r.c, civici: r.n, ver: r.v != null && r.n ? Math.round(r.v / r.n * 100) : null
    };
  });
  const chiuse = uscite.filter(u => u.rientro), durate = chiuse.map(u => giorni(u.uscita, u.rientro)).sort((a, b) => a - b);
  const mesi = []; for (let i = 11; i >= 0; i--) { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i); mesi.push(d.toISOString().slice(0, 7)); }
  const perMese = mesi.map(m => ({ m, usc: uscite.filter(u => u.uscita.startsWith(m)).length, rie: uscite.filter(u => u.rientro && u.rientro.startsWith(m)).length }));
  const fasce = [['< 1 mese', 0, 30], ['1–2 mesi', 31, 61], ['2–3 mesi', 62, 92], ['3–4 mesi', 93, 122], ['4–6 mesi', 123, 183], ['oltre 6 mesi', 184, 1e9]]
    .map(([l, a, b]) => ({ l, n: durate.filter(g => g >= a && g <= b).length }));
  const perPersona = new Map();
  for (const u of uscite) {
    if (!perPersona.has(u.persona)) perPersona.set(u.persona, { nome: u.persona, n: 0, aperte: 0, durate: [], ter: new Set(), ultima: '' });
    const p = perPersona.get(u.persona); p.n++; p.ter.add(u.territorio_id); if (!u.rientro) p.aperte++; else p.durate.push(giorni(u.uscita, u.rientro)); if (u.uscita > p.ultima) p.ultima = u.uscita;
  }
  const n12 = uscite.filter(u => u.uscita >= annoFa).length, chiuse12 = chiuse.filter(u => u.rientro >= annoFa).length;
  return {
    righe, perMese, fasce, persone: [...perPersona.values()],
    kpi: {
      totale: righe.length, fuori: righe.filter(r => r.aperta).length, mai: righe.filter(r => r.fermo == null && !r.aperta).length,
      fermi: righe.filter(r => r.fermo != null && r.fermo > 365).length, n12,
      durataMedia: durate.length ? Math.round(durate.reduce((a, b) => a + b, 0) / durate.length) : null,
      durataMediana: durate.length ? durate[Math.floor(durate.length / 2)] : null,
      copertura: righe.length ? Math.round(righe.filter(r => r.aperta || (r.rientro && r.rientro >= annoFa) || (r.ultima && r.ultima >= annoFa)).length / righe.length * 100) : 0,
      giroMesi: chiuse12 ? Math.round(righe.length / (chiuse12 / 12)) : null,
      lunghe: righe.filter(r => r.aperta && giorni(r.aperta.uscita) > 120),
      camp: righe.reduce((a, r) => a + r.camp, 0)
    }
  };
}
function apriDashboard() {
  if (!usciteOk) { msg('Per le statistiche esegui prima supabase/aggiornamento_4.sql in Supabase.', true); return; }
  const S = calcolaStatistiche(), k = S.kpi;
  dashRighe = S.righe;
  $('dashSub').textContent = `${k.totale} territori · ${uscite.length} uscite registrate · aggiornato ${new Date().toLocaleString('it', { dateStyle: 'short', timeStyle: 'short' })}`;
  const tile = (v, l, n) => `<div class="ktile"><b>${v}</b><span>${l}</span>${n ? `<small>${n}</small>` : ''}</div>`;
  const maxM = Math.max(1, ...S.perMese.map(x => x.usc)), maxF = Math.max(1, ...S.fasce.map(x => x.n));
  const nomeMese = m => new Date(m + '-15').toLocaleDateString('it', { month: 'short' });
  const dispon = S.righe.filter(r => !r.aperta).sort((a, b) => (b.fermo ?? 1e9) - (a.fermo ?? 1e9)).slice(0, 10);
  $('dashBody').innerHTML = `
    <div class="kgrid">
      ${tile(k.fuori, 'in uscita adesso', `${k.totale - k.fuori} disponibili`)}
      ${tile(k.n12, 'uscite negli ultimi 12 mesi')}
      ${tile(k.durataMedia != null ? durataTxt(k.durataMedia) : '—', 'tempo medio con una persona', k.durataMediana != null ? `mediana ${durataTxt(k.durataMediana)}` : 'nessun rientro ancora')}
      ${tile(k.copertura + '%', 'territori lavorati in 12 mesi')}
      ${tile(k.giroMesi != null ? k.giroMesi + ' mesi' : '—', 'per lavorare tutti i territori', 'al ritmo degli ultimi 12 mesi')}
      ${tile(k.mai, 'mai lavorati')}
      ${tile(k.fermi, 'fermi da oltre un anno')}
      ${tile(k.camp.toLocaleString('it'), 'campanelli nei territori')}
    </div>
    <div class="dgrid">
      <div class="dcard"><h3>Uscite per mese</h3><p class="hint">Territori presi negli ultimi 12 mesi</p>
        <div class="cols" role="img" aria-label="Uscite per mese">${S.perMese.map(x => `<div class="col" title="${nomeMese(x.m)}: ${x.usc} uscite, ${x.rie} rientri">${x.usc ? `<em>${x.usc}</em>` : ''}<i style="height:${x.usc / maxM * 100}%"></i></div>`).join('')}</div>
        <div class="colx">${S.perMese.map(x => `<span>${nomeMese(x.m)}</span>`).join('')}</div></div>
      <div class="dcard"><h3>Quanto resta fuori un territorio</h3><p class="hint">Uscite concluse, per durata</p>
        <div class="cols" role="img" aria-label="Durata delle uscite">${S.fasce.map(x => `<div class="col" title="${x.l}: ${x.n}">${x.n ? `<em>${x.n}</em>` : ''}<i style="height:${x.n / maxF * 100}%"></i></div>`).join('')}</div>
        <div class="colx">${S.fasce.map(x => `<span>${x.l}</span>`).join('')}</div></div>
    </div>
    <div class="dgrid">
      <div class="dcard"><h3>Da assegnare per primi</h3><p class="hint">Disponibili, fermi da più tempo</p>
        <ul class="lista-semplice">${dispon.map(r => `<li><a href="#" data-apri="${r.id}">${esc(r.nome)}</a><span>${r.fermo == null ? 'mai lavorato' : 'fermo da ' + durataTxt(r.fermo)}</span></li>`).join('') || '<li>Nessuno</li>'}</ul></div>
      <div class="dcard"><h3>Fuori da più di 4 mesi</h3><p class="hint">Uscite ancora aperte da sollecitare</p>
        <ul class="lista-semplice">${k.lunghe.sort((a, b) => a.aperta.uscita.localeCompare(b.aperta.uscita)).map(r => `<li><a href="#" data-apri="${r.id}">${esc(r.nome)}</a><span>${esc(r.aperta.persona)} · ${durataTxt(giorni(r.aperta.uscita))}</span></li>`).join('') || '<li>Nessuna 👍</li>'}</ul></div>
    </div>
    <div class="dcard" style="margin-bottom:16px"><h3>Territori</h3><p class="hint">Tocca un'intestazione per ordinare · tocca una riga per aprire il territorio</p>
      <div class="scroll"><table class="dtab" id="dashTab"></table></div></div>
    <div class="dcard"><h3>Persone</h3><p class="hint">Chi ha lavorato i territori</p>
      <div class="scroll"><table class="dtab"><thead><tr><th>Persona</th><th class="n">Uscite</th><th class="n">In corso</th><th class="n">Territori diversi</th><th class="n">Tempo medio</th><th class="n">Ultima uscita</th></tr></thead>
      <tbody>${S.persone.sort((a, b) => b.n - a.n).map(p => `<tr><td>${esc(p.nome)}</td><td class="n">${p.n}</td><td class="n">${p.aperte || ''}</td><td class="n">${p.ter.size}</td><td class="n">${p.durate.length ? durataTxt(Math.round(p.durate.reduce((a, b) => a + b, 0) / p.durate.length)) : '—'}</td><td class="n">${dataIt(p.ultima)}</td></tr>`).join('') || '<tr><td colspan="6" class="hint">Nessuna uscita registrata: si comincia dal dettaglio di un territorio → Assegna.</td></tr>'}</tbody></table></div></div>`;
  disegnaTabDash();
  $('dash').classList.remove('hidden'); $('dashX').focus();
}
const COLONNE = [['nome', 'Territorio'], ['n', 'Uscite totali', 1], ['n12', 'Ultimi 12 mesi', 1], ['durata', 'Tempo medio', 1], ['ultima', 'Ultima uscita', 1], ['fermo', 'Fermo da', 1], ['stato', 'Stato'], ['camp', 'Campanelli', 1], ['ver', 'Verificati', 1]];
function disegnaTabDash() {
  const { k, dir } = dashOrd, val = r => k === 'stato' ? (r.aperta ? r.aperta.persona : '') : k === 'fermo' ? (r.aperta ? -1 : r.fermo ?? 1e9) : r[k];
  const righe = [...dashRighe].sort((a, b) => { const x = val(a), y = val(b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (typeof x === 'string' ? natCmp(x, y) : x - y) * dir; });
  const maxN = Math.max(1, ...righe.map(r => r.n));
  $('dashTab').innerHTML = `<thead><tr>${COLONNE.map(([c, l, num]) => `<th data-col="${c}" class="${num ? 'n' : ''}"${c === k ? ` aria-sort="${dir > 0 ? 'ascending' : 'descending'}"` : ''}>${l}</th>`).join('')}</tr></thead>
    <tbody>${righe.map(r => `<tr class="click" data-apri="${r.id}"><td><span class="sw" style="display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;background:${esc(r.colore)}"></span>${esc(r.nome)}</td>
      <td class="n"><span class="mini" style="width:${r.n / maxN * 40}px"></span>${r.n}</td><td class="n">${r.n12}</td><td class="n">${r.durata != null ? durataTxt(r.durata) : '—'}</td><td class="n">${dataIt(r.ultima) || '—'}</td>
      <td class="n">${r.aperta ? '—' : r.fermo == null ? 'mai' : durataTxt(r.fermo)}</td><td>${r.aperta ? `↗ ${esc(r.aperta.persona)}` : 'disponibile'}</td><td class="n">${r.camp}</td><td class="n">${r.ver != null ? r.ver + '%' : '—'}</td></tr>`).join('')}</tbody>`;
}
$('dashBody').addEventListener('click', e => {
  const th = e.target.closest('th[data-col]');
  if (th && th.closest('#dashTab')) { const c = th.dataset.col; dashOrd = { k: c, dir: dashOrd.k === c ? -dashOrd.dir : (c === 'nome' || c === 'stato' ? 1 : -1) }; disegnaTabDash(); return; }
  const a = e.target.closest('[data-apri]');
  if (a) { e.preventDefault(); $('dash').classList.add('hidden'); apriTerritorio(+a.dataset.apri).catch(fail); }
});
let vista = 'stat';
function mostraVista(v) {
  vista = v;
  for (const b of document.querySelectorAll('.seg button')) b.classList.toggle('on', b.dataset.vista === v);
  $('dashBody').classList.toggle('hidden', v !== 'stat'); $('regBody').classList.toggle('hidden', v !== 'reg');
  $('dashT').textContent = v === 'stat' ? 'Statistiche' : 'Registro delle uscite';
  if (v === 'stat') apriDashboard(); else renderRegistro();
}
for (const b of document.querySelectorAll('.seg button')) b.onclick = () => mostraVista(b.dataset.vista);
$('bDash').onclick = () => { if (!usciteOk) { msg('Per statistiche e registro esegui prima supabase/aggiornamento_4.sql in Supabase.', true); return; } $('dash').classList.remove('hidden'); mostraVista(vista); };
$('dashX').onclick = () => $('dash').classList.add('hidden');
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('dash').classList.contains('hidden')) $('dash').classList.add('hidden'); });
$('dashCsv').onclick = () => {
  if (vista === 'reg') { esportaRegistro(); return; }
  const q = v => { v = String(v ?? ''); return /[";\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const righe = [['Territorio', 'Uscite totali', 'Ultimi 12 mesi', 'Tempo medio (giorni)', 'Ultima uscita', 'Ultimo rientro', 'Fermo da (giorni)', 'In uscita a', 'Dal', 'Campanelli', '% verificati']]
    .concat(dashRighe.map(r => [r.nome, r.n, r.n12, r.durata ?? '', dataIt(r.ultima), dataIt(r.rientro), r.aperta ? '' : r.fermo ?? 'mai', r.aperta?.persona || '', dataIt(r.aperta?.uscita), r.camp, r.ver ?? '']))
    .concat([[], ['Territorio', 'Persona', 'Uscita', 'Rientro', 'Giorni']])
    .concat(uscite.map(u => [ter.get(u.territorio_id)?.nome || u.territorio_id, u.persona, dataIt(u.uscita), dataIt(u.rientro), u.rientro ? giorni(u.uscita, u.rientro) : '']));
  const blob = new Blob(['﻿' + righe.map(r => r.map(q).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `statistiche-territori-${oggiISO()}.csv`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};


// ---------------- registro delle uscite: tabella modificabile ----------------
let regOrd = { k: 'uscita', dir: -1 };
const nomeTer = id => ter.get(id)?.nome || `(territorio ${id} eliminato)`;
function righeRegistro() {
  const q = senzaAccenti($('regQ').value || ''), stato = $('regStato').value;
  const val = u => regOrd.k === 'territorio' ? nomeTer(u.territorio_id) : regOrd.k === 'giorni' ? giorni(u.uscita, u.rientro) : u[regOrd.k];
  return uscite.filter(u => (!stato || (stato === 'aperte') === !u.rientro) && (!q || senzaAccenti(`${nomeTer(u.territorio_id)} ${u.persona} ${u.note || ''}`).includes(q)))
    .sort((a, b) => { const x = val(a), y = val(b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (typeof x === 'string' ? natCmp(x, y) : x - y) * regOrd.dir; });
}
function renderRegistro() {
  const terOrd = [...ter.values()].sort((a, b) => natCmp(a.nome, b.nome));
  const selTerHtml = sel => terOrd.map(t => `<option value="${t.id}"${t.id === sel ? ' selected' : ''}>${esc(t.nome)}</option>`).join('');
  if (!$('raTer').options.length || $('raTer').dataset.n != terOrd.length) { $('raTer').innerHTML = '<option value="">Territorio…</option>' + selTerHtml(null); $('raTer').dataset.n = terOrd.length; }
  if (!$('raUsc').value) $('raUsc').value = oggiISO();
  $('nomiPersone2').innerHTML = [...new Set(uscite.map(u => u.persona))].sort(natCmp).map(n => `<option value="${esc(n)}">`).join('');
  const righe = righeRegistro(), col = (k, l, n) => `<th data-rk="${k}"${n ? ' class="n"' : ''}${regOrd.k === k ? ` aria-sort="${regOrd.dir > 0 ? 'ascending' : 'descending'}"` : ''}>${l}</th>`;
  $('regInfo').textContent = `${righe.length} di ${uscite.length} uscite · le modifiche si salvano da sole`;
  $('dashSub').textContent = `${uscite.length} uscite registrate · ${uscite.filter(u => !u.rientro).length} in corso`;
  $('regTab').innerHTML = `<thead><tr>${col('territorio', 'Territorio')}${col('persona', 'Persona')}${col('uscita', 'Data uscita')}${col('rientro', 'Data rientro')}${col('giorni', 'Giorni', 1)}<th>Note</th><th></th></tr></thead>
    <tbody>${righe.map(u => `<tr data-id="${u.id}" class="${u.rientro ? '' : 'aperta'}">
      <td><div class="regter">${ter.has(u.territorio_id) ? `<a href="#" class="vai" data-vai="${u.territorio_id}" title="Apri ${esc(nomeTer(u.territorio_id))} sulla mappa">${esc(nomeTer(u.territorio_id))}</a>` : `<span class="hint">${esc(nomeTer(u.territorio_id))}</span>`}<select data-f="territorio_id" aria-label="Cambia territorio" title="Cambia territorio">${ter.has(u.territorio_id) ? '' : `<option value="${u.territorio_id}" selected>${esc(nomeTer(u.territorio_id))}</option>`}${selTerHtml(u.territorio_id)}</select></div></td>
      <td><input type="text" data-f="persona" value="${esc(u.persona)}" maxlength="60" aria-label="Persona"></td>
      <td><input type="date" data-f="uscita" value="${u.uscita}" aria-label="Data uscita"></td>
      <td><input type="date" data-f="rientro" value="${u.rientro || ''}" min="${u.uscita}" aria-label="Data rientro"></td>
      <td class="n">${giorni(u.uscita, u.rientro)}${u.rientro ? '' : ' ⏳'}</td>
      <td><input type="text" data-f="note" value="${esc(u.note || '')}" maxlength="300" placeholder="—" aria-label="Note"></td>
      <td><button class="icon" data-delreg="${u.id}" title="Elimina" aria-label="Elimina uscita">✕</button></td></tr>`).join('') || '<tr><td colspan="7" class="hint">Nessuna uscita.</td></tr>'}</tbody>`;
}
$('regQ').addEventListener('input', () => renderRegistro());
$('regStato').addEventListener('change', () => renderRegistro());
$('regTab').addEventListener('click', async e => {
  const th = e.target.closest('th[data-rk]');
  if (th) { const k = th.dataset.rk; regOrd = { k, dir: regOrd.k === k ? -regOrd.dir : (k === 'territorio' || k === 'persona' ? 1 : -1) }; renderRegistro(); return; }
  const vai = e.target.closest('[data-vai]');
  if (vai) { e.preventDefault(); $('dash').classList.add('hidden'); apriTerritorio(+vai.dataset.vai).catch(fail); return; }
  const del = e.target.closest('[data-delreg]'); if (!del || !serveRete()) return;
  const id = +del.dataset.delreg; if (!confirm('Eliminare questa uscita dal registro?')) return;
  try { const { error } = await sb.from('assegnazioni').delete().eq('id', id); if (error) throw error; uscite = uscite.filter(u => u.id !== id); renderRegistro(); renderTable(); renderUscite(); salvaCopia(); }
  catch (x) { fail(x); }
});
$('regTab').addEventListener('change', async e => {
  const el = e.target, f = el.dataset.f, tr = el.closest('tr[data-id]'); if (!f || !tr) return;
  const u = uscite.find(x => x.id === +tr.dataset.id); if (!u) return;
  let v = el.value.trim();
  if (f === 'territorio_id') v = +v; else if (f === 'note' || f === 'rientro') v = v || null;
  if (f === 'persona' && !v) { el.value = u.persona; return; }
  if (f === 'uscita' && !v) { el.value = u.uscita; return; }
  const nuovo = { ...u, [f]: v };
  if (nuovo.rientro && nuovo.rientro < nuovo.uscita) { msg('La data di rientro non può essere prima dell\'uscita.', true); el.value = u[f] || ''; return; }
  if (!serveRete()) { el.value = u[f] ?? ''; return; }
  try {
    const { error } = await sb.from('assegnazioni').update({ [f]: v }).eq('id', u.id); if (error) throw error;
    u[f] = v; salvaCopia(); renderTable(); renderUscite();
    if (f === 'rientro' || f === 'uscita' || f === 'territorio_id') renderRegistro(); else { el.closest('td').classList.remove('salvato'); void el.offsetWidth; el.closest('td').classList.add('salvato'); }
  } catch (x) { el.value = u[f] ?? ''; fail(x); }
});
$('regAdd').onsubmit = async e => {
  e.preventDefault(); if (!serveRete()) return;
  const r = { territorio_id: +$('raTer').value, persona: $('raPers').value.trim(), uscita: $('raUsc').value, rientro: $('raRie').value || null, note: $('raNote').value.trim() || null };
  if (!r.territorio_id || !r.persona || !r.uscita) return;
  if (r.rientro && r.rientro < r.uscita) { msg('La data di rientro non può essere prima dell\'uscita.', true); return; }
  try {
    const { data, error } = await sb.from('assegnazioni').insert(r).select().single(); if (error) throw error;
    uscite.unshift(data); $('raPers').value = ''; $('raRie').value = ''; $('raNote').value = '';
    renderRegistro(); renderTable(); salvaCopia(); msg(`Aggiunta: ${nomeTer(data.territorio_id)} · ${data.persona} ✓`);
  } catch (x) { fail(x); }
};
function esportaRegistro() {
  const q = v => { v = String(v ?? ''); return /[";\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const righe = [['Territorio', 'Persona', 'Data uscita', 'Data rientro', 'Giorni', 'Note']].concat(righeRegistro().map(u => [nomeTer(u.territorio_id), u.persona, dataIt(u.uscita), dataIt(u.rientro), u.rientro ? giorni(u.uscita, u.rientro) : '', u.note || '']));
  const blob = new Blob(['﻿' + righe.map(r => r.map(q).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `registro-uscite-${oggiISO()}.csv`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
// import dello storico: date in formato 31/12/2024, 31-12-24, 2024-12-31
function dataValida(y, mese, g) { // rifiuta date impossibili come il 31/02
  const d = new Date(Date.UTC(y, mese - 1, g));
  return d.getUTCFullYear() === y && d.getUTCMonth() === mese - 1 && d.getUTCDate() === g ? d.toISOString().slice(0, 10) : undefined;
}
function leggiData(v) {
  v = String(v || '').trim(); if (!v) return null;
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return dataValida(+m[1], +m[2], +m[3]);
  m = v.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (m) { let y = +m[3]; if (y < 100) y += y > 70 ? 1900 : 2000; return dataValida(y, +m[2], +m[1]); }
  return undefined; // non riconosciuta
}
function trovaTerritorio(v) {
  v = String(v || '').trim(); if (!v) return null;
  const n = senzaAccenti(v), num = v.match(/\d+/)?.[0];
  return [...ter.values()].find(t => senzaAccenti(t.nome) === n)
    || (num && /^\D*\d+\D*$/.test(v) ? [...ter.values()].find(t => (t.nome.match(/\d+/g) || []).pop() === String(+num)) : null) || null;
}
$('regFile').onchange = async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  const rows = parseCSV(await file.text()); if (rows.length < 2) { msg('File vuoto.', true); return; }
  const H = rows[0].map(h => h.trim()), guess = re => H.findIndex(h => re.test(h));
  const campi = [['ter', 'Territorio (nome o numero)', /territ|^n\.?$|numero|^num/i], ['pers', 'Persona', /persona|nome|assegnat|a chi/i], ['usc', 'Data uscita', /uscit|consegn|dato il|inizio|data.*(usc|ass)/i], ['rie', 'Data rientro', /rientr|restitu|riconsegn|complet|fine/i], ['note', 'Note (facoltative)', /note|osserv/i]];
  const opts = sel => '<option value="-1">—</option>' + H.map((h, i) => `<option value="${i}"${i === sel ? ' selected' : ''}>${esc(h)}</option>`).join('');
  const scelta = await chiediColonne('Colonne del registro', campi.map(([k, l, re]) => `<div class="row"><label for="m_${k}" style="flex:0 0 46%">${l}</label><select id="m_${k}">${opts(guess(re))}</select></div>`).join('') + `<p class="hint">${rows.length - 1} righe. Date accettate: 31/12/2024, 31-12-24, 2024-12-31. Il territorio si riconosce dal nome o dal numero.</p>`);
  {
    if (scelta !== 'ok') return;
    const m = {}; for (const [k] of campi) m[k] = +$('m_' + k).value;
    if (m.ter < 0 || m.pers < 0 || m.usc < 0) { msg('Servono almeno territorio, persona e data di uscita.', true); return; }
    const esistenti = new Set(uscite.map(u => `${u.territorio_id}|${senzaAccenti(u.persona)}|${u.uscita}`));
    const buone = [], scarti = { territorio: 0, data: 0, doppie: 0 }, nonTrovati = new Set();
    for (const r of rows.slice(1)) {
      const t = trovaTerritorio(r[m.ter]); if (!t) { scarti.territorio++; if (r[m.ter]) nonTrovati.add(String(r[m.ter]).trim()); continue; }
      const persona = String(r[m.pers] || '').trim(), usc = leggiData(r[m.usc]), rie = m.rie >= 0 ? leggiData(r[m.rie]) : null;
      if (!persona || !usc || rie === undefined || (rie && rie < usc)) { scarti.data++; continue; }
      const k = `${t.id}|${senzaAccenti(persona)}|${usc}`; if (esistenti.has(k)) { scarti.doppie++; continue; } esistenti.add(k);
      buone.push({ territorio_id: t.id, persona, uscita: usc, rientro: rie, note: m.note >= 0 ? (String(r[m.note] || '').trim() || null) : null });
    }
    if (!buone.length) { msg(`Nessuna riga importabile (territori non riconosciuti: ${scarti.territorio}, date non valide: ${scarti.data}, già presenti: ${scarti.doppie}).`, true); return; }
    if (!confirm(`Importare ${buone.length} uscite?${scarti.territorio ? `\n${scarti.territorio} righe saltate: territorio non riconosciuto (${[...nonTrovati].slice(0, 5).join(', ')}${nonTrovati.size > 5 ? '…' : ''})` : ''}${scarti.data ? `\n${scarti.data} righe saltate: persona o date non valide` : ''}${scarti.doppie ? `\n${scarti.doppie} già presenti` : ''}`)) return;
    try {
      for (let i = 0; i < buone.length; i += 500) { const { data, error } = await sb.from('assegnazioni').insert(buone.slice(i, i + 500)).select(); if (error) throw error; uscite.push(...data); }
      uscite.sort((a, b) => b.uscita.localeCompare(a.uscita));
      renderRegistro(); renderTable(); salvaCopia(); msg(`Importate ${buone.length} uscite ✓`);
    } catch (x) { fail(x); }
  }
};

// ---------------- descrizione leggibile del territorio: vie e numeri ----------------
function descrizioneVie(cs) {
  const vie = new Map();
  for (const c of cs) { if (!vie.has(c.via)) vie.set(c.via, []); vie.get(c.via).push(c); }
  const tratto = nums => { if (!nums.length) return ''; nums.sort((a, b) => a - b); return nums.length === 1 ? `${nums[0]}` : `${nums[0]}–${nums[nums.length - 1]}`; };
  return [...vie].sort((a, b) => natCmp(a[0], b[0])).map(([via, lista]) => {
    const nums = lista.map(c => numeroInt(c.numero)).filter(x => x > 0);
    const d = nums.filter(x => x % 2), p = nums.filter(x => !(x % 2));
    let txt;
    if (!nums.length) txt = 's.n.';
    else if (!p.length) txt = `${tratto(d)} dispari`;
    else if (!d.length) txt = `${tratto(p)} pari`;
    else txt = `dispari ${tratto(d)} · pari ${tratto(p)}`;
    return { via, txt };
  });
}

// ---------------- import civici ----------------
async function importa(righe, fonte) {
  let nuovi = 0, agg = 0;
  for (let i = 0; i < righe.length; i += 2000) {
    const r = await rpc('importa_civici', { p_righe: righe.slice(i, i + 2000) });
    nuovi += r.nuovi; agg += r.aggiornati;
    msg(`${fonte}: ${Math.min(i + 2000, righe.length)}/${righe.length}…`);
  }
  // i civici nuovi che cadono in un territorio esistente vengono assegnati
  const liberi = (await civiciInPoly(boundsPoly(righe))).filter(c => !c.territorio_id);
  for (const t of ter.values()) { const ids = liberi.filter(c => !c.territorio_id && pip(c.lat, c.lon, t.poligono)).map(c => c.id); if (ids.length) await assegna(t.id, ids); }
  await loadRiepilogo(); renderAll();
  msg(`${fonte}: ${nuovi} civici nuovi, ${agg} aggiornati.`);
}
function boundsPoly(rows) { const la = rows.map(r => r.lat), lo = rows.map(r => r.lon); const s = Math.min(...la), n = Math.max(...la), w = Math.min(...lo), e = Math.max(...lo); return [[s, w], [s, e], [n, e], [n, w]]; }

$('bOsm').onclick = async () => {
  if (map.getZoom() < 14) { msg('Avvicinati (zoom 14+) prima di importare.', true); return; }
  const b = map.getBounds(), bb = [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map(v => v.toFixed(5)).join(',');
  const q = `[out:json][timeout:90];(node["addr:housenumber"](${bb});way["addr:housenumber"](${bb});relation["addr:housenumber"](${bb}););out center tags;`;
  $('bOsm').disabled = true; msg('Scarico da OpenStreetMap…');
  try {
    let j = null;
    for (const ep of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']) {
      try { const r = await fetch(ep, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }); if (r.ok) { j = await r.json(); break; } } catch (e) {}
    }
    if (!j) throw new Error('OpenStreetMap non risponde, riprova tra poco');
    const righe = j.elements.map(e => {
      const t = e.tags || {}, lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
      if (lat == null || !t['addr:housenumber']) return null;
      const via = t['addr:street'] || t['addr:place'] || '(via sconosciuta)', num = t['addr:housenumber'], fl = parseInt(t['building:flats']);
      return { chiave: chiave(via, num), via, numero: num, lat, lon, campanelli: fl > 0 ? fl : 1, fonte: `OSM ${e.type}/${e.id}` };
    }).filter(Boolean);
    if (!righe.length) { msg('Nessun civico su OSM in questa zona.'); return; }
    await importa(righe, 'OSM');
  } catch (x) { fail(x); } finally { $('bOsm').disabled = false; }
};

// finestra di scelta delle colonne: si chiude con Importa / Annulla / Esc
function chiediColonne(titolo, html) {
  return new Promise(res => {
    const dlg = $('dlg'), f = dlg.querySelector('form');
    dlg.querySelector('h3').textContent = titolo; $('dlgBody').innerHTML = html;
    const fine = v => { f.onsubmit = null; dlg.oncancel = null; if (dlg.open) dlg.close(); res(v); };
    f.onsubmit = e => { e.preventDefault(); fine(e.submitter?.value || 'ok'); };
    dlg.oncancel = e => { e.preventDefault(); fine('cancel'); };
    dlg.showModal();
  });
}
function parseCSV(txt) {
  const first = txt.split(/\r?\n/)[0]; const d = [';', ',', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i];
    if (q) { if (ch === '"') { if (txt[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true; else if (ch === d) { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && txt[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
    else f += ch;
  }
  row.push(f); if (row.some(x => x !== '')) rows.push(row); return rows;
}
$('fCsv').onchange = async e => {
  const file = e.target.files[0]; if (!file) return; const rows = parseCSV(await file.text()); e.target.value = '';
  if (rows.length < 2) { msg('CSV vuoto.', true); return; }
  const H = rows[0].map(h => h.trim()), guess = re => H.findIndex(h => re.test(h));
  const fields = [['via', 'Via / odonimo', /odonimo|denominaz|^via$|strada|street/i], ['num', 'Numero civico', /civico|numero|^num|housenumber/i], ['esp', 'Esponente (bis, A…)', /esponente|barrato|suffix/i], ['lat', 'Latitudine', /lat|coord_?y|^y$/i], ['lon', 'Longitudine', /lon|lng|coord_?x|^x$/i], ['camp', 'Campanelli (facoltativo)', /campanel|interni|flats|unita/i]];
  const opts = sel => '<option value="-1">—</option>' + H.map((h, i) => `<option value="${i}"${i === sel ? ' selected' : ''}>${esc(h)}</option>`).join('');
  const scelta = await chiediColonne('Colonne del CSV', fields.map(([k, l, re]) => `<div class="row"><label for="m_${k}" style="flex:0 0 46%">${l}</label><select id="m_${k}">${opts(guess(re))}</select></div>`).join('') + `<p class="hint">${rows.length - 1} righe. Coordinate in gradi decimali (WGS84).</p>`);
  {
    if (scelta !== 'ok') return;
    const m = {}; for (const [k] of fields) m[k] = +$('m_' + k).value;
    if (m.lat < 0 || m.lon < 0 || m.num < 0) { msg('Servono almeno numero civico, latitudine e longitudine.', true); return; }
    const fnum = v => parseFloat(String(v).replace(',', '.'));
    const righe = [];
    for (const r of rows.slice(1)) {
      const lat = fnum(r[m.lat]), lon = fnum(r[m.lon]); if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
      const via = m.via >= 0 ? String(r[m.via] || '').trim() : '(via)';
      const num = String(r[m.num] || '').trim() + (m.esp >= 0 && String(r[m.esp] || '').trim() ? '/' + String(r[m.esp]).trim() : '');
      if (!num) continue;
      const cp = m.camp >= 0 ? parseInt(r[m.camp]) : NaN;
      righe.push({ chiave: chiave(via, num), via, numero: num, lat, lon, campanelli: cp > 0 ? cp : 1, fonte: 'CSV ' + file.name });
    }
    if (!righe.length) { msg('Nessuna riga valida: controlla le colonne delle coordinate.', true); return; }
    try { await importa(righe, 'CSV'); inquadra(L.latLngBounds(righe.map(r => [r.lat, r.lon]))); } catch (x) { fail(x); }
  }
};

// ---------------- stampa ed esportazione del territorio selezionato ----------------
function civiciDel(t) {
  return [...civ.values()].filter(c => c.territorio_id === t.id).sort((a, b) => natCmp(a.via, b.via) || natCmp(a.numero, b.numero));
}
const nomeFile = s => s.replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '') || 'territorio';
$('bCsv').onclick = () => {
  const t = ter.get(selTer); if (!t) return;
  const q = v => { v = String(v ?? ''); return /[";\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const righe = [['Territorio', 'Via', 'Civico', 'Campanelli', 'Stato', 'Non visitare', 'Latitudine', 'Longitudine']]
    .concat(civiciDel(t).map(c => [t.nome, c.via, c.numero, c.campanelli, c.campanelli_manuale ? 'verificato' : 'stimato', c.non_visitare ? 'sì' : '', String(c.lat).replace('.', ','), String(c.lon).replace('.', ',')]));
  const blob = new Blob(['\ufeff' + righe.map(r => r.map(q).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nomeFile(t.nome) + '.csv';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
// esporta tutti i territori in KML (Google My Maps / Google Earth: Importa)
$('bKml').onclick = () => {
  if (!ter.size) { msg('Non ci sono territori da esportare.', true); return; }
  const x = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const kcol = (hex, a) => { const h = (hex || '#d6127e').replace('#', ''); return a + h.slice(4, 6) + h.slice(2, 4) + h.slice(0, 2); };
  const anello = p => { const r = p.map(([la, lo]) => `${(+lo).toFixed(6)},${(+la).toFixed(6)},0`); if (r[0] !== r[r.length - 1]) r.push(r[0]); return r.join(' '); };
  const colori = [...new Set([...ter.values()].map(t => t.colore || '#d6127e'))];
  const stili = colori.map((c, i) => `<Style id="c${i}"><LineStyle><color>${kcol(c, 'ff')}</color><width>2.5</width></LineStyle><PolyStyle><color>${kcol(c, '55')}</color></PolyStyle></Style>`).join('');
  const terr = [...ter.values()].sort((a, b) => natCmp(a.nome, b.nome)).map(t => {
    const r = riep.get(t.id) || { n: 0, c: 0 }, st = statoTerritorio(t.id);
    const desc = [`Civici: ${r.n}`, `Campanelli: ${r.c}`, r.v != null && r.n ? `Verificati: ${Math.round(r.v / r.n * 100)}%` : '',
      st.aperta ? `In uscita a ${st.aperta.persona} dal ${dataIt(st.aperta.uscita)}` : st.ultimoRientro ? `Ultimo rientro: ${dataIt(st.ultimoRientro)}` : ''].filter(Boolean).join('\n');
    return `<Placemark><name>${x(t.nome)}</name><description>${x(desc)}</description><styleUrl>#c${colori.indexOf(t.colore || '#d6127e')}</styleUrl>`
      + `<ExtendedData><Data name="civici"><value>${r.n}</value></Data><Data name="campanelli"><value>${r.c}</value></Data></ExtendedData>`
      + `<Polygon><outerBoundaryIs><LinearRing><coordinates>${anello(t.poligono)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`;
  }).join('\n');
  const confine = CONFINE ? `<Folder><name>Confine</name><Placemark><name>Confine della congregazione</name><Style><LineStyle><color>ff2e2413</color><width>3</width></LineStyle><PolyStyle><fill>0</fill></PolyStyle></Style><Polygon><outerBoundaryIs><LinearRing><coordinates>${anello(CONFINE)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Folder>` : '';
  const kml = `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Territori ${dataIt(oggiISO())}</name>${stili}\n<Folder><name>Territori</name>\n${terr}\n</Folder>${confine}</Document></kml>`;
  const blob = new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `territori-${oggiISO()}.kml`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  msg(`Esportati ${ter.size} territori in KML ✓`);
};
let pMap = null, pLayer = null, pTiles = null;
$('bPrint').onclick = () => {
  const t = ter.get(selTer); if (!t) return;
  const list = civiciDel(t), tot = list.reduce((s, c) => s + (c.non_visitare ? 0 : c.campanelli), 0);
  const chi = persone.find(p => p.id === t.assegnato_a);
  $('pTitle').textContent = t.nome;
  $('pDesc').innerHTML = descrizioneVie(list).map(x => `<b>${esc(x.via)}</b> ${esc(x.txt)}`).join(' · ');
  $('pSub').textContent = `${list.length} civici · ${tot} campanelli${chi ? ' · ' + (chi.nome || chi.email) : ''} · stampato il ${new Date().toLocaleDateString('it')}`;
  const vie = new Map(); for (const c of list) { if (!vie.has(c.via)) vie.set(c.via, []); vie.get(c.via).push(c); }
  $('pList').innerHTML = [...vie].map(([via, cs]) => `<div class="pVia"><h3>${esc(via)} <span style="font-weight:400">(${cs.length})</span></h3><table><thead><tr><th>N.</th><th class="n">Camp.</th><th>Fatto</th><th style="width:55%">Note</th></tr></thead><tbody>${cs.map(c => `${c.non_visitare ? `<tr style="color:#888"><td><s>${esc(c.numero)}</s></td><td></td><td></td><td><b>NON VISITARE</b></td></tr>` : `<tr><td><b>${esc(c.numero)}</b></td><td class="n">${c.campanelli}${c.campanelli_manuale ? '' : '*'}</td><td><span class="box"></span></td><td></td></tr>`}`).join('')}</tbody></table></div>`).join('') + '<p class="hint">* campanelli stimati, non ancora verificati</p>';
  if (!pMap) {
    pMap = L.map('pMap', { zoomControl: false, attributionControl: true, preferCanvas: true });
    pTiles = L.tileLayer(TILES, { maxZoom: 20, maxNativeZoom: 19, attribution: TILES_ATTR }).addTo(pMap);
  }
  if (pLayer) pMap.removeLayer(pLayer);
  pLayer = L.featureGroup([L.polygon(t.poligono, { color: t.colore, weight: 3, fillOpacity: .08 })]
    .concat(list.map(c => L.circleMarker([c.lat, c.lon], { radius: 3, color: t.colore, weight: 1, fillOpacity: 1 })))).addTo(pMap);
  pMap.invalidateSize(); pMap.fitBounds(pLayer.getBounds(), { padding: [15, 15] });
  msg('Preparo la stampa…');
  let fatto = false; const vai = () => { if (fatto) return; fatto = true; msg(''); window.print(); };
  pTiles.once('load', () => setTimeout(vai, 300)); setTimeout(vai, 3000);
};
}
