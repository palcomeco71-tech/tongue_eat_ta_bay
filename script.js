const $ = id => document.getElementById(id);
const PREFIX = 'tongits-meco-';
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RK = ['','A','2','3','4','5','6','7','8','9','10','J','Q','K'];
const SU = ['♠','♥','♦','♣'];

let peer = null, hostConn = null, guests = [];
let state = { code:'', isHost:false, players:[] };
let G = null;          // game state (host lang ang may hawak)
let V = null, sel = []; // view at napiling cards
let auto = false;      // auto-ayos ng baraha

// Tong-its! button (ginawa ng script)
const tb = document.createElement('button');
tb.id = 'btnTongits'; tb.className = 'btn small'; tb.textContent = 'Tong-its!';
$('actions').insertBefore(tb, $('actions').firstChild);

$('name').value = localStorage.getItem('tj_name') || '';

const show = id => document.querySelectorAll('.screen')
  .forEach(s => s.classList.toggle('active', s.id === id));
const say = t => $('msg').textContent = t || '';
const toast = t => { $('toast').textContent = t || ''; };
const getName = () => {
  const n = $('name').value.trim() || 'Player';
  localStorage.setItem('tj_name', n);
  return n;
};
const randCode = () => Array.from({length:4},
  () => CHARS[Math.floor(Math.random()*CHARS.length)]).join('');
const safeSend = (c, d) => { try { c.send(d); } catch(e){} };

/* ================= LOBBY ================= */
$('btnSolo').onclick = () => hostStart([getName(),'CPU 1','CPU 2'], [false,true,true]);
$('btnCreate').onclick = () => createRoom();

function createRoom(){
  say('Gumagawa ng kwarto...');
  const code = randCode();
  peer = new Peer(PREFIX + code);

  peer.on('open', () => {
    state = { code, isHost:true, players:[getName()] };
    guests = [];
    say('');
    renderRoom();
  });

  peer.on('error', e => {
    if (e.type === 'unavailable-id') { peer.destroy(); createRoom(); }
    else say('Error: ' + e.type);
  });

  peer.on('connection', conn => {
    conn.on('data', d => {
      if (d.type === 'join') {
        if (G || state.players.length >= 3) return safeSend(conn, {type:'full'});
        guests.push(conn);
        conn._name = d.name;
        state.players.push(d.name);
        broadcast();
        renderRoom();
      }
      if (d.type === 'act' && G) {
        const idx = guests.indexOf(conn) + 1;
        const err = act(idx, d.a);
        if (err) safeSend(conn, {type:'err', m:err});
        else sync();
      }
    });
    conn.on('close', () => {
      const idx = guests.indexOf(conn) + 1;
      if (G) {                       // nasa laro na: CPU na ang papalit
        G.bots[idx] = true;
        G.names[idx] += ' (CPU)';
        sync();
      } else {
        guests = guests.filter(g => g !== conn);
        state.players = state.players.filter(p => p !== conn._name);
        broadcast(); renderRoom();
      }
    });
  });
}

function broadcast(){
  guests.forEach(g => safeSend(g, {type:'lobby', players:state.players}));
}

$('btnJoin').onclick = () => {
  const code = $('code').value.trim().toUpperCase();
  if (code.length !== 4) return say('Ilagay ang 4-letter code.');
  say('Sumasali...');
  peer = new Peer();
  peer.on('open', () => {
    hostConn = peer.connect(PREFIX + code);
    const timeout = setTimeout(() => say('Walang nahanap na kwarto.'), 8000);

    hostConn.on('open', () => {
      clearTimeout(timeout);
      hostConn.send({ type:'join', name:getName() });
      state = { code, isHost:false, players:[] };
      say('');
    });
    hostConn.on('data', d => {
      if (d.type === 'lobby') { state.players = d.players; renderRoom(); }
      if (d.type === 'start') { sel = []; toast(''); show('game'); }
      if (d.type === 'state') { show('game'); render(d.v); }
      if (d.type === 'err') toast(d.m);
      if (d.type === 'full')  { say('Puno na o nagsimula na ang kwarto.'); leave(); }
    });
    hostConn.on('close', () => { say('Nag-close ang kwarto.'); leave(); });
  });
  peer.on('error', e => say('Error: ' + e.type));
};

function renderRoom(){
  show('room');
  $('roomCode').textContent = state.code;
  $('players').innerHTML = state.players
    .map((p,i) => `<li>${i===0?'👑 ':''}${p}</li>`).join('');
  const n = state.players.length;
  const w = $('wait');
  if (w) w.textContent = n < 3
    ? `${n}/3 players. CPU ang papalit sa mga wala pa.`
    : 'Kumpleto na! (3/3)';
  $('btnStart').hidden = !state.isHost;
  $('btnStart').disabled = false;
}

$('btnStart').onclick = () => {
  const names = state.players.slice();
  const bots = names.map(() => false);
  let k = 1;
  while (names.length < 3) { names.push('CPU ' + k++); bots.push(true); }
  guests.forEach(g => safeSend(g, { type:'start' }));
  hostStart(names, bots);
};
$('btnLeave').onclick = leave;
$('btnBack').onclick = leave;
$('btnAgain').onclick = () => {
  if (!G) return;
  newGame(G.names, G.bots);
  guests.forEach(g => safeSend(g, { type:'start' }));
  sync();
};

function leave(){
  if (peer) peer.destroy();
  peer = hostConn = null; guests = []; G = null; V = null; sel = [];
  auto = false;
  const ba = $('btnArrange');
  if (ba) ba.textContent = 'Ayusin';
  state = { code:'', isHost:false, players:[] };
  show('lobby');
}

/* ================= RULES ================= */
const card = id => ({ id, r:id%13+1, s:Math.floor(id/13) });
const pts  = id => Math.min(10, card(id).r);
const cmp = (a,b) => card(a).r - card(b).r || card(a).s - card(b).s;

// valid na baba: 3-4 same rank (iba-ibang suit) o 3+ sunod-sunod na same suit
function isMeld(ids){
  if (ids.length < 3) return false;
  const c = ids.map(card);
  if (c.every(x => x.r === c[0].r))
    return ids.length <= 4 && new Set(c.map(x => x.s)).size === c.length;
  if (!c.every(x => x.s === c[0].s)) return false;
  const r = c.map(x => x.r).sort((a,b) => a-b);
  return r.every((v,i) => i === 0 || v === r[i-1] + 1);
}

// lahat ng pwedeng baba sa kamay
function allMelds(h){
  const out = [], byR = {};
  h.forEach(i => (byR[card(i).r] = byR[card(i).r] || []).push(i));
  for (const r in byR) {
    const a = byR[r];
    for (let x = 0; x < a.length; x++)
      for (let y = x+1; y < a.length; y++)
        for (let z = y+1; z < a.length; z++) {
          out.push([a[x], a[y], a[z]]);
          for (let w = z+1; w < a.length; w++) out.push([a[x], a[y], a[z], a[w]]);
        }
  }
  for (let s = 0; s < 4; s++) {
    const cs = h.filter(i => card(i).s === s).sort(cmp);
    for (let i = 0; i < cs.length; i++) {
      const run = [cs[i]];
      for (let j = i+1; j < cs.length; j++) {
        if (card(cs[j]).r === card(run[run.length-1]).r + 1) {
          run.push(cs[j]);
          if (run.length >= 3) out.push(run.slice());
        } else break;
      }
    }
  }
  return out;
}

// pinakamagandang ayos: pinakamababang puntos ang matitira
function arrange(hand){
  const cands = allMelds(hand);
  const sumOf = a => a.reduce((x,i) => x + pts(i), 0);
  let best = { gs:[], rest:hand.slice(), sum:sumOf(hand) };
  (function go(rem, gs, from){
    const sum = sumOf(rem);
    if (sum < best.sum) best = { gs:gs.slice(), rest:rem.slice(), sum };
    if (best.sum === 0) return;
    for (let k = from; k < cands.length; k++) {
      const m = cands[k];
      if (m.every(i => rem.includes(i))) {
        gs.push(m);
        go(rem.filter(i => !m.includes(i)), gs, k+1);
        gs.pop();
        if (best.sum === 0) return;
      }
    }
  })(hand.slice(), [], 0);
  return best;
}

function groups(hand){
  const b = arrange(hand);
  return { gs:b.gs, rest:b.rest.sort(cmp) };
}

const canOut = h => h.length > 0 && arrange(h).rest.length === 0;

// ilapag lahat at manalo
function goOut(p){
  arrange(G.hands[p]).gs.forEach(g => G.melds.push({ o:p, c:g }));
  G.hands[p] = [];
  G.over = { w:p, why:'Tong-its!' };
}

function newGame(names, bots){
  const deck = [...Array(52).keys()];
  for (let i = 51; i > 0; i--) {
    const j = Math.floor(Math.random()*(i+1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  const n = names.length;
  const dealer = Math.floor(Math.random()*n);
  const hands = names.map((_,i) => deck.splice(0, i === dealer ? 13 : 12));
  G = { names, bots, deck, pile:[], hands, melds:[], turn:dealer, phase:'play', over:null };
}

// house rule: ang baba na kayang mabuo sa kamay ay hindi na binibilang
function finish(why){
  const sums = G.hands.map(h => arrange(h).sum);
  G.over = { w: sums.indexOf(Math.min(...sums)), why, sums };
}

function act(p, a){
  if (G.over) return 'Tapos na ang laro.';
  if (p !== G.turn) return 'Hindi mo pa turn.';
  const h = G.hands[p];
  const has = ids => ids.length && new Set(ids).size === ids.length && ids.every(i => h.includes(i));
  const out = ids => G.hands[p] = G.hands[p].filter(i => !ids.includes(i));

  if (a.t === 'tongits') {
    if (!canOut(h)) return 'Hindi pa buo ang lahat ng cards mo sa baba.';
    goOut(p); return null;

  } else if (a.t === 'draw') {
    if (G.phase !== 'draw') return 'Nakabunot ka na.';
    if (!G.deck.length) {
      const top = G.pile[G.pile.length-1];
      if (top != null) {
        for (let i = 0; i < h.length; i++)
          for (let j = i+1; j < h.length; j++)
            if (isMeld([h[i], h[j], top]))
              return 'Ubos na ang deck, pero may baba ka sa tapon! Piliin ang cards mo, tapos Kunin tapon.';
      }
      finish('Naubos ang deck'); return null;
    }
    h.push(G.deck.pop()); G.phase = 'play';
    if (canOut(h)) { goOut(p); return null; }

  } else if (a.t === 'take') {
    if (G.phase !== 'draw') return 'Nakabunot ka na.';
    if (!G.pile.length) return 'Walang tapon.';
    const top = G.pile[G.pile.length-1];
    if (!has(a.ids) || !isMeld([...a.ids, top]))
      return 'Pumili ng cards sa kamay na makakabuo ng baba kasama ang tapon.';
    G.pile.pop(); G.melds.push({ o:p, c:[...a.ids, top] });
    out(a.ids); G.phase = 'play';
    if (canOut(G.hands[p])) { goOut(p); return null; }

  } else if (a.t === 'meld') {
    if (G.phase !== 'play') return 'Bumunot muna.';
    if (!has(a.ids) || !isMeld(a.ids)) return 'Hindi valid na baba.';
    G.melds.push({ o:p, c:a.ids.slice() }); out(a.ids);

  } else if (a.t === 'sapaw') {
    if (G.phase !== 'play') return 'Bumunot muna.';
    const m = G.melds[a.m];
    if (!m || !h.includes(a.id) || !isMeld([...m.c, a.id])) return 'Hindi pwedeng isapaw diyan.';
    m.c.push(a.id); out([a.id]);

  } else if (a.t === 'discard') {
    if (G.phase !== 'play') return 'Bumunot muna.';
    if (!h.includes(a.id)) return 'Wala sa kamay mo.';
    out([a.id]); G.pile.push(a.id);
    if (G.hands[p].length === 0) { G.over = { w:p, why:'Tong-its!' }; return null; }
    G.turn = (G.turn + 1) % G.names.length; G.phase = 'draw';
    return null;
  }

  if (G.hands[p].length === 0) G.over = { w:p, why:'Tong-its!' };
  return null;
}

/* ================= SYNC / SEND ================= */
function viewFor(i){
  return { n:G.names, me:i, hand:G.hands[i], counts:G.hands.map(h => h.length),
    deck:G.deck.length, pile:G.pile, melds:G.melds, turn:G.turn, phase:G.phase, over:G.over };
}

function hostStart(names, bots){
  state.isHost = true;
  newGame(names, bots);
  sel = []; toast('');
  show('game');
  sync();
}

function sync(){
  guests.forEach((c,k) => safeSend(c, { type:'state', v:viewFor(k+1) }));
  render(viewFor(0));
  if (!G.over && G.bots[G.turn]) setTimeout(botTurn, 1000);
}

function send(a){
  if (G) {                         // ako ang host
    const err = act(0, a);
    if (err) toast(err); else { toast(''); sync(); }
  } else if (hostConn) {
    hostConn.send({ type:'act', a });
  }
}

/* ================= CPU ================= */
function botTurn(){
  if (!G || G.over || !G.bots[G.turn]) return;
  const p = G.turn;
  if (G.phase === 'draw') {
    if (canOut(G.hands[p])) { act(p, { t:'tongits' }); return sync(); }
    const top = G.pile[G.pile.length-1];
    let took = false;
    if (top != null) {
      const h = G.hands[p];
      for (let i = 0; i < h.length && !took; i++)
        for (let j = i+1; j < h.length && !took; j++)
          if (isMeld([h[i], h[j], top])) { act(p, { t:'take', ids:[h[i], h[j]] }); took = true; }
    }
    if (!took) act(p, { t:'draw' });
  }
  if (!G.over && G.phase === 'play') {
    arrange(G.hands[p]).gs.forEach(g => { if (!G.over) act(p, { t:'meld', ids:g }); });
  }
  let again = true;
  while (again && !G.over) {
    again = false;
    for (const id of G.hands[p]) {
      const mi = G.melds.findIndex(x => isMeld([...x.c, id]));
      if (mi >= 0) { act(p, { t:'sapaw', id, m:mi }); again = true; break; }
    }
  }
  if (!G.over && G.phase === 'play') {
    const d = G.hands[p].slice().sort((a,b) => pts(b) - pts(a))[0];
    act(p, { t:'discard', id:d });
  }
  sync();
}

/* ================= UI ================= */
const cardHtml = (id, extra='') => {
  const c = card(id);
  return `<span class="card ${c.s===1||c.s===2?'red':''} ${extra}" data-id="${id}">${RK[c.r]}${SU[c.s]}</span>`;
};

function handHtml(v){
  const one = g => g.slice().sort(cmp)
    .map(id => cardHtml(id, sel.includes(id) ? 'sel' : '')).join('');
  if (!auto) return one(v.hand);
  const { gs, rest } = groups(v.hand);
  return gs.map(g => `<div class="grp ok">${one(g)}</div>`).join('') +
    (rest.length ? `<div class="grp">${one(rest)}</div>` : '');
}

// baba ng isang player lang
function meldsOf(v, p){
  return v.melds.map((m,i) => ({m,i})).filter(x => x.m.o === p)
    .map(x => `<div class="meld" data-m="${x.i}">` +
      x.m.c.slice().sort(cmp).map(id => cardHtml(id,'mini')).join('') +
      `</div>`).join('');
}

function render(v){
  V = v;
  sel = sel.filter(i => v.hand.includes(i));
  const mine = v.turn === v.me && !v.over;
  const out = mine && canOut(v.hand);

  $('opps').innerHTML = v.n.map((n,i) => i === v.me ? '' :
    `<div class="oppcol">
       <div class="opp${v.turn===i&&!v.over?' on':''}">${n}<br>${v.counts[i]} cards</div>
       <div class="oppmelds">${meldsOf(v,i)}</div>
     </div>`).join('');

  $('status').textContent = v.over
    ? `🏆 ${v.n[v.over.w]} ang panalo! (${v.over.why})` +
      (v.over.sums ? ' • Puntos: ' + v.n.map((n,i) => `${n} ${v.over.sums[i]}`).join(', ') : '')
    : out
      ? 'Buo na ang cards mo! Pindutin ang Tong-its!'
    : mine
      ? (v.phase === 'draw' ? 'Turn mo! Bumunot o kumuha ng tapon.'
                            : 'Baba / sapaw kung meron, tapos itapon ang 1 card.')
      : `Turn ni ${v.n[v.turn]}...`;

  $('melds').innerHTML = meldsOf(v, v.me);

  $('deck').innerHTML = `<span class="card back">${v.deck}</span>`;
  $('pile').innerHTML = v.pile.length
    ? cardHtml(v.pile[v.pile.length-1]).replace('class="card','class="card pilecard')
    : '<span class="card empty"></span>';

  $('hand').innerHTML = handHtml(v);

  $('btnTongits').disabled = !out;
  $('btnDraw').disabled    = !(mine && v.phase === 'draw');
  $('btnTake').disabled    = !(mine && v.phase === 'draw' && v.pile.length && sel.length >= 2);
  $('btnMeld').disabled    = !(mine && v.phase === 'play' && sel.length >= 3);
  $('btnDiscard').disabled = !(mine && v.phase === 'play' && sel.length === 1);
  $('btnAgain').hidden     = !(v.over && G);
}

$('hand').onclick = e => {
  const c = e.target.closest('.card'); if (!c) return;
  const id = +c.dataset.id;
  sel = sel.includes(id) ? sel.filter(x => x !== id) : [...sel, id];
  render(V);
};
// sapaw: pumili ng 1 card, tapos tap ang baba (kahit kanino)
$('game').addEventListener('click', e => {
  const m = e.target.closest('.meld');
  if (!m) return;
  if (sel.length !== 1) return toast('Pumili ng 1 card sa kamay para isapaw.');
  send({ t:'sapaw', id:sel[0], m:+m.dataset.m }); sel = [];
});
$('btnTongits').onclick = () => send({ t:'tongits' });
$('btnDraw').onclick    = () => send({ t:'draw' });
$('btnTake').onclick    = () => { send({ t:'take', ids:sel.slice() }); sel = []; };
$('btnMeld').onclick    = () => { send({ t:'meld', ids:sel.slice() }); sel = []; };
$('btnDiscard').onclick = () => { send({ t:'discard', id:sel[0] }); sel = []; };
$('btnArrange').onclick = () => {
  auto = !auto;
  $('btnArrange').textContent = auto ? 'Ibalik' : 'Ayusin';
  $('hand').classList.remove('shuf');
  void $('hand').offsetWidth;
  $('hand').classList.add('shuf');
  if (V) render(V);
};