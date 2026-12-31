/* ETF · Emanuele Tarsi Finanze — PWA personale.
   Dati su Supabase (RLS: solo il proprietario). Regole:
   - Sul budget di un'uscita conta: totale − quota dell'altra persona − buoni pasto (mai sotto zero).
   - Liquidità = saldo iniziale + entrate su conto − uscite su conto + rimborsi ricevuti (cash e buoni esclusi).
   - Plafond risparmio e Risparmio si accumulano di mese in mese; gli altri ambiti sono mensili.
   - Le spese fisse si registrano da sole il giorno di addebito (modificabili). */
(function () {
  'use strict';
  const SB_URL = 'https://hjujuzzrhcpkhijtomcz.supabase.co';
  const SB_KEY = 'sb_publishable_RsTTRRI_CEqBaqV7aErwSQ_oRIhk-WJ';
  const sb = supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  const SEED = window.ETF_SEED;
  const MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
  const MS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
  const GG = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
  const ICON = {
    ristoranti: 'M7 3v8M5 3v4a2 2 0 0 0 4 0V3M7 11v10M17 3c-2 2-2 6 0 8v10',
    shopping: 'M5 8h14l-1 13H6L5 8zM9 8a3 3 0 0 1 6 0',
    spesa: 'M3 4h2l2 11h11l2-8H6M9 20h.01M17 20h.01',
    trasporti: 'M5 16V11l2-5h10l2 5v5H5zM7 19v-3M17 19v-3M5 11h14',
    salute: 'M12 5v14M5 12h14',
    sport: 'M4 9v6M8 7v10M16 7v10M20 9v6M8 12h8',
    abbonamenti: 'M4 7h16v12H4zM8 3l4 4 4-4',
    barbiere: 'M6 6a2 2 0 1 0 0 .1M6 18a2 2 0 1 0 0 .1M8 7l12 10M8 17L20 7',
    plafond: 'M3 13l18-7-7 18-2-8-9-3z',
    altro: 'M6 12h.01M12 12h.01M18 12h.01',
  };

  // ---------- utilità ----------
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r2 = n => Math.round((+n || 0) * 100) / 100;
  // formato italiano con punto delle migliaia anche sotto 10.000 (Intl non lo mette)
  const fmtN = (v, d) => { const neg = v < 0; const [i, f] = Math.abs(v).toFixed(d).split('.'); return (neg ? '-' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (f ? ',' + f : ''); };
  const eur = (n, dec) => { const v = r2(n), d = dec ?? (Math.abs(v % 1) > 0.001 ? 2 : 0); return fmtN(v, d) + ' €'; };
  const eur0 = n => fmtN(Math.round(+n || 0), 0) + ' €';
  const num = s => { let t = String(s ?? '').replace(/\s|€/g, ''); if (!t.includes(',') && /^\d+\.\d{1,2}$/.test(t)) t = t.replace('.', ','); const v = parseFloat(t.replace(/\./g, '').replace(',', '.')); return isFinite(v) ? r2(v) : 0; };
  const fmtIn = n => (n ? fmtN(r2(n), 2) : '');
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = () => iso(new Date());
  const ym = s => [+s.slice(0, 4), +s.slice(5, 7)];
  const dim = (a, m) => new Date(a, m, 0).getDate();
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
  const cmpYM = (a1, m1, a2, m2) => (a1 - a2) * 12 + (m1 - m2);
  const nextYM = (a, m, k = 1) => { const t = a * 12 + (m - 1) + k; return [Math.floor(t / 12), t % 12 + 1]; };

  // ---------- stato ----------
  const S = {
    user: null, ready: false, online: navigator.onLine,
    imp: null, ambiti: [], budget: {}, mov: [], spo: [],
    a: 2027, m: 1, tab: 'home', bmode: 'mese', kmode: 'mese',
    filtro: { q: '', tipo: 'tutti', ambito: '' },
    form: null, sposta: null,
  };
  const amb = id => S.ambiti.find(x => x.id === id);
  const ambNome = id => (amb(id) || {}).nome || id || '';
  const byGroup = g => S.ambiti.filter(x => x.gruppo === g && x.attivo !== false).sort((a, b) => a.ordine - b.ordine);
  const bkey = (a, m, id) => `${a}-${m}-${id}`;

  // ---------- coda offline ----------
  const QK = 'etf_queue_v1', CK = 'etf_cache_v1';
  const queue = () => { try { return JSON.parse(localStorage.getItem(QK) || '[]'); } catch (e) { return []; } };
  const setQueue = q => { try { localStorage.setItem(QK, JSON.stringify(q)); } catch (e) {} };
  function saveCache() {
    try { localStorage.setItem(CK, JSON.stringify({ uid: S.user && S.user.id, imp: S.imp, ambiti: S.ambiti, budget: S.budget, mov: S.mov, spo: S.spo })); } catch (e) {}
  }
  function loadCache() {
    try { const c = JSON.parse(localStorage.getItem(CK) || 'null'); if (c && S.user && c.uid === S.user.id) { Object.assign(S, { imp: c.imp, ambiti: c.ambiti, budget: c.budget, mov: c.mov, spo: c.spo }); return true; } } catch (e) {}
    return false;
  }
  async function write(table, rows, onConflict) {
    rows = Array.isArray(rows) ? rows : [rows];
    const op = { table, rows, onConflict };
    const q = queue(); q.push(op); setQueue(q);
    saveCache();
    await flush();
  }
  let flushing = false;
  async function flush() {
    if (flushing) return; flushing = true;
    try {
      let q = queue();
      while (q.length) {
        const op = q[0];
        const { error } = await sb.from(op.table).upsert(op.rows, op.onConflict ? { onConflict: op.onConflict } : undefined);
        if (error) {
          if (/fetch|network|Failed/i.test(error.message || '')) { S.online = false; break; }
          console.error(error); toast('Errore di salvataggio: ' + error.message); q.shift(); setQueue(q); continue;
        }
        q.shift(); setQueue(q); S.online = true;
      }
    } catch (e) { S.online = false; }
    flushing = false;
    renderOffline();
  }
  window.addEventListener('online', () => { S.online = true; flush(); });
  window.addEventListener('offline', () => { S.online = false; renderOffline(); });

  // ---------- caricamento dati ----------
  async function loadAll() {
    const uid = S.user.id;
    const [imp, ab, bu, mv, sp] = await Promise.all([
      sb.from('impostazioni').select('*').maybeSingle(),
      sb.from('ambiti').select('*'),
      sb.from('budget').select('*').range(0, 9999),
      sb.from('movimenti').select('*').order('data').range(0, 49999),
      sb.from('spostamenti').select('*').is('deleted_at', null).range(0, 9999),
    ]);
    const err = [imp, ab, bu, mv, sp].find(x => x.error);
    if (err) throw err.error;
    S.imp = imp.data; S.ambiti = ab.data || [];
    S.budget = {}; (bu.data || []).forEach(b => { S.budget[bkey(b.anno, b.mese, b.ambito_id)] = +b.importo; });
    S.mov = (mv.data || []).filter(x => !x.deleted_at).map(normMov);
    S.autoTomb = (mv.data || []).filter(x => x.deleted_at && x.auto).map(x => x.ambito_id + x.data.slice(0, 7)); S.spo = (sp.data || []).map(x => ({ ...x, importo: +x.importo }));
    if (!S.imp || !S.ambiti.length) await seed(uid);
    // applica eventuali scritture ancora in coda
    queue().forEach(op => op.rows.forEach(r => applyLocal(op.table, r)));
    saveCache();
  }
  const normMov = x => ({ ...x, totale: +x.totale, conto: +x.conto, buoni: +x.buoni, cash: +x.cash, quota_altro: +x.quota_altro });
  function applyLocal(table, r) {
    if (table === 'movimenti') { S.mov = S.mov.filter(x => x.id !== r.id); if (!r.deleted_at) S.mov.push(normMov(r)); }
    else if (table === 'spostamenti') { S.spo = S.spo.filter(x => x.id !== r.id); if (!r.deleted_at) S.spo.push({ ...r, importo: +r.importo }); }
    else if (table === 'budget') S.budget[bkey(r.anno, r.mese, r.ambito_id)] = +r.importo;
    else if (table === 'ambiti') { S.ambiti = S.ambiti.filter(x => x.id !== r.id); S.ambiti.push(r); }
    else if (table === 'impostazioni') S.imp = r;
  }
  async function seed(uid) {
    const ambiti = SEED.ambiti.map(([id, nome, gruppo, ordine]) => ({ user_id: uid, id, nome, gruppo, ordine, giorno_addebito: ({ asilo: 11, auto: 4, finanziamento: 4, allarme: 4, rata_ade: 16 })[id] || null, attivo: true }));
    const e1 = await sb.from('ambiti').upsert(ambiti, { onConflict: 'user_id,id' }); if (e1.error) throw e1.error;
    const rows = [];
    Object.entries(SEED.budget2027).forEach(([id, arr]) => arr.forEach((v, i) => rows.push({ user_id: uid, anno: 2027, mese: i + 1, ambito_id: id, importo: v })));
    const e2 = await sb.from('budget').upsert(rows, { onConflict: 'user_id,anno,mese,ambito_id' }); if (e2.error) throw e2.error;
    const imp = { user_id: uid, saldo_iniziale: SEED.saldoIniziale, data_saldo: SEED.dataSaldo };
    const e3 = await sb.from('impostazioni').upsert(imp); if (e3.error) throw e3.error;
    S.ambiti = ambiti; S.imp = imp; rows.forEach(r => { S.budget[bkey(r.anno, r.mese, r.ambito_id)] = r.importo; });
  }

  // Spese fisse: registrazione automatica nel giorno di addebito (fino a oggi).
  async function ensureFisse() {
    const t = today(); const [ta, tm] = ym(t); const [sa, sm] = ym(S.imp.data_saldo);
    const nuovi = [];
    for (let [a, m] = [sa, sm]; cmpYM(a, m, ta, tm) <= 0; [a, m] = nextYM(a, m)) {
      for (const f of byGroup('fissa')) {
        const imp = S.budget[bkey(a, m, f.id)] || 0;
        if (imp <= 0 || !f.giorno_addebito) continue; // senza giorno di addebito: la registri tu a mano
        const day = Math.min(f.giorno_addebito, dim(a, m));
        const data = `${a}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (data > t) continue;
        const esiste = S.mov.some(x => x.auto && x.ambito_id === f.id && x.data.slice(0, 7) === data.slice(0, 7));
        const tomb = (S.autoTomb || []).includes(f.id + data.slice(0, 7));
        // fissa condivisa: addebito pieno sul conto, sul budget solo la tua quota, il resto va in "Da regolare"
        const perc = +f.quota_altro_perc || 0, tot = perc > 0 ? r2(imp / (1 - perc / 100)) : imp;
        if (!esiste && !tomb) nuovi.push({ id: uuid(), user_id: S.user.id, data, tipo: 'uscita', ambito_id: f.id, totale: tot, conto: tot, buoni: 0, cash: 0, condivisa_con: perc > 0 ? f.condivisa_con : null, quota_altro: r2(tot - imp), caricata_splitty: false, auto: true, nota: 'addebito automatico', deleted_at: null });
      }
    }
    if (nuovi.length) { nuovi.forEach(r => applyLocal('movimenti', r)); await write('movimenti', nuovi); }
  }

  // ---------- calcoli ----------
  const movMese = (a, m) => { const p = `${a}-${String(m).padStart(2, '0')}`; return S.mov.filter(x => x.data.startsWith(p)); };
  const peso = x => x.tipo === 'uscita' ? Math.max(0, r2(x.totale - x.quota_altro - x.buoni)) : 0;
  const budBase = (a, m, id) => S.budget[bkey(a, m, id)] || 0;
  function budEff(a, m, id) {
    let v = budBase(a, m, id);
    S.spo.forEach(s => {
      if (s.a_ambito === id && s.a_anno === a && s.a_mese === m) v += s.importo;
      if (s.da_ambito === id && s.da_anno === a && s.da_mese === m) v -= s.importo;
    });
    return r2(v);
  }
  const speso = (a, m, id) => r2(movMese(a, m).filter(x => x.tipo === 'uscita' && x.ambito_id === id).reduce((t, x) => t + peso(x), 0));
  const arrivato = (a, m, id) => r2(movMese(a, m).filter(x => x.tipo === 'entrata' && x.ambito_id === id).reduce((t, x) => t + x.totale, 0));
  const accumula = id => { const g = (amb(id) || {}).gruppo; return g === 'plafond' || g === 'risparmio'; };
  // per gli ambiti che si accumulano: disponibile dall'inizio dell'anno fino al mese
  function cumul(a, m, id) {
    let dispo = 0, spe = 0;
    for (let k = 1; k <= m; k++) { dispo += budEff(a, k, id); spe += speso(a, k, id); }
    return { budget: r2(dispo), speso: r2(spe), residuo: r2(dispo - spe), meseSpeso: speso(a, m, id) };
  }
  function stato(a, m, id) {
    if (accumula(id)) { const c = cumul(a, m, id); return { budget: c.budget, speso: c.speso, residuo: c.residuo }; }
    const b = budEff(a, m, id), s = speso(a, m, id); return { budget: b, speso: s, residuo: r2(b - s) };
  }
  const deltaLiq = x => x.tipo === 'uscita' ? -x.conto : x.conto; // entrata e rimborso: + conto
  function liquidita(alData) {
    const d0 = S.imp.data_saldo;
    return r2(S.imp.saldo_iniziale + S.mov.filter(x => x.data >= d0 && x.data <= alData).reduce((t, x) => t + deltaLiq(x), 0));
  }
  const fineMeseISO = (a, m) => `${a}-${String(m).padStart(2, '0')}-${String(dim(a, m)).padStart(2, '0')}`;
  const sumG = (g, f) => byGroup(g).reduce((t, x) => t + f(x.id), 0);
  // uscite previste di un mese a budget (fisse + variabili + plafond; il risparmio resta sul conto)
  const usciteBudget = (a, m, eff = true) => ['fissa', 'variabile', 'plafond'].reduce((t, g) => t + sumG(g, id => eff ? budEff(a, m, id) : budBase(a, m, id)), 0);
  const entrateBudget = (a, m) => sumG('entrata', id => budBase(a, m, id));
  function fineMesePrevista(a, m) {
    const t = today(), fm = fineMeseISO(a, m);
    if (fm <= t) return liquidita(fm);
    const [ta, tm] = ym(t);
    if (cmpYM(a, m, ta, tm) > 0 || t < S.imp.data_saldo) {
      // mese futuro: parte dalla fine del mese precedente e applica il budget
      const [pa, pm] = nextYM(a, m, -1);
      const [sa, sm] = ym(S.imp.data_saldo);
      const base = cmpYM(pa, pm, sa, sm) < 0 ? S.imp.saldo_iniziale : fineMesePrevista(pa, pm);
      return r2(base + entrateBudget(a, m) - usciteBudget(a, m));
    }
    // mese in corso
    let v = liquidita(t);
    byGroup('entrata').forEach(e => { v += Math.max(0, budBase(a, m, e.id) - arrivato(a, m, e.id)); });
    byGroup('variabile').forEach(x => { v -= Math.max(0, budEff(a, m, x.id) - speso(a, m, x.id)); });
    byGroup('plafond').forEach(x => { v -= Math.max(0, budEff(a, m, x.id) - speso(a, m, x.id)); });
    byGroup('fissa').forEach(f => { const pagato = movMese(a, m).some(x => x.ambito_id === f.id && x.data <= t); if (!pagato) v -= budEff(a, m, f.id); }); // la quota dell'altra persona esce e rientra nel mese
    Object.values(daRegolare()).forEach(p => { v += p.totale; }); // quello che ti devono rientra entro fine mese
    return r2(v);
  }
  const fineAnnoPrevista = a => fineMesePrevista(a, 12);
  const pianoFineMese = (a, m) => { let v = S.imp.saldo_iniziale; for (let k = 1; k <= m; k++) v += entrateBudget(a, k) - usciteBudget(a, k, false); return r2(v); };
  function quotaGiorno(a, m) {
    const [ta, tm] = ym(today()); const c = cmpYM(a, m, ta, tm);
    if (c < 0) return 1; if (c > 0) return 0; return new Date().getDate() / dim(a, m);
  }
  function sforati(a, m) { return byGroup('variabile').map(x => ({ id: x.id, nome: x.nome, ...stato(a, m, x.id) })).filter(x => x.residuo < -0.004); }
  // Da regolare: quote dovute per persona, al netto dei rimborsi (assegnati dal più vecchio)
  function daRegolare() {
    const per = {};
    S.mov.filter(x => x.tipo === 'uscita' && x.quota_altro > 0 && x.condivisa_con).sort((a, b) => a.data.localeCompare(b.data))
      .forEach(x => { (per[x.condivisa_con] = per[x.condivisa_con] || { items: [], pagato: 0 }).items.push({ ...x, resto: x.quota_altro }); });
    S.mov.filter(x => x.tipo === 'rimborso' && x.condivisa_con).forEach(x => { (per[x.condivisa_con] = per[x.condivisa_con] || { items: [], pagato: 0 }).pagato += x.totale; });
    Object.values(per).forEach(p => { let pay = p.pagato; p.items.forEach(it => { const c = Math.min(pay, it.resto); it.resto = r2(it.resto - c); pay = r2(pay - c); }); p.items = p.items.filter(it => it.resto > 0.004); p.totale = r2(p.items.reduce((t, i) => t + i.resto, 0)); });
    return per;
  }
  const persone = () => { const s = new Set(['Sofia']); S.mov.forEach(x => x.condivisa_con && s.add(x.condivisa_con)); return [...s]; };

  // ---------- UI di base ----------
  let toastT = null;
  function toast(msg, undo) {
    const el = $('#toast'); el.innerHTML = `<span>${esc(msg)}</span>` + (undo ? '<button id="t-undo">Annulla</button>' : '');
    el.style.display = 'flex'; clearTimeout(toastT);
    if (undo) $('#t-undo').onclick = async () => { el.style.display = 'none'; await undo(); };
    toastT = setTimeout(() => { el.style.display = 'none'; }, 6000);
  }
  function renderOffline() {
    const n = queue().length; let el = $('#offline');
    if (!S.online || n) {
      if (!el) { el = document.createElement('div'); el.id = 'offline'; el.className = 'offline'; document.body.prepend(el); }
      el.textContent = S.online ? `Sincronizzazione in corso (${n})…` : `Offline: ${n} modifiche salvate sul telefono, le invio appena torna la rete`;
    } else if (el) el.remove();
  }
  const pill = (dark) => `<div class="pill"><button aria-label="Mese precedente" data-act="prev">‹</button><span>${MESI[S.m - 1]} ${S.a}</span><button aria-label="Mese successivo" data-act="next">›</button></div>`;
  const nav = () => `<nav class="tab">${[['home', 'Home'], ['mov', 'Movimenti'], ['+', ''], ['budget', 'Budget'], ['kpi', 'KPI']].map(([k, l]) => k === '+' ? '<button class="fab" aria-label="Aggiungi movimento" data-act="new">+</button>' : `<button class="${S.tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</nav>`;
  function go(tab) { S.tab = tab; S.form = null; S.sposta = null; render(); window.scrollTo(0, 0); }
  function render() {
    const app = $('#app');
    if (!S.user) { app.innerHTML = viewLogin(); bindLogin(); return; }
    if (!S.ready) { app.innerHTML = '<div class="login"><p class="muted">Carico i dati…</p></div>'; return; }
    if (S.form) { app.innerHTML = S.form.tipo === 'entrata' ? viewEntrata() : viewUscita(); bindForm(); return; }
    if (S.sposta) { app.innerHTML = viewSposta(); bindSposta(); return; }
    app.innerHTML = ({ home: viewHome, mov: viewMov, budget: viewBudget, kpi: viewKpi }[S.tab])() + nav();
    bindMain();
    renderOffline();
  }

  // ---------- login ----------
  function viewLogin() {
    return `<div class="login"><div style="font-size:13px;font-weight:700;letter-spacing:.12em;color:var(--blue-d)">ETF</div><h1 style="margin:0">Le tue finanze</h1>
      <div><label class="l" for="em">Email</label><input class="inp" id="em" type="email" autocomplete="username"></div>
      <div><label class="l" for="pw">Password</label><input class="inp" id="pw" type="password" autocomplete="current-password"></div>
      <button class="btn" id="go">Accedi</button><button class="btn sec" id="reg">Primo accesso? Crea l'account</button><p class="small muted" id="msg"></p></div>`;
  }
  function bindLogin() {
    const msg = t => { $('#msg').textContent = t; };
    $('#go').onclick = async () => { const { error } = await sb.auth.signInWithPassword({ email: $('#em').value.trim(), password: $('#pw').value }); if (error) msg('Accesso non riuscito: ' + error.message); };
    $('#reg').onclick = async () => {
      const pw = $('#pw').value; if (pw.length < 8) return msg('La password deve avere almeno 8 caratteri.');
      const { data, error } = await sb.auth.signUp({ email: $('#em').value.trim(), password: pw, options: { emailRedirectTo: location.origin } });
      if (error) return msg(error.message);
      msg(data.session ? '' : "Ti ho mandato un'email: tocca il link di conferma, poi torna qui e accedi.");
    };
  }

  // ---------- Home ----------
  function viewHome() {
    const a = S.a, m = S.m, t = today(), fm = fineMeseISO(a, m);
    const alData = fm < t ? fm : t;
    const liq = liquidita(alData < S.imp.data_saldo ? S.imp.data_saldo : alData);
    const ris = cumul(a, m, 'risparmio').residuo;
    const q = quotaGiorno(a, m), sf = sforati(a, m);
    const banner = sf.length ? `<button class="banner" data-act="fix" data-id="${sf[0].id}"><span>▲ ${esc(sf[0].nome)} oltre il budget di ${eur(-sf[0].residuo)}${sf.length > 1 ? ` (+${sf.length - 1})` : ''}</span><span>Sistema ›</span></button>` : '';
    const rows = byGroup('variabile').concat(byGroup('plafond')).map(x => ({ x, s: stato(a, m, x.id) }))
      .filter(({ s }) => s.budget > 0 || s.speso > 0)
      .map(({ x, s }) => {
        const over = s.residuo < -0.004, pl = x.gruppo === 'plafond';
        const w = s.budget > 0 ? Math.min(100, s.speso / s.budget * 100) : 100;
        const tick = !pl && q > 0 && q < 1 ? `<b style="left:${(q * 100).toFixed(1)}%"></b>` : '';
        const v = over ? `<span class="v warn">▲ ${eur(-s.residuo)} oltre</span>` : `<span class="v">${eur(s.residuo)} <small>di ${eur(s.budget)}</small></span>`;
        return `<div class="amb" data-act="detail" data-id="${x.id}"><div class="row"><span class="n">${esc(x.nome)}</span>${v}</div><div class="bar ${over ? 'over' : pl ? 'teal' : ''}"><i style="width:${w}%"></i>${tick}</div>${pl ? '<div class="small muted">si accumula sui mesi successivi</div>' : ''}</div>`;
      }).join('');
    const fisse = byGroup('fissa'); const fTot = r2(fisse.reduce((s, f) => s + budEff(a, m, f.id), 0));
    const fPag = fisse.filter(f => budEff(a, m, f.id) > 0 && movMese(a, m).some(x => x.ambito_id === f.id && x.data <= t)).length;
    const fN = fisse.filter(f => budEff(a, m, f.id) > 0).length;
    return `<div class="hero"><div class="row"><div class="brand">ETF</div>${pill()}</div>
      <div><div class="lbl">Liquidità</div><div class="big">${eur0(liq)}</div><div class="small" style="color:var(--navy-t);margin-top:4px">conto corrente${fm < t ? ' a fine mese' : ''}, calcolata dai movimenti</div></div>
      <div class="tiles"><div class="tile"><div class="small" style="color:var(--navy-t)">Risparmio</div><div class="v">${eur0(ris)}</div></div><div class="tile"><div class="small" style="color:var(--navy-t)">Fine mese prevista</div><div class="v">${eur0(fineMesePrevista(a, m))}</div></div></div></div>
      <div class="page">${banner}
      <div class="card" style="gap:16px"><div class="row"><h2>Spese per ambito</h2><span class="small muted">rimasti</span></div>${rows}
      <div class="row" style="font-size:14px"><span class="b">Spese fisse</span><span>${fN && fPag === fN ? '<b>✓ tutte addebitate</b>' : `<b>${fPag} di ${fN} addebitate</b>`} <span class="muted small">${eur0(fTot)}</span></span></div>
      <div class="row" style="border-top:1px solid var(--soft);padding-top:12px">${q > 0 && q < 1 ? `<span class="small muted" style="display:flex;align-items:center;gap:6px"><span style="display:inline-block;width:2px;height:12px;background:var(--navy)"></span>= oggi, giorno ${new Date().getDate()} di ${dim(a, m)}</span>` : '<span></span>'}<a href="#" data-tab="budget" class="b" style="font-size:13px">Tutti gli ambiti ›</a></div></div></div>`;
  }

  // ---------- Movimenti ----------
  function descr(x) {
    const p = [];
    if (x.tipo === 'entrata') p.push('Entrata');
    if (x.tipo === 'rimborso') p.push('Rimborso da ' + x.condivisa_con);
    const met = [['conto', 'Conto'], ['buoni', 'Buoni'], ['cash', 'Cash']].filter(([k]) => x[k] > 0);
    p.push(met.length > 1 ? met.map(([k, l]) => `${l} ${eur(x[k])}`).join(' + ') : (met[0] || [0, 'Conto'])[1]);
    if (x.quota_altro > 0) p.push(r2(x.quota_altro) === r2(x.totale) ? `tutto a ${x.condivisa_con}` : r2(x.quota_altro * 2) === r2(x.totale) ? `metà con ${x.condivisa_con}` : `${x.condivisa_con} ${eur(x.quota_altro)}`);
    if (x.nota && !x.auto) p.push(x.nota); if (x.auto) p.push('addebito automatico');
    return p.join(' · ');
  }
  function viewMov() {
    const f = S.filtro, q = f.q.toLowerCase();
    let list = movMese(S.a, S.m).slice().sort((a, b) => b.data.localeCompare(a.data) || (b.created_at || '').localeCompare(a.created_at || ''));
    if (f.tipo === 'entrate') list = list.filter(x => x.tipo !== 'uscita');
    if (f.tipo === 'condivise') list = list.filter(x => x.quota_altro > 0 || x.tipo === 'rimborso');
    if (f.ambito) list = list.filter(x => x.ambito_id === f.ambito);
    if (q) list = list.filter(x => (ambNome(x.ambito_id) + ' ' + (x.nota || '') + ' ' + eur(x.totale) + ' ' + (x.condivisa_con || '')).toLowerCase().includes(q));
    let html = '', day = '';
    const auto = !f.ambito && f.tipo === 'tutti' && !q ? list.filter(x => x.auto) : [];
    if (auto.length) list = list.filter(x => !x.auto);
    list.forEach(x => {
      if (x.data !== day) { day = x.data; const d = new Date(x.data + 'T12:00'); html += `<div class="day">${GG[d.getDay()]} ${d.getDate()} ${MS[d.getMonth()]}</div>`; }
      const sign = x.tipo === 'uscita' ? '−' : '+';
      html += `<div class="mov" data-act="edit" data-id="${x.id}"><div><div class="t">${esc(x.tipo === 'rimborso' ? 'Rimborso' : ambNome(x.ambito_id))}</div><div class="s">${esc(descr(x))}</div></div><div class="a ${x.tipo === 'uscita' ? '' : 'pos'}">${sign}${fmtIn(x.totale)}</div></div>`;
    });
    if (auto.length) {
      const tot = r2(auto.reduce((t, x) => t + x.totale, 0));
      html += `<button class="grp" data-act="fisse"><span><span class="t" style="font-size:14px;font-weight:600">${S.showFisse ? '▾' : '▸'} Spese fisse automatiche (${auto.length})</span></span><span class="a" style="font-size:14px;font-weight:700">−${fmtIn(tot)}</span></button>`;
      if (S.showFisse) auto.forEach(x => { const d = new Date(x.data + 'T12:00'); html += `<div class="mov" data-act="edit" data-id="${x.id}"><div><div class="t">${esc(ambNome(x.ambito_id))}</div><div class="s">${d.getDate()} ${MS[d.getMonth()]} · Conto${x.quota_altro > 0 ? ` · metà con ${esc(x.condivisa_con)}` : ''}</div></div><div class="a">−${fmtIn(x.totale)}</div></div>`; });
    }
    if (!list.length && !auto.length) html = '<p class="small muted" style="padding:12px 0">Nessun movimento.</p>';
    const reg = daRegolare();
    const regHtml = Object.entries(reg).filter(([, p]) => p.totale > 0).map(([chi, p]) => `<div class="card" style="gap:6px"><h2>Da regolare con ${esc(chi)}</h2><div class="small muted">spunta quando l'hai messa su Splitty</div>
      ${p.items.map(it => { const d = new Date(it.data + 'T12:00'); return `<label class="chk"><input type="checkbox" data-act="splitty" data-id="${it.id}" ${it.caricata_splitty ? 'checked' : ''}><span style="flex:1">${esc(ambNome(it.ambito_id))} · ${d.getDate()} ${MS[d.getMonth()]}${it.resto < it.quota_altro ? ' · residuo' : ''}</span><b>${eur(it.resto, 2)}</b></label>`; }).join('')}
      <div class="row" style="border-top:1px solid var(--soft);padding-top:8px;font-size:14px"><b>${esc(chi)} ti deve</b><b>${eur(p.totale, 2)}</b></div>
      <button class="btn sec" style="height:44px" data-act="pagato" data-chi="${esc(chi)}">${esc(chi)} ha pagato…</button></div>`).join('');
    const opts = byGroup('variabile').concat(byGroup('plafond'), byGroup('fissa'), byGroup('entrata')).map(x => `<option value="${x.id}" ${f.ambito === x.id ? 'selected' : ''}>${esc(x.nome)}</option>`).join('');
    return `<div class="hdr"><h1>Movimenti</h1>${pill()}</div><div class="page" style="padding-top:4px">
      <div style="display:flex;gap:8px"><input class="inp" id="q" placeholder="🔍  Cerca ambito, nota, importo" value="${esc(f.q)}" style="flex:1;min-width:0;height:40px;border-radius:12px"><button class="chip act" data-act="xls" style="border-radius:12px;height:40px">⤓ Excel</button></div>
      <div class="chips scroll">${[['tutti', 'Tutti'], ['entrate', 'Entrate'], ['condivise', 'Condivise']].map(([k, l]) => `<button class="chip ${f.tipo === k ? 'on' : ''}" data-act="ftipo" data-k="${k}">${l}</button>`).join('')}
      <select class="chip" id="famb" aria-label="Categoria"><option value="">Categoria ▾</option>${opts}</select></div>
      <div class="list">${html}</div>${regHtml}</div>`;
  }

  // ---------- Budget ----------
  function viewBudget() {
    const a = S.a, m = S.m, anno = S.bmode === 'anno';
    const val = (id, f) => anno ? r2(Array.from({ length: 12 }, (_, k) => f(a, k + 1, id)).reduce((s, v) => s + v, 0)) : f(a, m, id);
    const row = (x, b, s, res, cls = '') => `<tr class="click ${cls}" data-act="bedit" data-id="${x.id}"><td>${esc(x.nome)}</td><td>${eur0(b).replace(' €', '')}</td><td>${s === null ? '—' : eur0(s).replace(' €', '')}</td><td>${res}</td></tr>`;
    const resCell = v => v < -0.5 ? `<b class="warn">▲ ${eur0(v).replace(' €', '')}</b>` : Math.abs(v) < 0.5 ? '✓ 0' : eur0(v).replace(' €', '');
    const ent = byGroup('entrata').filter(x => val(x.id, budBase) || val(x.id, arrivato)).map(x => { const b = val(x.id, budBase), ar = val(x.id, arrivato); return row(x, b, ar || null, ar >= b - 0.5 ? '✓' : eur0(b - ar).replace(' €', '')); }).join('');
    const fis = byGroup('fissa').filter(x => val(x.id, budEff) || val(x.id, speso)).map(x => { const b = val(x.id, budEff), s = val(x.id, speso); return row({ ...x, nome: x.nome + (x.giorno_addebito ? ` · ${x.giorno_addebito}` : ' · a mano') }, b, s, resCell(b - s)); }).join('');
    const vari = byGroup('variabile').filter(x => val(x.id, budEff) || val(x.id, speso)).map(x => { const b = val(x.id, budEff), s = val(x.id, speso); return row(x, b, s, resCell(b - s), b - s < -0.5 ? 'warnrow' : ''); }).join('');
    const acc = byGroup('plafond').concat(byGroup('risparmio')).map(x => { const c = cumul(a, anno ? 12 : m, x.id); return `<tr class="click" data-act="bedit" data-id="${x.id}"><td>${esc(x.nome)}</td><td>${eur0(c.budget).replace(' €', '')}</td><td>${eur0(c.speso).replace(' €', '')}</td><td><b>${eur0(c.residuo).replace(' €', '')}</b></td></tr>`; }).join('');
    const tbl = (titolo, cols, body) => body ? `<div class="bcard"><table class="bt"><tr><th>${titolo}</th>${cols.map(c => `<th>${c}</th>`).join('')}</tr>${body}</table></div>` : '';
    return `<div class="hdr"><h1>Budget</h1>${pill()}</div><div class="page" style="padding-top:4px">
      <div class="chips scroll"><button class="chip ${!anno ? 'on' : ''}" data-act="bmode" data-k="mese">Mese</button><button class="chip ${anno ? 'on' : ''}" data-act="bmode" data-k="anno">Anno</button><button class="chip" data-act="sposta">⇄ Sposta</button><button class="chip act" data-act="xls">⤓ Excel</button></div>
      ${tbl('ENTRATE', ['Previsto', 'Arrivato', 'Manca'], ent)}
      ${tbl('FISSE', ['Budget', 'Speso', 'Residuo'], fis)}
      ${tbl('VARIABILI', ['Budget', 'Speso', 'Residuo'], vari)}
      <div class="dark"><table class="bt"><tr><th>ACCUMULATI</th><th>Disponibile</th><th>Usato</th><th>Resta</th></tr>${acc}</table></div>
      <p class="small muted">Tocca una riga per cambiare il budget. Gli importi del mese tengono conto degli spostamenti.</p></div>`;
  }

  // ---------- KPI ----------
  function viewKpi() {
    const a = S.a, m = S.m, anno = S.kmode === 'anno';
    const t = today(); const [ta, tm] = ym(t);
    const mesiTrasc = cmpYM(a, 12, ta, tm) <= 0 ? 12 : cmpYM(a, 1, ta, tm) > 0 ? 0 : tm;
    const ks = anno ? Array.from({ length: Math.max(1, mesiTrasc) }, (_, k) => k + 1) : [m];
    const vb = r2(ks.reduce((s, k) => s + sumG('variabile', id => budEff(a, k, id)), 0));
    const vs = r2(ks.reduce((s, k) => s + sumG('variabile', id => speso(a, k, id)), 0));
    const giorni = anno ? ks.reduce((s, k) => s + (k === tm && a === ta ? new Date().getDate() : dim(a, k)), 0) : Math.max(1, Math.round(quotaGiorno(a, m) * dim(a, m)));
    const qtxt = anno ? '' : ` · mese al ${Math.round(quotaGiorno(a, m) * 100)}%`;
    const plaf = cumul(a, anno ? Math.max(1, mesiTrasc) : m, 'plafond').residuo;
    // grafico
    const W = 340, H = 140, P = 22;
    const prev = Array.from({ length: 12 }, (_, k) => pianoFineMese(a, k + 1));
    const real = []; for (let k = 1; k <= 12; k++) { const fm = fineMeseISO(a, k); if (fm <= t) real.push(liquidita(fm)); else if (k === tm && a === ta) { real.push(liquidita(t)); break; } else break; }
    const all = prev.concat(real, [S.imp.saldo_iniziale]); const mx = Math.max(...all) * 1.05, mn = Math.min(...all) * 0.9;
    const X = k => P + (W - P - 6) * k / 11, Y = v => 8 + (H - 28) * (1 - (v - mn) / (mx - mn || 1));
    const pathP = prev.map((v, k) => `${k ? 'L' : 'M'}${X(k).toFixed(1)},${Y(v).toFixed(1)}`).join('');
    const pathR = real.map((v, k) => `${k ? 'L' : 'M'}${X(k).toFixed(1)},${Y(v).toFixed(1)}`).join('');
    const minP = prev.reduce((b, v, k) => v < b.v ? { v, k } : b, { v: Infinity, k: 0 });
    const ticks = [mn, (mn + mx) / 2, mx].map(v => `<text x="0" y="${Y(v) + 3}">${(v / 1000).toFixed(1).replace('.', ',')}</text><line x1="${P}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}" stroke="#EEF0F3"/>`).join('');
    const lab = MS.map((s, k) => `<text x="${X(k) - 6}" y="${H - 4}">${s[0].toUpperCase()}</text>`).join('');
    const chart = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Liquidità reale e prevista">${ticks}${lab}<path d="${pathP}" fill="none" stroke="#8A93A3" stroke-width="2" stroke-dasharray="5 4"/>${pathR ? `<path d="${pathR}" fill="none" stroke="#2563EB" stroke-width="3"/><circle cx="${X(real.length - 1)}" cy="${Y(real[real.length - 1])}" r="4" fill="#2563EB"/>` : ''}</svg>`;
    // tabella sforamenti nell'anno
    const nm = Math.max(1, mesiTrasc || 1);
    const sfo = byGroup('variabile').map(x => { let n = 0, tot = 0; for (let k = 1; k <= nm; k++) { const r = budEff(a, k, x.id) - speso(a, k, x.id); if (r < -0.004) { n++; tot -= r; } } return { x, n, tot }; }).filter(o => budBase(a, 1, o.x.id) > 0 || o.n);
    const nSpo = S.spo.filter(s => s.da_anno === a || s.a_anno === a).length;
    return `<div class="hdr"><h1>KPI ${a}</h1><div class="seg" style="width:170px"><button class="${!anno ? 'on' : ''}" data-act="kmode" data-k="mese">Mese</button><button class="${anno ? 'on' : ''}" data-act="kmode" data-k="anno">Anno</button></div></div>
      <div class="page" style="padding-top:4px">${!anno ? `<div class="row">${pill()}</div>` : ''}
      <div class="kpis"><div class="kpi"><div class="small muted">Saldo previsto 31/12</div><div class="v">${eur0(fineAnnoPrevista(a))}</div><div class="small muted">con il plafond usato tutto</div></div>
      <div class="kpi"><div class="small muted">Plafond da parte</div><div class="v">${eur0(plaf)}</div><div class="small muted">se non lo usi resta risparmio</div></div>
      <div class="kpi"><div class="small muted">Spese variabili</div><div class="v">${vb ? Math.round(vs / vb * 100) : 0}%</div><div class="small muted">del budget ${anno ? 'da inizio anno' : 'di ' + MESI[m - 1].toLowerCase()}${qtxt}</div></div>
      <div class="kpi"><div class="small muted">Media al giorno</div><div class="v">${eur0(vs / Math.max(1, giorni))}</div><div class="small muted">spese variabili</div></div></div>
      <div class="card"><div class="row"><h2>Andamento liquidità</h2><span class="small muted">migliaia di €</span></div>${chart}
      <div class="small muted">━ reale &nbsp; ┅ previsto &nbsp; minimo previsto: ${MS[minP.k]} ${eur0(minP.v)}</div></div>
      <div class="card"><h2>Ambiti fuori budget nell'anno</h2><table class="bt"><tr><th>Ambito</th><th>Mesi sforati</th><th>Totale</th></tr>${sfo.map(o => `<tr><td class="b">${esc(o.x.nome)}</td><td>${o.n} su ${nm}</td><td>${o.n ? `<b class="warn">▲ +${eur0(o.tot)}</b>` : '✓'}</td></tr>`).join('')}</table>
      <div class="small muted" style="border-top:1px solid var(--soft);padding-top:8px">Spostamenti di budget nell'anno: ${nSpo}</div></div></div>`;
  }

  // ---------- Form uscita / entrata ----------
  function newForm(tipo, x) {
    const d = today() < S.imp.data_saldo ? S.imp.data_saldo : today();
    if (x) {
      const mode = x.quota_altro <= 0 ? 'meta' : r2(x.quota_altro) === r2(x.totale) ? 'tutto' : r2(x.quota_altro * 2) === r2(x.totale) ? 'meta' : 'perc';
      S.form = { id: x.id, tipo: x.tipo === 'entrata' ? 'entrata' : 'uscita', data: x.data, totale: x.totale, ambito: x.ambito_id, conto: x.conto, buoni: x.buoni, cash: x.cash, contoEdited: true, cond: x.quota_altro > 0, con: x.condivisa_con || 'Sofia', split: mode, perc: x.totale ? Math.round(x.quota_altro / x.totale * 100) : 50, nota: x.nota || '', showNota: !!x.nota, dove: x.cash > 0 ? 'cash' : 'conto', orig: x };
    } else S.form = { tipo, data: d, totale: 0, ambito: tipo === 'entrata' ? 'stipendio' : null, conto: 0, buoni: 0, cash: 0, contoEdited: false, cond: false, con: 'Sofia', split: 'meta', perc: 50, nota: '', showNota: false, dove: 'conto' };
    render(); window.scrollTo(0, 0);
  }
  const quota = f => !f.cond ? 0 : f.split === 'tutto' ? f.totale : f.split === 'meta' ? r2(f.totale / 2) : r2(f.totale * (f.perc || 0) / 100);
  function formHead(f) {
    return `<div class="fhdr"><button class="lnk" data-act="cancel">‹ Annulla</button>
      <div class="seg" style="width:190px;padding:3px"><button class="${f.tipo === 'uscita' ? 'on' : ''}" data-act="ftype" data-k="uscita" style="height:34px">Uscita</button><button class="${f.tipo === 'entrata' ? 'on' : ''}" data-act="ftype" data-k="entrata" style="height:34px">Entrata</button></div><span style="min-width:64px"></span></div>`;
  }
  function amountCard(f, lbl, color) {
    return `<div class="card" style="text-align:center;gap:6px"><label class="small muted" for="tot">${lbl}</label>
      <input id="tot" class="amount" inputmode="decimal" placeholder="0,00" value="${fmtIn(f.totale)}" style="color:${color}" autocomplete="off">
      <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap"><input type="date" id="dt" class="chip" value="${f.data}" aria-label="Data">${f.showNota ? '' : '<button class="chip" data-act="shownota">+ nota</button>'}</div>
      ${f.showNota ? `<input class="inp" id="nota" placeholder="Nota (facoltativa)" value="${esc(f.nota)}">` : ''}</div>`;
  }
  const payTotal = f => r2(f.conto + f.buoni + f.cash);
  const formOk = f => f.tipo === 'entrata' ? (f.totale > 0 && !!f.ambito) : (f.totale > 0 && !!f.ambito && Math.abs(payTotal(f) - f.totale) < 0.005 && quota(f) <= f.totale + 0.001);
  function payMsg(f) {
    const pt = payTotal(f);
    return f.totale > 0 && Math.abs(pt - f.totale) >= 0.005 ? `<span class="small warn">▲ la somma fa ${eur(pt, 2)}</span>` : f.totale > 0 ? `<span class="small muted">✓ totale ${eur(f.totale, 2)}</span>` : '';
  }
  function quotaBox(f) { return `<div class="b">${esc(f.con)} ti deve ${eur(quota(f), 2)}</div><div class="small muted">va nell'elenco "Da regolare" per Splitty</div>`; }
  function impatto(f) {
    if (!f.ambito || !(f.totale > 0)) return '';
    const q = quota(f), pesoB = Math.max(0, r2(f.totale - q - f.buoni));
    const [a, m] = ym(f.data); const st = stato(a, m, f.ambito);
    const prima = f.id && f.orig.ambito_id === f.ambito && f.orig.data.slice(0, 7) === f.data.slice(0, 7) ? peso(f.orig) : 0;
    const dopo = r2(st.speso - prima + pesoB), res = r2(st.budget - dopo), w = st.budget > 0 ? Math.min(100, dopo / st.budget * 100) : 100;
    return `<div class="card" style="gap:8px"><div class="h3">Quanto pesa sul tuo budget</div>
      <div class="row small muted"><span>Totale</span><span>${eur(f.totale, 2)}</span></div>
      ${q > 0 ? `<div class="row small muted"><span>− quota di ${esc(f.con)}</span><span>${eur(q, 2)}</span></div>` : ''}
      ${f.buoni > 0 ? `<div class="row small muted"><span>− buoni pasto</span><span>${eur(f.buoni, 2)}</span></div>` : ''}
      <div class="row" style="font-size:15px;font-weight:700;border-top:1px solid var(--soft);padding-top:8px"><span>Sul budget</span><span>${eur(pesoB, 2)}</span></div>
      <div class="row small"><span class="muted">${esc(ambNome(f.ambito))} dopo il salvataggio</span><span>${res < -0.004 ? `<b class="warn">▲ ${eur(-res)} oltre</b>` : `<b>${eur(res)}</b> <span class="muted">rimasti</span>`}</span></div>
      <div class="bar ${res < -0.004 ? 'over' : ''}"><i style="width:${w}%"></i></div></div>`;
  }
  function entrataInfo(f) {
    if (!f.ambito) return '';
    const [a, m] = ym(f.data), prev = budBase(a, m, f.ambito), gia = r2(arrivato(a, m, f.ambito) - (f.id && f.orig.ambito_id === f.ambito ? f.orig.totale : 0)), diff = r2(gia + f.totale - prev);
    return `<div class="card" style="gap:6px"><div class="row" style="font-size:14px"><span>${esc(ambNome(f.ambito))} previsto a ${MESI[m - 1].toLowerCase()}</span><b>${eur(prev)}</b></div>${gia ? `<div class="row" style="font-size:14px"><span>Già arrivato</span><b>${eur(gia)}</b></div>` : ''}<div class="row" style="font-size:14px"><span>Differenza</span><b>${Math.abs(diff) < 0.5 ? '✓ 0 €' : (diff > 0 ? '▲ +' : '▼ ') + eur(diff)}</b></div></div>`;
  }
  function updateLive() {
    const f = S.form; if (!f) return;
    const set = (id, h) => { const el = $('#' + id); if (el) el.innerHTML = h; };
    if (f.tipo === 'uscita') { set('paymsg', payMsg(f)); set('quotabox', quotaBox(f)); set('impatto', impatto(f)); }
    else set('einfo', entrataInfo(f));
    const ok = formOk(f); document.querySelectorAll('[data-act=save]').forEach(b => { b.disabled = !ok; });
  }
  function viewUscita() {
    const f = S.form, ok = formOk(f);
    const tiles = byGroup('variabile').concat(byGroup('plafond')).map(x => `<button class="tileb ${f.ambito === x.id ? 'on' : ''}" data-act="amb" data-id="${x.id}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[x.id] || ICON.altro}"/></svg>${f.ambito === x.id ? '✓ ' : ''}${esc(x.id === 'spesa' ? 'Spesa' : x.id === 'plafond' ? 'Plafond' : x.nome)}</button>`).join('');
    const fisse = byGroup('fissa'); const isFissa = fisse.some(x => x.id === f.ambito);
    const pay = [['conto', 'Conto corrente'], ['buoni', 'Buoni pasto'], ['cash', 'Cash']].map(([k, l]) => `<div><label class="l" for="p-${k}">${k === 'conto' ? 'Conto' : l}</label><input class="inp" id="p-${k}" inputmode="decimal" value="${fmtIn(f[k])}" placeholder="0,00" autocomplete="off"></div>`).join('');
    return formHead(f) + `<div class="page form" style="padding-top:4px">${amountCard(f, 'Importo totale', 'var(--ink)')}
      <div class="card"><div class="h3">Ambito</div><div class="grid4">${tiles}</div>
        <select class="chip" id="fissa" aria-label="Spesa fissa" style="${isFissa ? 'border:2px solid var(--blue-d);color:var(--blue-d);font-weight:700' : ''}"><option value="">Spesa fissa ▾</option>${fisse.map(x => `<option value="${x.id}" ${f.ambito === x.id ? 'selected' : ''}>${esc(x.nome)}</option>`).join('')}</select></div>
      <div class="card"><div class="row"><div class="h3">Come hai pagato</div><span id="paymsg">${payMsg(f)}</span></div><div class="grid3">${pay}</div></div>
      <div class="card"><div class="row"><label class="h3" for="cond">Spesa condivisa</label><input id="cond" type="checkbox" ${f.cond ? 'checked' : ''} style="width:24px;height:24px;accent-color:var(--blue)"></div>
        ${f.cond ? `<div class="row"><span class="muted">Con</span><select class="chip" id="con">${persone().map(p => `<option ${p === f.con ? 'selected' : ''}>${esc(p)}</option>`).join('')}<option value="__new">+ altra persona</option></select></div>
        <div class="small muted">Come si divide</div><div class="seg">${[['meta', 'Metà'], ['tutto', 'Tutto a ' + (f.con === 'Sofia' ? 'lei' : f.con)], ['perc', 'Altro %']].map(([k, l]) => `<button class="${f.split === k ? 'on' : ''}" data-act="split" data-k="${k}">${esc(l)}</button>`).join('')}</div>
        ${f.split === 'perc' ? `<div class="row"><label class="small muted" for="perc">Quota di ${esc(f.con)} (%)</label><input class="inp" id="perc" inputmode="numeric" value="${f.perc}" style="width:90px"></div>` : ''}
        <div id="quotabox" style="background:var(--bg);border-radius:12px;padding:10px 12px">${quotaBox(f)}</div>` : ''}</div>
      <div id="impatto">${impatto(f)}</div>
      ${f.id ? '<button class="btn danger" data-act="del">Elimina movimento</button>' : ''}</div>
      <div class="bottom"><div class="in ${f.id ? 'one' : ''}">${f.id ? '' : `<button class="btn sec" data-act="save" data-k="again" ${ok ? '' : 'disabled'}>Salva e nuova</button>`}<button class="btn" data-act="save" ${ok ? '' : 'disabled'}>${f.id ? 'Salva modifiche' : 'Salva spesa'}</button></div></div>`;
  }
  function viewEntrata() {
    const f = S.form, ok = formOk(f);
    const tiles = byGroup('entrata').map(x => `<button class="tileb big ${f.ambito === x.id ? 'on' : ''}" data-act="amb" data-id="${x.id}">${f.ambito === x.id ? '✓ ' : ''}${esc(x.nome)}</button>`).join('');
    return formHead(f) + `<div class="page form" style="padding-top:4px">${amountCard(f, 'Importo', 'var(--blue-d)')}
      <div class="card"><div class="h3">Tipo</div><div class="grid2">${tiles}</div></div>
      <div class="card"><div class="h3">Dove arriva</div><div class="seg"><button class="${f.dove === 'conto' ? 'on' : ''}" data-act="dove" data-k="conto">Conto corrente</button><button class="${f.dove === 'cash' ? 'on' : ''}" data-act="dove" data-k="cash">Cash</button></div></div>
      <div id="einfo">${entrataInfo(f)}</div>
      ${f.id ? '<button class="btn danger" data-act="del">Elimina movimento</button>' : ''}</div>
      <div class="bottom"><div class="in one"><button class="btn" data-act="save" ${ok ? '' : 'disabled'}>${f.id ? 'Salva modifiche' : 'Salva entrata'}</button></div></div>`;
  }
  function readForm() {
    const f = S.form; if (!f) return;
    const tot = $('#tot'); if (tot) f.totale = num(tot.value);
    const dt = $('#dt'); if (dt && dt.value) f.data = dt.value;
    const nt = $('#nota'); if (nt) f.nota = nt.value;
    if (f.tipo === 'uscita') {
      ['conto', 'buoni', 'cash'].forEach(k => { const el = $('#p-' + k); if (el) f[k] = num(el.value); });
      const pc = $('#perc'); if (pc) f.perc = Math.max(0, Math.min(100, parseInt(pc.value, 10) || 0));
    }
  }
  function bindForm() {
    const f = S.form;
    const rerender = () => { const y = window.scrollY; render(); window.scrollTo(0, y); };
    const setIn = (id, v) => { const el = $('#' + id); if (el && document.activeElement !== el) el.value = fmtIn(v); };
    const balance = () => { if (f.tipo === 'uscita' && !f.contoEdited) { f.conto = Math.max(0, r2(f.totale - f.buoni - f.cash)); setIn('p-conto', f.conto); } };
    const tot = $('#tot');
    if (tot) {
      if (!f.totale && !f.id) setTimeout(() => tot.focus(), 60);
      tot.addEventListener('input', () => { f.totale = num(tot.value); balance(); updateLive(); });
      tot.addEventListener('blur', () => { tot.value = fmtIn(f.totale); });
    }
    ['conto', 'buoni', 'cash'].forEach(k => { const el = $('#p-' + k); if (!el) return;
      el.addEventListener('input', () => { f[k] = num(el.value); if (k === 'conto') f.contoEdited = true; else balance(); updateLive(); });
      el.addEventListener('blur', () => { el.value = fmtIn(f[k]); }); });
    const nt = $('#nota'); if (nt) nt.addEventListener('input', () => { f.nota = nt.value; });
    const pc = $('#perc'); if (pc) pc.addEventListener('input', () => { f.perc = Math.max(0, Math.min(100, parseInt(pc.value, 10) || 0)); updateLive(); });
    const dt = $('#dt'); if (dt) dt.addEventListener('change', () => { if (dt.value) f.data = dt.value; updateLive(); });
    const cond = $('#cond'); if (cond) cond.addEventListener('change', () => { f.cond = cond.checked; rerender(); });
    const con = $('#con'); if (con) con.addEventListener('change', () => { if (con.value === '__new') { const n = (prompt('Nome della persona') || '').trim(); if (n) f.con = n; } else f.con = con.value; rerender(); });
    const fs = $('#fissa'); if (fs) fs.addEventListener('change', () => { if (fs.value) f.ambito = fs.value; rerender(); });
    document.querySelectorAll('button[data-act]').forEach(el => el.addEventListener('click', async ev => {
      const act = el.dataset.act; ev.preventDefault();
      if (act === 'cancel') { S.form = null; render(); }
      else if (act === 'ftype') { if (f.tipo !== el.dataset.k && !f.id) newForm(el.dataset.k); }
      else if (act === 'amb') { f.ambito = el.dataset.id; rerender(); }
      else if (act === 'shownota') { f.showNota = true; rerender(); setTimeout(() => $('#nota') && $('#nota').focus(), 30); }
      else if (act === 'split') { f.split = el.dataset.k; rerender(); }
      else if (act === 'dove') { f.dove = el.dataset.k; rerender(); }
      else if (act === 'del') await delMov(f.orig);
      else if (act === 'save') { if (formOk(f)) await saveForm(el.dataset.k === 'again'); }
    }));
  }
  async function saveForm(again) {
    const f = S.form; const uid = S.user.id;
    const base = f.id ? f.orig : { id: uuid(), user_id: uid, created_at: new Date().toISOString(), auto: false, caricata_splitty: false };
    let row;
    if (f.tipo === 'entrata') row = { ...base, data: f.data, tipo: 'entrata', ambito_id: f.ambito, totale: f.totale, conto: f.dove === 'conto' ? f.totale : 0, cash: f.dove === 'cash' ? f.totale : 0, buoni: 0, condivisa_con: null, quota_altro: 0, nota: f.nota || null, deleted_at: null };
    else { const q = quota(f); row = { ...base, data: f.data, tipo: 'uscita', ambito_id: f.ambito, totale: f.totale, conto: f.conto, buoni: f.buoni, cash: f.cash, condivisa_con: q > 0 ? f.con : null, quota_altro: q, nota: f.nota || null, deleted_at: null }; }
    const prima = f.id ? { ...f.orig } : null;
    applyLocal('movimenti', row); await write('movimenti', row);
    const [a, m] = ym(row.data); S.a = a; S.m = m;
    const msg = f.tipo === 'entrata' ? 'Entrata salvata' : 'Spesa salvata';
    const undo = async () => { if (prima) { applyLocal('movimenti', prima); await write('movimenti', prima); } else { const d = { ...row, deleted_at: new Date().toISOString() }; applyLocal('movimenti', d); await write('movimenti', d); } render(); };
    if (again) { newForm(f.tipo); toast(msg, undo); }
    else {
      S.form = null; const sf = f.tipo === 'uscita' ? sforati(a, m).find(x => x.id === row.ambito_id) : null;
      render(); toast(sf ? `${msg} · ▲ ${sf.nome} oltre di ${eur(-sf.residuo)}` : msg, undo);
    }
  }
  async function delMov(x) {
    if (x.auto) { S.autoTomb = (S.autoTomb || []).concat(x.ambito_id + x.data.slice(0, 7)); }
    const d = { ...x, deleted_at: new Date().toISOString() }; applyLocal('movimenti', d); await write('movimenti', d);
    S.form = null; render(); toast('Movimento eliminato', async () => { const r = { ...x, deleted_at: null }; applyLocal('movimenti', r); await write('movimenti', r); render(); });
  }

  // ---------- Sposta budget ----------
  function openSposta(versoId, importo) {
    const [na, nm] = nextYM(S.a, S.m);
    S.sposta = { importo: importo || 0, verso: versoId || 'risparmio', da: versoId === 'plafond' ? null : 'plafond|' + S.a + '|' + S.m, auto: !!importo, na, nm };
    render(); window.scrollTo(0, 0);
  }
  function viewSposta() {
    const p = S.sposta, a = S.a, m = S.m, [na, nm] = [p.na, p.nm];
    const sources = [];
    const add = (id, aa, mm, label, badge) => { if (id === p.verso && aa === a && mm === m) return; const res = stato(aa, mm, id).residuo; sources.push({ key: `${id}|${aa}|${mm}`, label, res, badge }); };
    add('plafond', a, m, 'Plafond risparmio', 'CONSIGLIATO');
    byGroup('variabile').forEach(x => { if (stato(a, m, x.id).residuo > 0.5) add(x.id, a, m, x.nome); });
    if (amb(p.verso) && amb(p.verso).gruppo === 'variabile' && na === a) add(p.verso, na, nm, `${ambNome(p.verso)} di ${MESI[nm - 1].toLowerCase()}`);
    add('risparmio', a, m, 'Risparmio');
    if (!p.da && sources[0]) p.da = sources[0].key;
    const [did, da, dm] = (p.da || '||').split('|'); const src = sources.find(s => s.key === p.da);
    const vSt = stato(a, m, p.verso);
    const opts = sources.map(s => `<label class="opt ${p.da === s.key ? 'on' : ''}"><input type="radio" name="da" value="${s.key}" ${p.da === s.key ? 'checked' : ''}><span style="flex:1;font-size:14px;font-weight:600">${esc(s.label)}${s.badge ? `<span class="badge">${s.badge}</span>` : ''}</span><span class="small muted">${eur(s.res)}</span></label>`).join('');
    const versi = byGroup('variabile').concat(byGroup('plafond'), byGroup('risparmio'), byGroup('fissa'));
    const ok = p.importo > 0 && src;
    return `<div class="fhdr"><button class="lnk" data-act="cancel">‹ Indietro</button><h1>Sposta budget</h1><span style="min-width:64px"></span></div>
      <div class="page form" style="padding-top:4px">
      <div class="card" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;align-items:end"><div><label class="small muted" for="imp">Importo</label><input id="imp" class="inp" inputmode="decimal" value="${fmtIn(p.importo)}" style="font-size:24px;font-weight:700;height:48px"></div>
      <div><label class="small muted" for="verso">Verso</label><select id="verso" class="inp" style="font-weight:700">${versi.map(x => `<option value="${x.id}" ${p.verso === x.id ? 'selected' : ''}>${esc(x.nome)}</option>`).join('')}</select></div></div>
      ${p.auto ? `<div class="note">▲ Proposto perché ${esc(ambNome(p.verso))} è oltre il budget. Puoi cambiare importo, origine e destinazione.</div>` : ''}
      <div class="card" style="gap:6px"><div class="h3">Prendi da · ${MESI[m - 1]}</div>${opts}</div>
      <div id="eff">${ok ? `<div class="card" style="gap:6px;font-size:14px"><div class="row"><span>${esc(src.label)}</span><b>${eur(src.res)} → ${eur(src.res - p.importo)}</b></div><div class="row"><span>${esc(ambNome(p.verso))}</span><b>${vSt.residuo < 0 ? '▲ ' : ''}${eur(vSt.residuo)} → ${eur(vSt.residuo + p.importo)}</b></div>${src.res - p.importo < -0.004 ? '<div class="small warn">▲ L\'origine va sotto zero: lo sforamento si sposta lì.</div>' : ''}<div class="small muted">Si annulla dal messaggio che compare dopo la conferma.</div></div>` : ''}</div>
      </div><div class="bottom"><div class="in one" id="gowrap"><button class="btn" data-act="go" ${ok ? '' : 'disabled'}>Sposta ${p.importo ? eur(p.importo) : ''}</button></div></div>`;
  }
  function bindSposta() {
    const p = S.sposta;
    const rd = () => { p.importo = num($('#imp').value); };
    $('#imp').addEventListener('input', () => {
      rd(); const tmp = document.createElement('div'); tmp.innerHTML = viewSposta();
      $('#eff').innerHTML = $('#eff', tmp).innerHTML; $('#gowrap').innerHTML = $('#gowrap', tmp).innerHTML;
      $('#gowrap [data-act=go]').addEventListener('click', goSposta);
    });
    $('#verso').addEventListener('change', e => { rd(); p.verso = e.target.value; p.da = null; p.auto = false; render(); });
    document.querySelectorAll('input[name=da]').forEach(r => r.addEventListener('change', () => { rd(); p.da = r.value; render(); }));
    async function goSposta(ev) {
        if (ev) ev.preventDefault(); rd(); if (!(p.importo > 0) || !p.da) return;
        const [did, da, dm] = p.da.split('|');
        const row = { id: uuid(), user_id: S.user.id, data: today(), importo: p.importo, da_ambito: did, da_anno: +da, da_mese: +dm, a_ambito: p.verso, a_anno: S.a, a_mese: S.m, nota: null, created_at: new Date().toISOString(), deleted_at: null };
        applyLocal('spostamenti', row); await write('spostamenti', row); S.sposta = null; render();
        toast(`Spostati ${eur(p.importo)} da ${ambNome(did)} a ${ambNome(p.verso)}`, async () => { const d = { ...row, deleted_at: new Date().toISOString() }; applyLocal('spostamenti', d); await write('spostamenti', d); render(); });
    }
    $('[data-act=cancel]').addEventListener('click', ev => { ev.preventDefault(); S.sposta = null; render(); });
    $('[data-act=go]').addEventListener('click', goSposta);
  }

  // ---------- fogli (bottom sheet) ----------
  function sheet(html, bind) {
    const bg = document.createElement('div'); bg.className = 'sheet-bg'; bg.innerHTML = `<div class="sheet" role="dialog">${html}</div>`;
    document.body.appendChild(bg); const close = () => bg.remove();
    bg.addEventListener('click', e => { if (e.target === bg) close(); });
    bind(bg, close);
  }
  function sheetPagato(chi) {
    const tot = (daRegolare()[chi] || {}).totale || 0;
    sheet(`<h2>${esc(chi)} ha pagato</h2><div class="small muted">Rientra in liquidità ma non è un'entrata: riduce quello che ti deve.</div>
      <div><label class="l" for="rimp">Importo</label><input class="inp" id="rimp" inputmode="decimal" value="${fmtIn(tot)}"></div>
      <div><label class="l" for="rdt">Data</label><input class="inp" id="rdt" type="date" value="${today()}"></div>
      <button class="btn" id="rok">Registra</button><button class="btn sec" id="rno">Annulla</button>`, (bg, close) => {
      $('#rno', bg).onclick = close;
      $('#rok', bg).onclick = async () => {
        const v = num($('#rimp', bg).value); if (v <= 0) return;
        const row = { id: uuid(), user_id: S.user.id, data: $('#rdt', bg).value || today(), tipo: 'rimborso', ambito_id: null, totale: v, conto: v, buoni: 0, cash: 0, condivisa_con: chi, quota_altro: 0, caricata_splitty: false, nota: null, auto: false, created_at: new Date().toISOString(), deleted_at: null };
        applyLocal('movimenti', row); await write('movimenti', row); close(); render();
        toast(`Rimborso di ${eur(v, 2)} registrato`, async () => { const d = { ...row, deleted_at: new Date().toISOString() }; applyLocal('movimenti', d); await write('movimenti', d); render(); });
      };
    });
  }
  function sheetBudget(id) {
    const x = amb(id), a = S.a, m = S.m, cur = budBase(a, m, id);
    sheet(`<h2>${esc(x.nome)}</h2><div class="small muted">Budget di ${MESI[m - 1].toLowerCase()} ${a}${budEff(a, m, id) !== cur ? ` (con gli spostamenti: ${eur(budEff(a, m, id))})` : ''}</div>
      <div><label class="l" for="bimp">Nuovo importo</label><input class="inp" id="bimp" inputmode="decimal" value="${fmtIn(cur)}"></div>
      <label class="chk"><input type="checkbox" id="bnext" checked> Applica anche ai mesi successivi del ${a}</label>
      ${x.gruppo === 'fissa' ? `<div><label class="l" for="bday">Giorno di addebito automatico (1-28, vuoto = la registri tu)</label><input class="inp" id="bday" inputmode="numeric" value="${x.giorno_addebito || ''}" placeholder="manuale"></div>` : ''}
      <div class="small muted">I mesi passati non cambiano.</div>
      <button class="btn" id="bok">Salva</button><button class="btn sec" id="bno">Annulla</button>`, (bg, close) => {
      $('#bno', bg).onclick = close;
      $('#bok', bg).onclick = async () => {
        const v = num($('#bimp', bg).value), all = $('#bnext', bg).checked;
        const rows = []; for (let k = m; k <= (all ? 12 : m); k++) rows.push({ user_id: S.user.id, anno: a, mese: k, ambito_id: id, importo: v });
        rows.forEach(r => applyLocal('budget', r)); await write('budget', rows, 'user_id,anno,mese,ambito_id');
        const bd = $('#bday', bg);
        if (bd) { const g = bd.value.trim() === '' ? null : Math.max(1, Math.min(28, parseInt(bd.value, 10) || 1)); if (g !== x.giorno_addebito) { const nx = { ...x, giorno_addebito: g }; applyLocal('ambiti', nx); await write('ambiti', nx, 'user_id,id'); } }
        close(); render(); toast('Budget aggiornato');
      };
    });
  }

  // ---------- Excel ----------
  let xlsxLoading = null;
  const loadXlsx = () => window.XLSX ? Promise.resolve() : (xlsxLoading = xlsxLoading || new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'xlsx.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); }));
  async function exportXlsx() {
    toast('Preparo il file Excel…');
    await loadXlsx(); const X = window.XLSX, wb = X.utils.book_new(), a = S.a;
    const mov = S.mov.slice().sort((p, q) => p.data.localeCompare(q.data)).map(x => ({
      Data: x.data, Tipo: x.tipo === 'uscita' ? 'Uscita' : x.tipo === 'entrata' ? 'Entrata' : 'Rimborso', Ambito: x.tipo === 'rimborso' ? 'Rimborso da ' + x.condivisa_con : ambNome(x.ambito_id),
      Gruppo: x.ambito_id ? ({ entrata: 'Entrate', fissa: 'Fisse', variabile: 'Variabili', plafond: 'Plafond', risparmio: 'Risparmio' }[(amb(x.ambito_id) || {}).gruppo] || '') : '',
      Totale: x.totale, 'Conto corrente': x.conto, 'Buoni pasto': x.buoni, Cash: x.cash, 'Condivisa con': x.condivisa_con || '', 'Quota altra persona': x.quota_altro,
      'Sul budget': x.tipo === 'uscita' ? peso(x) : '', 'Caricata su Splitty': x.quota_altro > 0 ? (x.caricata_splitty ? 'sì' : 'no') : '', Automatica: x.auto ? 'sì' : '', Nota: x.nota || '' }));
    const ws1 = X.utils.json_to_sheet(mov); ws1['!cols'] = [12, 10, 20, 11, 10, 14, 11, 9, 14, 16, 11, 16, 11, 30].map(w => ({ wch: w })); X.utils.book_append_sheet(wb, ws1, 'Movimenti');
    // budget vs reale
    const head = ['Voce', 'Gruppo', 'Tipo'].concat(MS.map(s => s.toUpperCase()), ['TOT']);
    const rows = [head];
    const grp = { entrata: 'Entrate', fissa: 'Fisse', variabile: 'Variabili', plafond: 'Plafond', risparmio: 'Risparmio' };
    ['entrata', 'fissa', 'variabile', 'plafond', 'risparmio'].forEach(g => byGroup(g).forEach(x => {
      const bud = MS.map((_, k) => g === 'entrata' ? budBase(a, k + 1, x.id) : budEff(a, k + 1, x.id));
      const rea = MS.map((_, k) => g === 'entrata' ? arrivato(a, k + 1, x.id) : speso(a, k + 1, x.id));
      if (bud.some(v => v) || rea.some(v => v)) {
        rows.push([x.nome, grp[g], 'Budget'].concat(bud, [r2(bud.reduce((s, v) => s + v, 0))]));
        rows.push([x.nome, grp[g], 'Reale'].concat(rea, [r2(rea.reduce((s, v) => s + v, 0))]));
        const [ta, tm] = ym(today()); const passato = k => cmpYM(a, k + 1, ta, tm) <= 0;
        rows.push([x.nome, grp[g], 'Differenza'].concat(bud.map((v, k) => passato(k) ? r2(g === 'entrata' ? rea[k] - v : v - rea[k]) : ''), [r2(g === 'entrata' ? rea.reduce((s, v) => s + v, 0) - bud.reduce((s, v) => s + v, 0) : bud.reduce((s, v) => s + v, 0) - rea.reduce((s, v) => s + v, 0))]));
      }
    }));
    rows.push([]); rows.push(['Liquidità fine mese (reale o prevista)', '', ''].concat(MS.map((_, k) => fineMesePrevista(a, k + 1))));
    rows.push(['Liquidità fine mese da piano', '', ''].concat(MS.map((_, k) => pianoFineMese(a, k + 1))));
    const ws2 = X.utils.aoa_to_sheet(rows); ws2['!cols'] = [{ wch: 34 }, { wch: 10 }, { wch: 11 }].concat(MS.map(() => ({ wch: 9 })), [{ wch: 10 }]); X.utils.book_append_sheet(wb, ws2, `Budget vs reale ${a}`);
    const sp = S.spo.slice().sort((p, q) => p.data.localeCompare(q.data)).map(s => ({ Data: s.data, Importo: s.importo, Da: ambNome(s.da_ambito), 'Mese origine': `${MS[s.da_mese - 1]} ${s.da_anno}`, Verso: ambNome(s.a_ambito), 'Mese destinazione': `${MS[s.a_mese - 1]} ${s.a_anno}` }));
    X.utils.book_append_sheet(wb, X.utils.json_to_sheet(sp.length ? sp : [{ Data: '', Importo: '', Da: '', 'Mese origine': '', Verso: '', 'Mese destinazione': '' }]), 'Spostamenti');
    const reg = []; Object.entries(daRegolare()).forEach(([chi, p]) => p.items.forEach(it => reg.push({ Persona: chi, Data: it.data, Ambito: ambNome(it.ambito_id), 'Totale spesa': it.totale, 'Quota dovuta': it.quota_altro, 'Ancora da ricevere': it.resto, 'Su Splitty': it.caricata_splitty ? 'sì' : 'no' })));
    X.utils.book_append_sheet(wb, X.utils.json_to_sheet(reg.length ? reg : [{ Persona: 'Niente da regolare' }]), 'Da regolare');
    X.writeFile(wb, `ETF_${a}_${today()}.xlsx`);
  }

  // ---------- eventi schermate principali ----------
  function bindMain() {
    document.querySelectorAll('[data-tab]').forEach(el => el.addEventListener('click', e => { e.preventDefault(); go(el.dataset.tab); }));
    document.querySelectorAll('[data-act]').forEach(el => {
      const act = el.dataset.act;
      if (act === 'splitty') { el.addEventListener('change', async () => { const x = S.mov.find(y => y.id === el.dataset.id); const r = { ...x, caricata_splitty: el.checked }; applyLocal('movimenti', r); await write('movimenti', r); }); return; }
      el.addEventListener('click', async e => {
        e.preventDefault();
        if (act === 'prev' || act === 'next') { [S.a, S.m] = nextYM(S.a, S.m, act === 'prev' ? -1 : 1); render(); }
        else if (act === 'new') newForm('uscita');
        else if (act === 'fix') { const s = sforati(S.a, S.m).find(x => x.id === el.dataset.id); openSposta(el.dataset.id, s ? r2(-s.residuo) : 0); }
        else if (act === 'detail') { S.filtro = { q: '', tipo: 'tutti', ambito: el.dataset.id }; go('mov'); }
        else if (act === 'edit') { const x = S.mov.find(y => y.id === el.dataset.id); if (x.tipo === 'rimborso') { if (confirm('Eliminare questo rimborso?')) await delMov(x); } else newForm(x.tipo, x); }
        else if (act === 'ftipo') { S.filtro.tipo = el.dataset.k; render(); }
        else if (act === 'fisse') { S.showFisse = !S.showFisse; const y = window.scrollY; render(); window.scrollTo(0, y); }
        else if (act === 'pagato') sheetPagato(el.dataset.chi);
        else if (act === 'bmode') { S.bmode = el.dataset.k; render(); }
        else if (act === 'kmode') { S.kmode = el.dataset.k; render(); }
        else if (act === 'bedit') sheetBudget(el.dataset.id);
        else if (act === 'sposta') openSposta('risparmio', 0);
        else if (act === 'xls') { try { await exportXlsx(); } catch (err) { toast('Excel non riuscito: ' + err.message); } }
      });
    });
    const q = $('#q'); if (q) q.addEventListener('input', () => { S.filtro.q = q.value; const tmp = document.createElement('div'); tmp.innerHTML = viewMov(); $('.list').innerHTML = $('.list', tmp).innerHTML; $('.list').querySelectorAll('[data-act]').forEach(el => el.addEventListener('click', e => { e.preventDefault(); if (el.dataset.act === 'fisse') { S.showFisse = !S.showFisse; render(); return; } const x = S.mov.find(y => y.id === el.dataset.id); if (x) newForm(x.tipo, x); })); });
    const fa = $('#famb'); if (fa) fa.addEventListener('change', () => { S.filtro.ambito = fa.value; render(); });
  }

  // ---------- avvio ----------
  async function start(session) {
    S.user = session ? session.user : null; S.ready = false;
    if (!S.user) return render();
    const hadCache = loadCache();
    const [ta, tm] = ym(today() < '2027-01-01' ? '2027-01-01' : today()); S.a = ta; S.m = tm;
    if (hadCache) { S.ready = true; render(); }
    try { await loadAll(); await ensureFisse(); S.ready = true; render(); flush(); }
    catch (e) { console.error(e); if (hadCache) { S.online = false; renderOffline(); } else { $('#app').innerHTML = `<div class="login"><p>Non riesco a caricare i dati: ${esc(e.message || e)}</p><button class="btn" onclick="location.reload()">Riprova</button></div>`; } }
  }
  let lastUid;
  sb.auth.onAuthStateChange((ev, session) => { const uid = session && session.user.id; if (uid === lastUid && ev !== 'SIGNED_OUT') return; lastUid = uid; start(session); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.user && S.ready && !S.form) { loadAll().then(ensureFisse).then(render).catch(() => {}); } });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
