// TWO-CLIENT handshake test: the only test that proves client A's real output is
// exactly what client B needs as input. Every other net test pokes a single
// client with hand-written signals, which is precisely how the protocol bugs
// survived (accepts ignored, offers silently skipped, dup offers resetting
// a forming session). Here two full game instances run in separate vm contexts
// and every signal is delivered between them through a bus, exactly like the
// server mailbox does.  Run: node test/net-handshake.js
const { runInGame } = require('./harness');

const A_ID = 'aaaaaaaa', B_ID = 'bbbbbbbb';

// Installs test hooks INSIDE a client. The driver is concatenated onto the game
// source, so it shares scope and can see the module-level bindings.
const HOOKS = (myId) => `
;(function(){
  globalThis.__out = [];
  localStorage.setItem('fok-snake-pid', ${JSON.stringify(myId)});
  localStorage.setItem('lastSName', ${JSON.stringify(myId.toUpperCase().slice(0,4))});
  simNow=100000; simTick=6000; _splashLeftAt=-1e9; inGame=false; phase='duelLobby';
  cfg.offline=false;
  // Presence only: _netOk() must be true. Real HTTP is stubbed out below.
  globalThis.fetch = ()=>({ then:()=>({ catch:()=>{} }) });
  // Minimal RTCPeerConnection so the P2P code paths are reachable headlessly.
  // (Only presence + the SDP shuffle matter here; no real ICE is performed.)
  // Every pc gets its OWN sdp: a real one mints fresh ICE credentials, and two attempts
  // that read alike would hide the difference between a re-sent offer and a new one.
  var __pcN = 0;
  globalThis.RTCPeerConnection = function(c){
    const sdp = 'stub-' + (++__pcN);
    this.cfgArg = c;   // what the pc was built with: the iceServers under test
    this.localDescription = { type:'offer', sdp:sdp };
    this.connectionState = 'new';
    this.createDataChannel = ()=>({ readyState:'connecting', send(){}, close(){} });
    this.createOffer  = async ()=>({ type:'offer',  sdp:sdp });
    this.createAnswer = async ()=>({ type:'answer', sdp:sdp });
    this.setLocalDescription  = async ()=>{};
    this.setRemoteDescription = async ()=>{};
    this._ice = [];
    this.addIceCandidate = async (c)=>{ this._ice.push(c); };
    this.close = ()=>{};
    // getStats answers the selected pair __statsPair names (local type / remote type), or nothing.
    this.getStats = __statsThrow ? ()=>{ throw new TypeError('callback form only'); } : async ()=>{
      if(__statsRaw) return new Map(__statsRaw);   // a whole report, as entries
      const m = new Map();
      if(!__statsPair) return m;
      m.set('L', { type:'local-candidate', candidateType:__statsPair[0], address:'10.0.0.1', relayProtocol:__statsPair[2] });   // [2]: what our relay end speaks (udp/tcp/tls), absent on a direct one
      m.set('R', { type:'remote-candidate', candidateType:__statsPair[1], address:'10.0.0.2' });
      m.set('P', { type:'candidate-pair', nominated:true, state:'succeeded', localCandidateId:'L', remoteCandidateId:'R', currentRoundTripTime:0.042 });
      return m;
    };
  };
  globalThis.__statsPair = null;
  globalThis.__statsRaw = null;
  globalThis.__statsThrow = false;
  globalThis.__setStatsThrow = (v)=>{ __statsThrow = v; };
  globalThis.__setStatsRaw = (v)=>{ __statsRaw = v; };
  globalThis.__connArms = 0;
  { const o = _netConnArm; _netConnArm = (s)=>{ __connArms++; return o(s); }; }
  // friend.php: records the request order so a test can prove the invite waited.
  // Stubbed at the _netPostRes layer, not _netPost: the friend path reads the STATUS
  // (429 = request ban), and _netPost is just its .json, so this covers both.
  globalThis.__calls = [];
  globalThis.__frState = 'accepted';
  globalThis.__frStatus = 200;
  // turn.php answers what __setTurn installed (a response, or a promise of one); nothing
  // installed = a server without TURN, which every case not about it runs against.
  globalThis.__turnFn = null;
  _netPostRes = async (path, body)=>{
    __calls.push((body && body.action) ? 'friend:' + body.action : path);
    if(/friend\.php/.test(path))
      return { status:__frStatus, json: __frStatus === 200 ? { ok:true, state:__frState } : null, err:'' };
    if(/turn\.php/.test(path) && __turnFn) return await __turnFn(body);
    return { status:200, json:null, err:'' };
  };
  globalThis.__setFrStatus = (n)=>{ __frStatus = n|0; };
  _netRead  = async ()=>null;
  const _realTimeSync = _netTimeSync;
  _netTimeSync = async ()=>{};
  // start.php is stubbed for the handshake tests, but the RESTART tests need the real
  // one: the bug lives in what it sends, not in what it does.
  const _realReqStart = _netRequestStart;
  _netRequestStart = async ()=>{};
  _netLiveStart = ()=>{};              // no timers in the test
  // The friendship gate is stubbed out for the handshake tests, but the invite
  // path RACES it, so that race needs the real one.
  const _realFrRequest = netFriendRequest;
  netFriendRequest = ()=>null;
  globalThis.__useRealFr = ()=>{ netFriendRequest = _realFrRequest; };
  // Capture every outgoing signal instead of POSTing it. Returns the {status,json}
  // shape the real one does -- __sigFail lets a test make the server refuse.
  globalThis.__sigFail = 0;
  // Keep the REAL _netSignal reachable: the PTS it stamps is a server contract.
  const _realSignal = _netSignal;
  globalThis.__setOfs = (o)=>{ _netSync = { ofs:o, rtt:20, at:Date.now() }; };
  globalThis.__realSignalBody = async (to, type)=>{
    let cap = null;
    const orig = _netPostRes;
    _netPostRes = async (p, b)=>{ cap = b; return { status:200, json:{ ok:true }, err:'' }; };
    await _realSignal(to, type, '');
    _netPostRes = orig;
    return cap;
  };
  _netSignal = async function(to, type, payload){
    // frOk = was the friendship already established AT THE MOMENT we sent this?
    // That is the whole question for the invite race.
    __out.push({ from: ${JSON.stringify(myId)}, to, type, payload: payload||'', frOk: !!_netFrOk[to] });
    if(__sigFail) return { status: __sigFail < 0 ? 0 : __sigFail, json: null };   // -1 = the POST never completed
    return { status: 200, json: { ok: true } };
  };
  globalThis.__setSigFail = (s)=>{ __sigFail = s|0; };
  globalThis.__deliver   = (sig)=>{ _netOnSignal(sig); };
  globalThis.__iceAdded  = ()=> (_netSess && _netSess.pc && _netSess.pc._ice) ? _netSess.pc._ice.slice() : [];
  globalThis.__gameSess  = (peer, role)=>{ _netSess = _netMkSess(peer, role); _netSess.seed=0x515ED; _netSess.game=true; _netSess.dc={readyState:'open',send(){},close(){}}; _netSess.lastRecv=performance.now(); _netSess.lastRecvWall=Date.now(); };
  globalThis.__reconnect = ()=>{ _netReconnect(_netSess); };
  // The stub pc never opens its channel; this fires the real onopen on the one it made.
  globalThis.__dcOpen    = ()=>{ const dc = _netSess && _netSess.dc; if(!dc || !dc.onopen) throw new Error('no channel to open'); dc.readyState = 'open'; dc.onopen(); };
  globalThis.__debris    = (peer)=>{ _netSess = _netMkSess(peer, 'peer'); };
  globalThis.__live      = ()=>{ _netLiveCheck(); };   // one real liveness pass
  globalThis.__rcDbg = ()=>({ has:!!_netSess, rc:!!(_netSess&&_netSess.reconnecting), rcAt:_netSess&&_netSess.reconnectAt, rtc:(typeof _netRtcAvail==='function')?_netRtcAvail():'nofn', game:!!(_netSess&&_netSess.game) });
  globalThis.__invite    = (to)=> _netInviteSend(to);   // async: await it to see the server's verdict
  globalThis.__frOk      = (id)=>{ _netFrOkMark(id); };
  globalThis.__isFrOk    = (id)=> !!_netFrOk[id];
  globalThis.__answer    = (ok)=>{ _netInviteAnswer(ok); };
  globalThis.__dialog    = ()=>  _netLb.invite ? _netLb.invite.from : null;
  // TURN (API 4.22): the credential held, the pc it built, the fallback it did or did not take.
  globalThis.__setTurn   = (fn)=>{ __turnFn = fn; };
  globalThis.__turnReset = ()=>{ _netTurn = null; _netTurnNoAt = 0; __turnFn = null; cfg.turnMode = 0; };
  globalThis.__turnSet   = (ice, lifeMs)=>{ _netTurn = { ice, exp: Date.now() + lifeMs }; };
  globalThis.__turnLife  = ()=> _netTurnLife();
  globalThis.__setTurnMode = (m)=>{ cfg.turnMode = m|0; };
  globalThis.__turnWaitMs = ()=> NET_TURN_WAIT_MS;
  globalThis.__pcCfg     = ()=> (_netSess && _netSess.pc) ? _netSess.pc.cfgArg : null;
  globalThis.__pcCount   = ()=> __pcN;
  globalThis.__sessTurn  = ()=> !!(_netSess && _netSess.turn);
  globalThis.__pathStat  = async (pair)=>{ __statsPair = pair; if(_netSess && !_netSess.pc) _netSess.pc = new RTCPeerConnection({}); _netPathStat(_netSess); await new Promise(r=>setTimeout(r,0)); return { path:_netDbg.path, kind:_netSess && _netSess.pathKind, vs:netDebugQuad().net.main.find(x => x.indexOf('vs ') === 0) || '', p:netDebugQuad().net.more.find(x => /^P[0-9]/.test(x)) || '', info:netDebugInfo() }; };
  globalThis.__end       = ()=> netEndSession();
  globalThis.__spGrant   = (peer)=> specGrant([peer]);
  globalThis.__spOutCfg  = (peer)=>{ const l = _spFind(_spOut, peer); return l ? l.pc.cfgArg : null; };
  globalThis.__spOutN    = (peer)=> _spOut.filter(l => l.peer === peer).length;
  globalThis.__spAnswer  = (peer, d)=> _spAnswer(peer, d);
  globalThis.__turnCalls = ()=> __calls.filter(c => /turn/.test(c)).length;
  globalThis.__rtcFail   = ()=>{ const pc = _netSess && _netSess.pc; if(!pc) throw new Error('no pc to fail'); pc.connectionState = 'failed'; pc.onconnectionstatechange(); };
  globalThis.__spMkPc    = (peer)=>{ const arr = []; _spMkPc(peer, arr, 'in'); return arr[0].pc.cfgArg; };
  globalThis.__spOffer   = (peer)=> _spOffer(peer);
  globalThis.__spInCfg   = (peer)=>{ const l = _spFind(_spIn, peer); return l ? l.pc.cfgArg : null; };
  // Every timer the client arms from here on fires within 5 ms, and the delay it ASKED for
  // is on record: the bound on the credential wait is proven by its number, not waited out.
  globalThis.__tmReq = [];
  globalThis.__clampTimers = ()=>{ const o = setTimeout; globalThis.setTimeout = (f, ms)=>{ __tmReq.push(ms); return o(f, Math.min(ms|0, 5)); }; };
  globalThis.__setOffline= (on)=>{ cfg.offline = !!on; };
  globalThis.__setLook   = (col, items)=>{ cfg.snakeColor = col; cfg.wornItems = items||{}; };
  globalThis.__look      = ()=>  netDuelLook();
  globalThis.__setHide   = (on)=>{ cfg.noRemoteCosmetics = !!on; };
  globalThis.__hsTick    = ()=>{ _netHsTick(); };
  // Duel driving, for the netcode tests. __duelStart mirrors beginOnlineDuel.
  globalThis.__wire = [];
  globalThis.__duelStart = (seed, role, atTick)=>{
    _netSess = _netMkSess('ffffffff', role); _netSess.game = true;
    _netSess.dc = { readyState:'open', send:(x)=>__wire.push(x), close(){} };
    simTick = atTick; simNow = atTick * TICK_MS;   // a FREE-RUNNING counter: each client is somewhere else
    inGame = true;
    startDuel(seed>>>0, false);   // rewinds simTick to 0: the duel IS the shared timeline
    _rbReset();                   // AFTER startDuel, exactly like beginOnlineDuel
  };
  globalThis.__tick = (n)=>{ for(let i=0;i<n;i++){ netTickPre(); update(); } };
  // gameSteer only AUTHORS now (the wire send is rate-limited to one packet/tick, flushed by
  // netTickPre). These routing/determinism tests care about the record and its duel-relative
  // stamp, not the 1-tick send latency, so flush it here at once -- same packet netTickPre would
  // emit. The rate-limit contract itself is covered in smoke-net.
  globalThis.__steer = (d)=>{ gameSteer(0, d); if(_netInDirty){ _netSend({ t:'in', tk:_rbToWire(simTick), l:_rbSent }); _netInDirty = false; } };
  globalThis.__boost = (d)=>{ gameBoostStart(0, d); };   // grace-delayed (keyboard-style, now=false)
  globalThis.__recv = (txt)=>{ _netHandleMsg(txt); };
  globalThis.__drain = ()=>{ const o = __wire.splice(0); return o; };
  globalThis.__rbDbg = ()=> Object.assign({}, _rbDbg);
  globalThis.__hashNow = ()=> _rbHash(simSnapshot());
  globalThis.__simTick = ()=> simTick;
  globalThis.__ringHash = (tk)=>{ for(let i=_rbRing.length-1;i>=0;i--) if(_rbRing[i].tk===tk) return _rbHash(_rbRing[i].snap); return null; };
  // A device that has played single player: the classic globals keep ITS history.
  globalThis.__history = ()=>{ score=8123; lives=2; snake=[{x:3,y:4}]; dir={x:1,y:0}; heart={x:9,y:9};
                              _earlyHeartTrigger=17; perfectCount=5; _shimmerThreshold=91234; };
  globalThis.__desync = ()=>{ players[1].snake[0].x = (players[1].snake[0].x + 3) % COLS; };
  globalThis.__hashFields = ()=>{ const sn=simSnapshot(), o={}; for(const k of RB_HASH_DUEL) o[k]=_rbStrHash(JSON.stringify(sn[k])||'u'); return o; };
  globalThis.__field = (k)=> JSON.stringify(simSnapshot()[k]);
  // Corrupt STRUCTURAL state (not our own snake): wrong level, a wrong view of the peer's snake,
  // wrong gem count -- the kind of divergence the 'st' recovery can NEVER heal.
  globalThis.__corruptStructural = ()=>{ level = (level % 9) + 1; players[0].snake = [{x:1,y:1},{x:2,y:1}]; gemsDone = 99; };
  // Drive the real _netRequestStart with a stubbed server, to see what it SENDS.
  globalThis.__reqStart = async (reason, epoch)=>{
    _netSync = { ofs:0, rtt:1, at:Date.now() };
    _netSess.epoch = epoch|0;
    _netTimeSync = async ()=>{};
    _netPostRes = async ()=>({ status:200, err:'',
      json:{ ok:true, start_pts:netPts()+50, epoch:epoch|0, now:netPts() } });
    __ctlBegins = 0;
    beginOnlineDuel = ()=>{ __ctlBegins++; };   // count begins; probe the wire, not the duel setup
    // EVERY server-authored start -- the first start and a rematch alike -- runs a short paced
    // clock-burst (bilateral 'bs' datagrams) on timers before the host authors and ships its go.
    // Run those paced pings inline so the deferred start packet is on the wire when we drain, and
    // answer each one with a zero-offset return: there is no peer in this test, and a starved
    // burst falls back to the prior clock (duel-sync.js owns that path). These tests are about
    // what the start SENDS, so the burst has to converge: rts (the raw stamp the receiver folds)
    // matches our own raw clock, sq 1 so the sample counts for timing (sq 0 is the pre-warm),
    // and mr/mn report a converged zero-delta reverse direction.
    const realST = setTimeout, realPing = _netBurstPing;
    globalThis.setTimeout = (fn)=>{ fn(); return -1; };
    _netBurstPing = (s)=>{ realPing(s); _netHandleMsg(JSON.stringify({ t:'bs', pts:netPts(), rts:netRawPts(), sq:1, mr:0, mn:NET_BURST_MIN })); };
    try { await _realReqStart(_netSess, reason); }
    finally { globalThis.setTimeout = realST; _netBurstPing = realPing; }
  };
  // Reliable-control dedup probes. beginOnlineDuel is stubbed to a
  // counter so a repeated start is OBSERVABLE without running the whole duel setup --
  // and with it stubbed, inGame never flips, so the dedup that fires is the epoch one
  // (s.ctlEpoch), not the incidental inGame guard.
  globalThis.__ctlBegins = 0;
  globalThis.__ctlSetup = ()=>{
    _netSess = _netMkSess('ffffffff', 'peer'); _netSess.game = true;   // a guest processes gos
    _netSess.dc = { readyState:'open', send:(x)=>__wire.push(x), close(){} };   // echoes are observable
    _netSync = { ofs:0, rtt:1, at:Date.now() };
    beginOnlineDuel = ()=>{ __ctlBegins++; };
  };
  // startPts just in the past -> the armed begin fires synchronously (no future wait); no m.pts,
  // so the receive future-gate is skipped.
  globalThis.__deliverCtl = (why, epoch, lvl)=>{ _netHandleMsg(JSON.stringify({ t:'go', why, seed:0xBEEF,
    startPts:netPts()-10, epoch, lvl:(lvl == null ? 1 : lvl|0), bth:0 })); };
  globalThis.__ctlBeginsN = ()=> __ctlBegins;
  // A HOST that has already opened a boundary: it shipped the go for that epoch and moved on.
  // The go sits unanswered in the pending-transition slot; __txAge backdates it (the in-flight
  // grace is the retry ladder's own pacing), __txTick runs one liveness pass over it.
  globalThis.__hostAfterStart = (epoch)=>{
    _netSess = _netMkSess('ffffffff', 'host'); _netSess.game = true;
    _netSess.dc = { readyState:'open', send:(x)=>__wire.push(x), close(){} };
    _netSync = { ofs:0, rtt:1, at:Date.now() };
    _netSess.epoch = epoch|0;
    _rbEpoch = epoch|0;   // we already BEGAN that level: our tick base carries the new epoch too
    _netTxShip(_netSess, { t:'go', why:'level', seed:0xBEEF, startPts:netPts()-500,
                           epoch:epoch|0, lvl:2, bth:0 });
    __wire.length = 0;   // the original ship is not what these tests are looking for
  };
  globalThis.__peerPkt = (t, ep)=>{ _netHandleMsg(JSON.stringify({ t, ep, tk:0, l:[] })); };
  globalThis.__shipReq = (why, epoch)=>{ _netTxShip(_netSess, { t:'req', why, epoch:epoch|0 }); };
  globalThis.__lastStartPts = ()=> _netSess.tx ? _netSess.tx.pkt.startPts : null;
  globalThis.__txPending = ()=> (_netSess && _netSess.tx) ? _netSess.tx.pkt.t : null;
  globalThis.__txAge = (ms)=>{ if(_netSess.tx){ _netSess.tx.since -= ms; _netSess.tx.lastAt -= ms; } };
  globalThis.__txResendNow = ()=>{ if(_netSess.tx) _netSess.tx.lastAt = 0; };
  globalThis.__txTick = ()=> _netTxTick(_netSess);
  globalThis.__epoch = ()=> _netSess ? _netSess.epoch|0 : null;
  globalThis.__sessAlive = ()=> !!_netSess;
  // Post-suspend hard-snap probes: put the clock target gap ticks ahead of simTick.
  globalThis.__breakSetup = (gap)=>{
    _netSess = _netMkSess('ffffffff', 'host'); _netSess.game = true;
    _netSync = { ofs:0, rtt:1, at:Date.now() };
    inGame = true; simTick = 1000;
    _netSess.startPts = netPts() - (simTick + gap) * TICK_MS;
  };
  globalThis.__breakRecover = ()=> _netBreakRecover(_netSess);
  globalThis.__tickGap = ()=> Math.abs(Math.floor((netPts() - _netSess.startPts) / TICK_MS) - simTick);
  // Unload: sendBeacon is the only send that survives page teardown, so capture it.
  globalThis.__beacons = [];
  globalThis.Blob = function(parts, opts){ this.parts = parts; this.type = opts && opts.type; };
  navigator.sendBeacon = (url, blob)=>{
    __beacons.push({ url, body: JSON.parse(blob.parts ? blob.parts[0] : blob) });
    return true;
  };
  globalThis.__unload    = ()=>{ _netUnload(); };
  // Quick match: match.php hands over a stranger id and a role, with NO profile
  // (unlike an invite, whose accept payload carries one).
  globalThis.__qmOffer   = (to)=> _netRtcOffer(to);   // returns the offer promise: the offer is async
  globalThis.__ageOffer  = (ms)=>{ _netHs.offeredAt -= ms; };
  // The stub pc never gathers, so hand candidates to _netIceOut directly -- that IS the
  // callback the real pc.onicecandidate calls, so the batcher under test is the shipping one.
  globalThis.__iceOut  = (c)=>{ _netIceOut(_netSess.peer, c); };
  globalThis.__flight = (n)=>{ _netFlight = n|0; };
  globalThis.__icePend = ()=>{ const q = _netIceTx[_netSess.peer]; return q ? q.buf.length : -1; };
  globalThis.__iceWin  = ()=>NET_ICES_WINDOW_MS;
  // The spectator leg of the same batcher. The link is built for REAL and its own
  // onicecandidate is what fires, so the wiring under test is the shipping one rather than
  // a hand-rolled call into the middle of it.
  globalThis.__spMkIn   = (peer)=>{ const l = _spMkPc(peer, _spIn, 'in'); l.rdOk = true; };
  globalThis.__spGather = (peer, c)=>{ const l = _spFind(_spIn, peer); if(l) l.pc.onicecandidate({ candidate:c }); };
  globalThis.__spAdded  = (peer)=>{ const l = _spFind(_spIn, peer) || _spFind(_spOut, peer); return l ? l.pc._ice.slice() : []; };
  globalThis.__spDrop   = (peer)=>{ _spDrop(_spIn, peer); };
  // The 4.4 clock gates, probed on the REAL _netRequestStart. rtt starts absurd so any
  // sample would be an improvement: whatever blocks the adoption is then the gate, not
  // the min-RTT rule. __syncArgs records whether the start asked _netTimeSync for a sweep
  // at all; stale ages the anchor past NET_ANCHOR_MAX_AGE_MS first.
  globalThis.__syncArgs = [];
  globalThis.__order = [];
  globalThis.__startWith = async (extra, reason, stale)=>{
    _netSync = { ofs:0, rtt:99999, at: stale ? 0 : Date.now() };
    _netTimeSync = async ()=>{ __syncArgs.push('sweep'); };
    // The pacing gate this request passes, and the order it passes it in. The server caught
    // start.php and a tournament.php leaving in the SAME millisecond and both paying a 128ms
    // wait for a worker on an idle host, so this one is gated like every other round trip --
    // and gated BEFORE its body is built, because start.php rejects a pts older than ~2s and
    // a pts read on the wrong side of the wait is a start that cannot be made.
    const _oGate = _netGate;
    _netGate = async (tier)=>{ __order.push('gate:' + String(tier)); };
    _netPostRes = async (p, b)=>{ __order.push('post:' + (b && b.pts != null ? 'pts' : 'nopts'));
      return { status:200, err:'',
        json: Object.assign({ ok:true, start_pts:netPts()+50, epoch:0, now:netPts() }, extra||{}) }; };
    beginOnlineDuel = ()=>{};
    const realST = setTimeout, realPing = _netBurstPing;
    globalThis.setTimeout = (fn)=>{ fn(); return -1; };
    _netBurstPing = (s)=>{ realPing(s); _netHandleMsg(JSON.stringify({ t:'bs', pts:netPts(), rts:netRawPts(), sq:1, mr:0, mn:NET_BURST_MIN })); };
    // 'rematch' by default: a level routes P2P and never asks the server at all, so the
    // only reasons that reach start.php are the identity ones.
    try { await _realReqStart(_netSess, reason || 'rematch'); }
    finally { globalThis.setTimeout = realST; _netBurstPing = realPing; _netGate = _oGate; }
    return { rtt:_netSync.rtt, sync:__syncArgs.splice(0), order:__order.splice(0) };
  };
  // The real clock sweep against a t.txt whose FIRST answer pays a cold handshake (300 ms
  // round trip, the stamp taken at its end) and whose later answers are warm (30 ms).
  // Returns what the sweep adopted and reported.
  globalThis.__syncCold = async ()=>{
    _netSync = { ofs:null, rtt:-1, at:0 };
    _netLat = { value:0, at:0, pending:false };
    inGame = false; phase = 'menu';
    let clk = 0, calls = 0;
    const _oNow = performance.now;
    performance.now = ()=> clk;
    const _oFetch = globalThis.fetch;
    globalThis.fetch = async ()=>{
      const rtt = calls++ === 0 ? 300 : 30;
      clk += rtt;   // the stamp is taken as the request lands: the whole round trip sits before it
      return { headers: { get: (n)=> n === 'X-Fok-T' ? 't=' + (1700000000000 + clk) * 1000 : null } };
    };
    try { await _realTimeSync(true); }
    finally { globalThis.fetch = _oFetch; performance.now = _oNow; _netFlight = 0; }
    return { anchored: _netSync.ofs != null, rtt: _netSync.rtt, reported: !!_netLat.pending, lat: _netLat.value, calls };
  };
  globalThis.__state = ()=>({
    sess: _netSess ? { peer:_netSess.peer, role:_netSess.role,
                       game:!!_netSess.game, seed:_netSess.seed>>>0 } : null,
    hs:   { sent:_netHs.sent, accepting:_netHs.accepting, offerTo:_netHs.offerTo, tries:_netHs.offerTries },
    msg:  _netLb.msg,
  });
})();
`;

function mk(id){ return runInGame(HOOKS(id)); }
// Deliver everything A queued to B (and vice versa), like the server mailbox.
function pump(from, to){
  const out = from.__out.splice(0);
  for(const sig of out) to.__deliver(sig);
  return out.map(s => s.type);
}

const results = [];
function check(name, fn){
  try { fn(); results.push('  ok  ' + name); }
  catch(e){ results.push('  FAIL ' + name + ': ' + (e && e.message || e)); throw e; }
}
async function acheck(name, fn){
  try { await fn(); results.push('  ok  ' + name); }
  catch(e){ results.push('  FAIL ' + name + ': ' + (e && e.message || e)); throw e; }
}

(async () => {
try {
  // ---------------------------------------------------------------- TURN (API 4.22)
  // turn.php answers an iceServers list; the pc is built on it, or on STUN alone when the
  // server offers nothing.
  const ICE_A = [{ urls:['stun:stun.cloudflare.com:3478'] }, { urls:['turn:turn.cloudflare.com:3478?transport=udp'], username:'ua', credential:'ca' }];
  const ICE_B = [{ urls:['turn:turn.cloudflare.com:3478?transport=udp'], username:'ub', credential:'cb' }];
  const STUN_ONLY = [{ urls:'stun:stun.cloudflare.com:3478' }];
  const flush = async (n)=>{ for(let i = 0; i < (n || 4); i++) await new Promise(r=>setTimeout(r,0)); };
  const same = (a, b)=> JSON.stringify(a) === JSON.stringify(b);
  // One invite round: A invites, B accepts, the accept reaches A (its offer awaits the ask).
  const round = async (A, B)=>{ A.__invite(B_ID); await flush(); pump(A, B); B.__answer(true); pump(B, A); await flush(); };
  // The whole handshake: the offer answered and the answer set on the offerer.
  const connect = async (A, B)=>{ await round(A, B); pump(A, B); await flush(); pump(B, A); await flush(); };
  // ...and both channels open: the match is on.
  const play = async (A, B)=>{ await connect(A, B); A.__dcOpen(); B.__dcOpen(); };
  await acheck('turn: one ask before the pc, on both sides, and the pc is built on the answer', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__setTurn(()=>({ status:200, json:{ ok:true, ice:ICE_A, ttl:3600 }, err:'' }));
    B.__setTurn(()=>({ status:200, json:{ ok:true, ice:ICE_B, ttl:3600 }, err:'' }));
    await round(A, B);
    if(A.__turnCalls() !== 1) throw new Error('the offerer asks turn.php once, got ' + A.__turnCalls());
    if(!same(A.__pcCfg(), { iceServers:ICE_A })) throw new Error('the offerer pc must carry the answered list: ' + JSON.stringify(A.__pcCfg()));
    if(!A.__sessTurn()) throw new Error('a pc built on a credential must say so on the session');
    if(A.__turnLife() < 3500000) throw new Error('the credential is held with its ttl: ' + A.__turnLife());
    const t = pump(A, B); await flush();
    if(!t.includes('offer')) throw new Error('no offer went out: ' + t);
    if(B.__turnCalls() !== 1) throw new Error('the answerer asks once, after the offer arrives, got ' + B.__turnCalls());
    if(!same(B.__pcCfg(), { iceServers:ICE_B })) throw new Error('the answerer pc must carry ITS answered list: ' + JSON.stringify(B.__pcCfg()));
    if(!pump(B, A).includes('answer')) throw new Error('no answer went out');
    // The same player's spectator links ride the credential too, with no ask of their own.
    if(!same(A.__spMkPc('cafe0001'), { iceServers:ICE_A })) throw new Error('a spectator pc must be built on the held credential');
    await A.__spOffer('cafe0002'); await flush();
    if(!same(A.__spInCfg('cafe0002'), { iceServers:ICE_A })) throw new Error('_spOffer must build on the held credential');
    if(A.__turnCalls() !== 1) throw new Error('a held credential is never asked for again: ' + A.__turnCalls());
  });
  await acheck('turn: a held credential is reused while it has NET_TURN_MIN_MS of life, else a fresh one is asked for', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    let n = 0;
    A.__setTurn(()=>({ status:200, json:{ ok:true, ice:[{ urls:['turn:x'], username:'u' + (++n), credential:'c' }], ttl:3600 }, err:'' }));
    A.__turnSet(ICE_A, 30 * 60000 + 5000);   // just above the line: reused
    await round(A, B);
    if(A.__turnCalls() !== 0) throw new Error('a credential with life must not be asked for again');
    if(!same(A.__pcCfg(), { iceServers:ICE_A })) throw new Error('the held one builds the pc');
    A.__turnSet(ICE_A, 30 * 60000 - 5000);   // just below: a fresh one is asked for and used
    await round(A, B);
    if(A.__turnCalls() !== 1) throw new Error('under the line the credential is refreshed, got ' + A.__turnCalls());
    if(A.__pcCfg().iceServers[0].username !== 'u1') throw new Error('the pc must be built on the fresh answer: ' + JSON.stringify(A.__pcCfg()));
    if(A.__turnLife() < 3500000) throw new Error('the fresh one is held with its ttl');
  });
  await acheck('turn: a match riding the relay tops its credential up under the floor; a direct one never asks; the rebuild rides the fresh one', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    let n = 0;
    A.__setTurn(()=>({ status:200, json:{ ok:true, ice:[{ urls:['turn:x'], username:'u' + (++n), credential:'c' }], ttl:3600 }, err:'' }));
    A.__gameSess(B_ID, 'host'); A.__turnSet(ICE_A, 30 * 60000 - 5000);
    await A.__pathStat(['host', 'host']);
    A.__live(); await flush();
    if(A.__turnCalls() !== 0) throw new Error('a direct match never asks: ' + A.__turnCalls());
    await A.__pathStat(['relay', 'relay']);
    A.__live(); A.__live(); await flush();
    if(A.__turnCalls() !== 1) throw new Error('a relayed match under the floor asks once: ' + A.__turnCalls());
    if(A.__turnLife() < 3500000) throw new Error('the fresh one is held with its ttl: ' + A.__turnLife());
    A.__live(); await flush();
    if(A.__turnCalls() !== 1) throw new Error('with life in hand it asks no more: ' + A.__turnCalls());
    A.__reconnect(); await flush();
    if(!A.__pcCfg() || A.__pcCfg().iceServers[0].username !== 'u1') throw new Error('the rebuild builds on the fresh credential: ' + JSON.stringify(A.__pcCfg()));
    if(A.__turnCalls() !== 1) throw new Error('the rebuild itself asks nothing: ' + A.__turnCalls());
    // Under DISABLED the pass asks nothing, whatever the path says.
    A.__turnSet(ICE_A, 1000); A.__setTurnMode(2);
    A.__live(); await flush();
    if(A.__turnCalls() !== 1) throw new Error('DISABLED tops nothing up: ' + A.__turnCalls());
  });
  await acheck('turn: 503 = STUN only, no retry within NET_TURN_RETRY_MS, and a failed STUN-only pc ends the attempt', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__setTurn(()=>({ status:503, json:null, err:'turn_unavailable' }));
    await round(A, B);
    if(A.__turnCalls() !== 1) throw new Error('asked once, got ' + A.__turnCalls());
    if(!same(A.__pcCfg(), { iceServers:STUN_ONLY })) throw new Error('a refusal builds the pre-4.22 pc: ' + JSON.stringify(A.__pcCfg()));
    if(A.__sessTurn()) throw new Error('a STUN-only pc must not claim a credential');
    if(A.__turnLife() !== 0) throw new Error('nothing is held after a refusal');
    await round(A, B);
    if(A.__turnCalls() !== 1) throw new Error('a refusal holds the next ask off; got ' + A.__turnCalls());
    pump(A, B); await flush(); pump(B, A); await flush();   // answered: from here a failure is a path that failed
    A.__out.length = 0;
    A.__rtcFail(); await flush();
    if(A.__state().sess) throw new Error('the attempt must have ended: ' + JSON.stringify(A.__state()));
    if(A.__state().msg !== 'NO PATH - P2P FAILED') throw new Error('and says why: ' + A.__state().msg);
    if(!A.__out.some(s => s.type === 'bye')) throw new Error('the peer is told');
  });
  await acheck('turn: a failed connect on a credential ends the attempt', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__setTurn(()=>({ status:200, json:{ ok:true, ice:ICE_A, ttl:3600 }, err:'' }));
    await round(A, B);
    if(!A.__sessTurn()) throw new Error('precondition: built on the credential');
    pump(A, B); await flush(); pump(B, A); await flush();
    A.__out.length = 0;
    A.__rtcFail(); await flush();
    if(A.__state().sess) throw new Error('the attempt must have ended: ' + JSON.stringify(A.__state()));
    if(A.__state().msg !== 'NO PATH - P2P AND TURN FAILED') throw new Error('and says what it tried: ' + A.__state().msg);
    if(!A.__out.some(s => s.type === 'bye')) throw new Error('the peer is told');
  });
  await acheck('connect: the deadline restarts with the answer, and an offer nobody answered says NO RESPONSE', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    await round(A, B);
    if(A.__connArms !== 1) throw new Error('armed once when the pc is built, got ' + A.__connArms);
    pump(A, B); await flush(); pump(B, A); await flush();
    if(A.__connArms !== 2) throw new Error('the answer must restart it: the 6 s are for ICE, got ' + A.__connArms);
    const C = mk(A_ID), D = mk(B_ID);
    await round(C, D);
    C.__rtcFail(); await flush();
    if(C.__state().msg !== 'NO RESPONSE') throw new Error('no path was tried, so none failed: ' + C.__state().msg);
  });
  await acheck('connect: a failed attempt ends on an engine whose getStats throws', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__setStatsThrow(true);
    await round(A, B);
    pump(A, B); await flush(); pump(B, A); await flush();
    A.__rtcFail(); await flush();
    if(A.__state().sess) throw new Error('the attempt must have ended: ' + A.__state().msg);
    if(A.__state().msg !== 'NO PATH - P2P FAILED') throw new Error('and says why: ' + A.__state().msg);
  });
  await acheck('path: the transport names the pair in use, and every pair tried is on record', async () => {
    const A = mk(A_ID);
    A.__gameSess(B_ID, 'host');
    const pr = (id, l, r)=>[id, { type:'candidate-pair', nominated:true, state:'succeeded', localCandidateId:l, remoteCandidateId:r, requestsSent:3, responsesReceived:2, requestsReceived:1 }];
    A.__setStatsRaw([
      ['L1', { type:'local-candidate',  candidateType:'host',  address:'2001:db8::1' }], ['R1', { type:'remote-candidate', candidateType:'srflx', address:'2001:db8::2' }],
      ['L2', { type:'local-candidate',  candidateType:'relay', address:'192.0.2.1', relayProtocol:'udp' }], ['R2', { type:'remote-candidate', candidateType:'relay', address:'192.0.2.2' }],
      pr('P1', 'L1', 'R1'), pr('P2', 'L2', 'R2'),       // both nominated + succeeded: a relay pair swapped for a direct one
      ['T', { type:'transport', selectedCandidatePairId:'P1' }] ]);
    const r = await A.__pathStat(null);
    if(r.kind !== 'direct') throw new Error('the relay pair is not the one in use: ' + r.kind + ' ' + r.path);
    if(r.info.icePairs.length !== 2) throw new Error('both pairs belong in the export: ' + JSON.stringify(r.info.icePairs));
    if(r.info.icePairs[0] !== 'host v6 > srflx v6  succeeded nom  tx3 rx2 in1') throw new Error('one readable line per pair: ' + r.info.icePairs[0]);
  });
  await acheck('turn: DISABLED never asks and builds STUN only, whatever is held', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__setTurn(()=>({ status:200, json:{ ok:true, ice:ICE_A, ttl:3600 }, err:'' }));
    A.__turnSet(ICE_A, 3600000); A.__setTurnMode(2);
    await round(A, B);
    if(A.__turnCalls() !== 0) throw new Error('DISABLED asks for nothing');
    if(!same(A.__pcCfg(), { iceServers:STUN_ONLY })) throw new Error('DISABLED builds on STUN alone: ' + JSON.stringify(A.__pcCfg()));
    if(A.__sessTurn()) throw new Error('DISABLED never marks the session');
    if(!same(A.__spMkPc('cafe0001'), { iceServers:STUN_ONLY })) throw new Error('DISABLED covers spectator pcs too');
  });
  await acheck('turn: DISABLED is P2P only -- the peer\'s relay candidates are dropped and a failed pc ends the attempt', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__setTurnMode(2);
    // The whole handshake, so the offerer's remote description is set and candidates release.
    const full = async ()=>{ await round(A, B); pump(A, B); await flush(); pump(B, A); await flush(); };
    await full();
    if(!A.__state().sess) throw new Error('precondition: a session');
    const relay = { candidate:'candidate:9 1 udp 1 2606:4700::9 5000 typ relay raddr :: rport 0 generation 0', sdpMid:'0', sdpMLineIndex:0 };
    const host  = { candidate:'candidate:1 1 udp 1 2001:db8::1 5000 typ host generation 0', sdpMid:'0', sdpMLineIndex:0 };
    A.__deliver({ from:B_ID, to:A_ID, type:'ice', payload:JSON.stringify(relay) });
    A.__deliver({ from:B_ID, to:A_ID, type:'ices', payload:JSON.stringify([relay, host]) });
    await flush();
    const got = A.__iceAdded().map(c => c.candidate.split(' ')[0]);
    if(JSON.stringify(got) !== JSON.stringify(['candidate:1'])) throw new Error('only the host candidate reaches the pc: ' + JSON.stringify(got));
    // The same rule on a spectator link.
    A.__spMkIn('cafe0003');
    A.__deliver({ from:'cafe0003', to:A_ID, type:'ices', payload:JSON.stringify([{ sp:1, c:relay }, { sp:1, c:host }]) });
    await flush();
    if(A.__spAdded('cafe0003').length !== 1) throw new Error('the spectator link drops the relay candidate too: ' + A.__spAdded('cafe0003').length);
    A.__out.length = 0;
    A.__rtcFail(); await flush();
    if(A.__state().sess) throw new Error('the attempt ends: ' + JSON.stringify(A.__state()));
    if(A.__state().msg !== 'NO PATH - P2P ONLY') throw new Error('and says why: ' + A.__state().msg);
    // AUTO takes the relay candidate.
    A.__setTurnMode(0);
    await full();
    A.__deliver({ from:B_ID, to:A_ID, type:'ice', payload:JSON.stringify(relay) }); await flush();
    if(A.__iceAdded().length !== 1) throw new Error('AUTO adds the peer relay candidate');
  });
  await acheck('turn: FORCED builds relay-only pcs on the credential; without one the plain pc', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__setTurn(()=>({ status:200, json:{ ok:true, ice:ICE_A, ttl:3600 }, err:'' }));
    A.__setTurnMode(1);
    await round(A, B);
    if(A.__turnCalls() !== 1) throw new Error('FORCED asks like AUTO, got ' + A.__turnCalls());
    if(!same(A.__pcCfg(), { iceServers:ICE_A, iceTransportPolicy:'relay' })) throw new Error('FORCED = relay-only on the credential: ' + JSON.stringify(A.__pcCfg()));
    if(!A.__sessTurn()) throw new Error('a forced pc is a TURN pc');
    if(!same(A.__spMkPc('cafe0001'), { iceServers:ICE_A, iceTransportPolicy:'relay' })) throw new Error('FORCED covers spectator pcs too');
    // The server offers nothing: the match still happens, on the plain pc.
    A.__turnReset(); A.__setTurnMode(1);
    A.__setTurn(()=>({ status:503, json:null, err:'turn_unavailable' }));
    await round(A, B);
    if(!same(A.__pcCfg(), { iceServers:STUN_ONLY })) throw new Error('FORCED with no credential builds the plain pc: ' + JSON.stringify(A.__pcCfg()));
    if(A.__sessTurn()) throw new Error('...and it is not a TURN pc');
  });
  await acheck('turn: the wait for the ask is bounded at NET_TURN_WAIT_MS; a late answer is held for the next pc', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    let release = null;
    A.__setTurn(()=> new Promise(r => { release = r; }));
    A.__clampTimers();
    await round(A, B);
    await new Promise(r=>setTimeout(r, 20)); await flush();
    if(!A.__tmReq.includes(A.__turnWaitMs())) throw new Error('the bound must be armed at NET_TURN_WAIT_MS: ' + JSON.stringify(A.__tmReq));
    if(!A.__pcCfg()) throw new Error('past the bound the pc is built without waiting further');
    if(!same(A.__pcCfg(), { iceServers:STUN_ONLY })) throw new Error('...on STUN alone: ' + JSON.stringify(A.__pcCfg()));
    release({ status:200, json:{ ok:true, ice:ICE_A, ttl:3600 }, err:'' }); await flush();
    if(A.__turnLife() < 3500000) throw new Error('the late answer is held: ' + A.__turnLife());
    await round(A, B);
    if(A.__turnCalls() !== 1) throw new Error('the next pc uses what landed, no new ask; got ' + A.__turnCalls());
    if(!same(A.__pcCfg(), { iceServers:ICE_A })) throw new Error('the next pc is built on the late answer');
  });
  await acheck('turn: candidates drained beside the offer while the ask is out are parked, then fed to the pc', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    let release = null;
    B.__setTurn(()=> new Promise(r => { release = r; }));
    await round(A, B);
    const offer = A.__out.find(s => s.type === 'offer');
    const cand = (n)=> ({ candidate:'candidate:' + n + ' 1 udp 2113937151 2001:db8::' + n + ' 5000 typ host generation 0', sdpMid:'0', sdpMLineIndex:0 });
    // One drain: the offer, a single, a batch -- the host ships all three within a poll.
    B.__deliver(offer);
    B.__deliver({ from:A_ID, to:B_ID, type:'ice', payload:JSON.stringify(cand(1)) });
    B.__deliver({ from:A_ID, to:B_ID, type:'ices', payload:JSON.stringify([cand(2), cand(3)]) });
    await flush();
    if(B.__state().sess) throw new Error('no session while the ask is out');
    release({ status:200, json:{ ok:true, ice:ICE_B, ttl:3600 }, err:'' }); await flush();
    if(!B.__state().sess) throw new Error('the session is built once the ask lands');
    const got = B.__iceAdded().map(c => c.candidate.split(' ')[0]);
    if(JSON.stringify(got) !== JSON.stringify(['candidate:1', 'candidate:2', 'candidate:3'])) throw new Error('every drained candidate reaches the pc, in order: ' + JSON.stringify(got));
    // A candidate for somebody else, or after the ask, is not parked for this offer.
    B.__deliver({ from:'cafe0009', to:B_ID, type:'ice', payload:JSON.stringify(cand(4)) }); await flush();
    if(B.__iceAdded().length !== 3) throw new Error('a stranger is not parked');
  });
  await acheck('turn: with a credential held the answerer builds inside the drain that brought the offer', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    B.__turnSet(ICE_B, 3600000);
    await round(A, B);
    pump(A, B);   // no flush: the drain itself
    if(!B.__state().sess || !same(B.__pcCfg(), { iceServers:ICE_B })) throw new Error('held = no wait, the pc exists when the drain ends');
    if(B.__turnCalls() !== 0) throw new Error('nothing asked');
  });
  await acheck('turn: the overlay names the path -- a relay end on the selected pair reads turn, a host pair p2p', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__setTurn(()=>({ status:200, json:{ ok:true, ice:ICE_A, ttl:3600 }, err:'' }));
    A.__setTurnMode(1);
    await round(A, B);
    if(A.__state().msg !== 'CONNECTING (TURN)...') throw new Error('a relay-only pc says so on the lobby line: ' + A.__state().msg);
    A.__gameSess(B_ID, 'host'); A.__turnSet(ICE_A, 3600000);
    let r = await A.__pathStat(['relay', 'relay']);
    if(r.path.indexOf('relay/relay') !== 0 || r.path.indexOf('rtt 42ms') < 0) throw new Error('path line: ' + r.path);
    if(r.kind !== 'turn') throw new Error('pathKind: ' + r.kind);
    if(!/^vs .*  turn 42ms$/.test(r.vs)) throw new Error('vs line must say turn: ' + r.vs);
    if(r.p.indexOf('P0T') !== 0) throw new Error('the P line marks a relayed match T: ' + r.p);
    if(r.info.pathKind !== 'turn') throw new Error('the export carries pathKind: ' + JSON.stringify(r.info.pathKind));
    r = await A.__pathStat(['relay', 'relay', 'udp']);
    if(r.path.indexOf('relay(udp)/relay') !== 0) throw new Error('our relay end names its transport: ' + r.path);
    if(r.kind !== 'turn') throw new Error('and is still a relayed match: ' + r.kind);
    r = await A.__pathStat(['srflx', 'relay', 'tcp']);
    if(r.path.indexOf('srflx/relay  rtt') !== 0) throw new Error('a direct end carries no protocol, the peer end never does, and a relay end gets no family: ' + r.path);
    r = await A.__pathStat(['host', 'srflx']);
    if(r.path.indexOf('host/srflx v4') !== 0) throw new Error('a direct peer end carries its family: ' + r.path);
    r = await A.__pathStat(['host', 'host']);
    if(r.kind !== 'direct') throw new Error('a host pair is direct: ' + r.kind);
    if(!/^vs .*p2p.* 42ms$/.test(r.vs)) throw new Error('vs line must say p2p: ' + r.vs);
    if(r.p.indexOf('P0 ') !== 0) throw new Error('no mark on a direct match: ' + r.p);
    A.__setTurnMode(0);
    await round(A, B);
    if(A.__state().msg !== 'CONNECTING (P2P)...') throw new Error('AUTO keeps the P2P line: ' + A.__state().msg);
  });
  await acheck('turn: BACK during the credential wait builds no pc and sends nothing -- offerer', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    let release = null;
    A.__setTurn(()=> new Promise(r => { release = r; }));
    await round(A, B);
    A.__out.length = 0;
    A.__end();
    release({ status:200, json:{ ok:true, ice:ICE_A, ttl:3600 }, err:'' }); await flush();
    if(A.__state().sess) throw new Error('no session after BACK');
    if(A.__out.some(s => s.type === 'offer')) throw new Error('no offer goes out: ' + JSON.stringify(A.__out.map(s => s.type)));
    if(A.__turnLife() < 3500000) throw new Error('the answer is still held for the next pc');
    await round(A, B); await flush();
    if(!A.__state().sess) throw new Error('the next handshake builds normally');
  });
  await acheck('turn: BACK or the peer\'s bye during the credential wait builds no pc and answers nothing -- answerer', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    let release = null;
    B.__setTurn(()=> new Promise(r => { release = r; }));
    await round(A, B);
    const offer = A.__out.find(s => s.type === 'offer');
    B.__deliver(offer); await flush();
    B.__end();
    release({ status:200, json:{ ok:true, ice:ICE_B, ttl:3600 }, err:'' }); await flush();
    if(B.__state().sess) throw new Error('no session after BACK');
    if(B.__out.some(s => s.type === 'answer')) throw new Error('no answer goes out: ' + JSON.stringify(B.__out.map(s => s.type)));
    // Their bye inside the wait: the pc it would build has no peer.
    B.__turnReset(); B.__setTurn(()=> new Promise(r => { release = r; }));
    A.__out.length = 0; B.__out.length = 0;
    await round(A, B);
    B.__deliver(A.__out.find(s => s.type === 'offer')); await flush();
    B.__deliver({ from:A_ID, to:B_ID, type:'bye', payload:'' });
    release({ status:200, json:{ ok:true, ice:ICE_B, ttl:3600 }, err:'' }); await flush();
    if(B.__state().sess) throw new Error('no session after their bye');
    if(B.__state().msg !== 'OPPONENT LEFT') throw new Error('the lobby says why: ' + B.__state().msg);
    if(B.__out.some(s => s.type === 'answer')) throw new Error('no answer after their bye');
  });
  await acheck('turn: a feeder waiting on the credential parks the watcher\'s candidates and answers the newest offer once', async () => {
    const A = mk(A_ID);
    let release = null;
    A.__setTurn(()=> new Promise(r => { release = r; }));
    A.__spGrant('cafe0002');
    const cand = (n)=> ({ candidate:'candidate:' + n + ' 1 udp 1 10.0.0.' + n + ' 5000 typ host generation 0', sdpMid:'0', sdpMLineIndex:0 });
    // One drain: the watcher's offer, a single, a batch, then a fresh offer (it rebuilt).
    A.__deliver({ from:'cafe0002', to:A_ID, type:'offer', payload:JSON.stringify({ sp:1, sdp:{ type:'offer', sdp:'w1' }, v:'v4.0.0' }) });
    A.__deliver({ from:'cafe0002', to:A_ID, type:'ice', payload:JSON.stringify({ sp:1, c:cand(1) }) });
    A.__deliver({ from:'cafe0002', to:A_ID, type:'ices', payload:JSON.stringify([{ sp:1, c:cand(2) }, { sp:1, c:cand(3) }]) });
    A.__deliver({ from:'cafe0002', to:A_ID, type:'offer', payload:JSON.stringify({ sp:1, sdp:{ type:'offer', sdp:'w2' }, v:'v4.0.0' }) });
    await flush();
    if(A.__spOutN('cafe0002') !== 0) throw new Error('no link while the wait is out');
    if(A.__turnCalls() !== 1) throw new Error('one ask, got ' + A.__turnCalls());
    release({ status:200, json:{ ok:true, ice:ICE_A, ttl:3600 }, err:'' }); await flush();
    if(A.__spOutN('cafe0002') !== 1) throw new Error('exactly one link for the two offers, got ' + A.__spOutN('cafe0002'));
    if(!same(A.__spOutCfg('cafe0002'), { iceServers:ICE_A })) throw new Error('built on the answered credential');
    const got = A.__spAdded('cafe0002').map(c => c.candidate.split(' ')[0]);
    if(JSON.stringify(got) !== JSON.stringify(['candidate:1', 'candidate:2', 'candidate:3'])) throw new Error('every parked candidate reaches the link, in order: ' + JSON.stringify(got));
    if(A.__out.filter(s => s.type === 'answer').length !== 1) throw new Error('exactly one answer: ' + JSON.stringify(A.__out.map(s => s.type)));
    // A stranger's candidate during a wait is not parked.
    A.__turnReset(); A.__setTurn(()=> new Promise(r => { release = r; }));
    A.__deliver({ from:'cafe0002', to:A_ID, type:'offer', payload:JSON.stringify({ sp:1, sdp:{ type:'offer', sdp:'w3' }, v:'v4.0.0' }) });
    A.__deliver({ from:'cafe0009', to:A_ID, type:'ice', payload:JSON.stringify({ sp:1, c:cand(9) }) });
    await flush();
    release({ status:200, json:{ ok:true, ice:ICE_A, ttl:3600 }, err:'' }); await flush();
    if(A.__spAdded('cafe0002').length !== 0) throw new Error('a stranger is not parked: ' + A.__spAdded('cafe0002').length);
  });
  await acheck('turn: a second copy of the offer during the ask is dropped, never answered twice', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    let release = null;
    B.__setTurn(()=> new Promise(r => { release = r; }));
    await round(A, B);
    const offer = A.__out.find(s => s.type === 'offer');
    if(!offer) throw new Error('no offer');
    const pcs = B.__pcCount();
    B.__deliver(offer); B.__deliver(offer); await flush();   // two in one drain, the ask still out
    if(B.__turnCalls() !== 1) throw new Error('one ask in flight at a time, got ' + B.__turnCalls());
    release({ status:200, json:{ ok:true, ice:ICE_B, ttl:3600 }, err:'' }); await flush();
    if(B.__pcCount() !== pcs + 1) throw new Error('exactly one pc for the two copies, got ' + (B.__pcCount() - pcs));
    if(B.__out.filter(s => s.type === 'answer').length !== 1) throw new Error('exactly one answer: ' + JSON.stringify(B.__out.map(s => s.type)));
    if(!same(B.__pcCfg(), { iceServers:ICE_B })) throw new Error('built on the answer');
    B.__deliver(offer); await flush();   // the host re-sends: the pc exists now, the re-send path answers again
    if(B.__out.filter(s => s.type === 'answer').length !== 2) throw new Error('a re-sent offer after the pc exists is answered off it');
    if(B.__pcCount() !== pcs + 1) throw new Error('...without a new pc');
  });

  // ---------------------------------------------------------------- P2P mode
  // The SIGNALS are what we verify: the invite/accept types on the wire.
  check('p2p mode: plain invite/accept types on the wire', () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__invite(B_ID);
    const t1 = pump(A, B);
    if(!t1.includes('invite')) throw new Error('expected a plain invite, got ' + t1);
    if(B.__dialog() !== A_ID) throw new Error('B did not surface the p2p invite');
    B.__answer(true);
    const t2 = pump(B, A);
    if(!t2.includes('accept')) throw new Error('expected a plain accept, got ' + t2);
  });

  // peer-net hint: the server's IPv6 for the peer de-obfuscates its mDNS host
  // candidate into a directly-connectable one (real IP + the revealed port). IPv4
  // and non-mDNS candidates are left alone.
  await acheck('peer-net de-obfuscates an mDNS IPv6 candidate to a real one', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    B.__turnSet(ICE_B, 3600000);      // a credential held: nothing to ask, so B builds inside the drain
    const flush = () => new Promise(r=>setTimeout(r,0));
    A.__invite(B_ID); pump(A, B);
    B.__answer(true); pump(B, A);     // A gets the accept and kicks off its async offer
    await flush();                    // let A's createOffer/setLocalDescription resolve + push the offer
    pump(A, B);                       // A's offer -> B builds its (answerer) PC synchronously
    if(!B.__state().sess) throw new Error('B has no P2P session to add candidates to');
    // Server drops peer-net into B's mailbox: A's real IPv6, same family.
    B.__deliver({ from:'server', to:B_ID, type:'peer-net',
      payload: JSON.stringify({ peer:A_ID, ip:'2001:db8::a', family:6, self_ip:'2001:db8::b', self_family:6 }) });
    // A's mDNS host candidate arrives in the SAME drained batch as the offer, i.e.
    // while B's setRemoteDescription is still resolving. A real pc REJECTS
    // addIceCandidate before the remote description is set (and delivery is one-shot,
    // so a rejected candidate is lost for good): it must be PARKED now and flushed the
    // moment the description settles -- never fed to the pc early.
    B.__deliver({ from:A_ID, to:B_ID, type:'ice',
      payload: JSON.stringify({ candidate:'candidate:1 1 udp 2113937151 9f3a-4b.local 51234 typ host generation 0', sdpMid:'0', sdpMLineIndex:0 }) });
    if(B.__iceAdded().length) throw new Error('candidates must be parked until the remote description settles');
    await flush();                    // B's setRemoteDescription resolves -> the parked candidates flush
    const added = B.__iceAdded();
    if(!added.some(c=>/\.local /.test(c.candidate||''))) throw new Error('the original mDNS candidate was not added');
    const deob = added.find(c=>/ 2001:db8::a 51234 typ host/.test(c.candidate||''));
    if(!deob) throw new Error('no de-obfuscated real-IPv6 candidate was added');
    if((+deob.candidate.split(' ')[3]) <= 2113937151) throw new Error('the de-obfuscated candidate must outrank its mDNS twin');
    // A server-reflexive candidate (already a real IP) must NOT be grafted again, and a
    // v4 literal enters the moment it arrives: no timer of ours in front of ICE.
    const n0 = B.__iceAdded().length;
    B.__deliver({ from:A_ID, to:B_ID, type:'ice',
      payload: JSON.stringify({ candidate:'candidate:2 1 udp 1694498815 203.0.113.7 40000 typ srflx raddr 0.0.0.0 rport 0', sdpMid:'0', sdpMLineIndex:0 }) });
    if(B.__iceAdded().length !== n0 + 1) throw new Error('a non-mDNS candidate must add exactly once, at once (no graft, no hold)');
    const v4 = B.__iceAdded()[n0];
    if((+v4.candidate.split(' ')[3]) !== 1694498815) throw new Error('a v4 candidate keeps its own priority: ' + v4.candidate);
  });

  // ------------------------------------------------- batched ICE (`ices`)
  const cand = (i)=>({ candidate:'candidate:' + i + ' 1 udp 2113937151 2001:db8::' + i + ' 5000 typ host',
                       sdpMid:'0', sdpMLineIndex:0 });
  const addrs = (list)=> list.map(c => (/ (2001:db8::[0-9a-f]+) /.exec(c.candidate||'')||[])[1]).join(',');
  const txSess = ()=>{
    const A = mk(A_ID);
    A.__gameSess(B_ID, 'host');
    A.__out.splice(0);
    return A;
  };

  // Every wait in this block outlasts the gather window by design. Read the window rather
  // than infer it: a widening that slipped past those waits would leave each of them timing
  // out into an empty __out and reporting a batcher that never fired as one that never batched.
  check('the gather window is the one every wait in this block is sized for', () => {
    const A = txSess();
    if(A.__iceWin() !== 100) throw new Error('expected a 100ms gather window, got ' + A.__iceWin());
    if(A.__iceWin() >= 200) throw new Error('a window the waits below cannot outlast: ' + A.__iceWin());
  });

  await acheck('the first candidate goes alone, the tail leaves as one ices', async () => {
    const A = txSess();
    for(let i = 1; i <= 5; i++) A.__iceOut(cand(i));
    let out = A.__out.splice(0);
    if(out.length !== 1 || out[0].type !== 'ice')
        throw new Error('the first candidate must go alone and at once, got ' + JSON.stringify(out.map(x=>x.type)));
    if(A.__icePend() !== 4) throw new Error('the tail must still be collecting, pending=' + A.__icePend());
    await new Promise(r => setTimeout(r, 200));   // the gather window
    out = A.__out.splice(0);
    if(out.length !== 1 || out[0].type !== 'ices')
        throw new Error('the tail must leave as ONE ices, got ' + JSON.stringify(out.map(x=>x.type)));
    const arr = JSON.parse(out[0].payload);
    if(!Array.isArray(arr) || arr.length !== 4) throw new Error('the payload must be an array of the whole tail, got ' + out[0].payload.slice(0,60));
    if(addrs(arr) !== '2001:db8::2,2001:db8::3,2001:db8::4,2001:db8::5')
        throw new Error('the batch must keep gather order, got ' + addrs(arr));
  });


  // The first candidate goes alone because it is the one that matters -- but "alone" costs a
  // request of its own, and a request of OURS already in flight is exactly the collision the
  // gather window exists to avoid. So the head skips its solo trip and rides the batch.
  await acheck('with a request of ours in flight the first candidate rides the batch', async () => {
    const A = txSess();
    A.__flight(1);
    for(let i = 1; i <= 3; i++) A.__iceOut(cand(i));
    if(A.__out.length !== 0)
        throw new Error('nothing may leave beside our own request, got ' + JSON.stringify(A.__out.map(x=>x.type)));
    if(A.__icePend() !== 3) throw new Error('the head must be buffered with the tail, pending=' + A.__icePend());
    await new Promise(r => setTimeout(r, 200));   // the gather window
    A.__flight(0);
    const out = A.__out.splice(0);
    if(out.length !== 1 || out[0].type !== 'ices')
        throw new Error('the whole burst must leave as ONE ices, got ' + JSON.stringify(out.map(x=>x.type)));
    if(addrs(JSON.parse(out[0].payload)) !== '2001:db8::1,2001:db8::2,2001:db8::3')
        throw new Error('the batch must carry the head as well, got ' + addrs(JSON.parse(out[0].payload)));
  });

  check('a batch never exceeds the contract cap of 24', () => {
    const A = txSess();
    for(let i = 1; i <= 30; i++) A.__iceOut(cand(i));   // 1 alone + 29 into the buffer
    const out = A.__out.splice(0);
    const bat = out.filter(x => x.type === 'ices');
    if(bat.length !== 1) throw new Error('expected exactly one full-cap flush, got ' + bat.length);
    const arr = JSON.parse(bat[0].payload);
    if(arr.length !== 24) throw new Error('the cap must flush at 24, got ' + arr.length);
    if(A.__icePend() !== 5) throw new Error('the remainder must stay buffered, pending=' + A.__icePend());
  });

  // Half a batch is exactly the silent narrowing of the candidate set the retry exists
  // to prevent: the retry re-sends the WHOLE array, never its last element.
  await acheck('a 5xx retry re-sends the whole array', async () => {
    const A = txSess();
    A.__iceOut(cand(1));            // the lone first candidate, accepted: it has its own retry
    A.__setSigFail(500);
    for(let i = 2; i <= 4; i++) A.__iceOut(cand(i));
    await new Promise(r => setTimeout(r, 200));
    A.__out.splice(0);                              // the first (refused) attempt
    await new Promise(r => setTimeout(r, 500));     // the one retry
    const out = A.__out.splice(0);
    if(out.length !== 1 || out[0].type !== 'ices') throw new Error('expected exactly one ices retry, got ' + JSON.stringify(out.map(x=>x.type)));
    const arr = JSON.parse(out[0].payload);
    if(arr.length !== 3) throw new Error('the retry must carry the whole array, got ' + arr.length);
    if(addrs(arr) !== '2001:db8::2,2001:db8::3,2001:db8::4') throw new Error('the retry must carry the same array, got ' + addrs(arr));
    A.__setSigFail(0);
  });

  await acheck('a candidate POST that never completed is retried once', async () => {
    const A = txSess();
    A.__setSigFail(-1);                               // the connection dropped: no status at all
    A.__iceOut(cand(1));
    await new Promise(r => setTimeout(r, 50));
    A.__out.splice(0);
    A.__setSigFail(0);
    await new Promise(r => setTimeout(r, 500));
    const out = A.__out.splice(0);
    if(out.length !== 1 || out[0].type !== 'ice') throw new Error('expected exactly one ice retry, got ' + JSON.stringify(out.map(x=>x.type)));
  });

  // The receiving half: what A batched is what B feeds its pc, in order and unchanged --
  // a batched candidate must take exactly the path a lone one takes.
  await acheck('the batch A sends is the candidate set B adds, in order', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    const flush = () => new Promise(r=>setTimeout(r,0));
    A.__invite(B_ID); pump(A, B);
    B.__answer(true); pump(B, A);
    await flush();
    pump(A, B);                       // A's offer -> B builds its answerer PC
    await flush();                    // ...and its remote description settles
    if(!B.__state().sess) throw new Error('B has no P2P session to add candidates to');
    A.__out.splice(0);
    for(let i = 1; i <= 5; i++) A.__iceOut(cand(i));
    await new Promise(r => setTimeout(r, 200));
    const types = pump(A, B);
    if(types.join(',') !== 'ice,ices') throw new Error('expected one ice then one ices, got ' + types.join(','));
    await flush();
    const added = B.__iceAdded();
    if(added.length !== 5) throw new Error('B must add all five candidates, got ' + added.length);
    if(addrs(added) !== '2001:db8::1,2001:db8::2,2001:db8::3,2001:db8::4,2001:db8::5')
        throw new Error('B must add them in gather order, got ' + addrs(added));
    // FALSIFICATION: the payload is an ARRAY by contract. Anything else is a peer that
    // does not speak this, and one bad signal may never poison a forming connection.
    const n0 = added.length;
    B.__deliver({ from:A_ID, to:B_ID, type:'ices', payload: JSON.stringify(cand(9)) });
    B.__deliver({ from:A_ID, to:B_ID, type:'ices', payload: 'not json at all' });
    await flush();
    if(B.__iceAdded().length !== n0) throw new Error('a non-array ices payload must be ignored');
  });

  // The SPECTATOR leg. It negotiates its own connection to somebody who is not the duel
  // peer; one signal.php POST per candidate would be a dozen requests aimed at the feeder,
  // who is playing the match and is the slowest node in it to drain a mailbox. Same
  // batcher, same window, same cap.
  const SPEC_PEER = 'cccccccc';
  const uncork = (list)=> list.map(x => x.c);
  await acheck('a spectator link batches its ICE through the duel batcher', async () => {
    const A = txSess();
    A.__spMkIn(SPEC_PEER);
    A.__out.splice(0);
    for(let i = 1; i <= 5; i++) A.__spGather(SPEC_PEER, cand(i));
    let out = A.__out.splice(0);
    if(out.length !== 1 || out[0].type !== 'ice' || out[0].to !== SPEC_PEER)
        throw new Error('the first candidate must go alone to the feeder, got ' + JSON.stringify(out.map(x=>x.type)));
    const one = JSON.parse(out[0].payload);
    if(one.sp !== 1 || !one.c) throw new Error('a lone spectator candidate must keep the sp marker: ' + out[0].payload.slice(0,60));
    await new Promise(r => setTimeout(r, 200));
    out = A.__out.splice(0);
    if(out.length !== 1 || out[0].type !== 'ices')
        throw new Error('the tail must leave as ONE ices, got ' + JSON.stringify(out.map(x=>x.type)));
    const arr = JSON.parse(out[0].payload);
    // An array has nowhere to carry ONE marker, so every entry carries it: the routing at
    // the far end reads the first, and a batch is one pc worth of candidates or nothing.
    if(!arr.every(e => e && e.sp === 1))
        throw new Error('every entry of a spectator batch must carry the sp marker: ' + out[0].payload.slice(0,80));
    if(addrs(uncork(arr)) !== '2001:db8::2,2001:db8::3,2001:db8::4,2001:db8::5')
        throw new Error('the batch must keep gather order, got ' + addrs(uncork(arr)));
    A.__spDrop(SPEC_PEER);
  });

  // The marker is the whole of what tells a spectator signal from a duel one. Both arrive
  // here from the SAME id, which is what the router has to get right with nobody to ask.
  await acheck('an ices is routed by its marker, never by who sent it', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    const flush = () => new Promise(r=>setTimeout(r,0));
    A.__invite(B_ID); pump(A, B);
    B.__answer(true); pump(B, A);
    await flush();
    pump(A, B);
    await flush();
    if(!B.__state().sess) throw new Error('B has no P2P session to route against');
    B.__spMkIn(A_ID);     // ...and a feed from the very same id
    const d0 = B.__iceAdded().length, s0 = B.__spAdded(A_ID).length;
    B.__deliver({ from:A_ID, to:B_ID, type:'ices',
                  payload: JSON.stringify([1, 2].map(i => ({ c:cand(i), sp:1 }))) });
    await flush();
    if(B.__iceAdded().length !== d0) throw new Error('spectator candidates must never reach the duel pc');
    if(B.__spAdded(A_ID).length !== s0 + 2)
        throw new Error('the spectator link must take the whole batch, got ' + (B.__spAdded(A_ID).length - s0));
    // ...and the same array unmarked still belongs to the match.
    B.__deliver({ from:A_ID, to:B_ID, type:'ices', payload: JSON.stringify([cand(3), cand(4)]) });
    await flush();
    if(B.__spAdded(A_ID).length !== s0 + 2) throw new Error('an unmarked batch must not reach the spectator link');
    if(B.__iceAdded().length !== d0 + 2)
        throw new Error('an unmarked batch belongs to the duel, got ' + (B.__iceAdded().length - d0));
    B.__spDrop(A_ID);
  });

  await acheck('the sweep warms the socket first: the cold sample is never the anchor', async () => {
    const A = mk(A_ID);
    const r = await A.__syncCold();
    if(!r.anchored) throw new Error('the sweep must anchor');
    if(r.calls !== 4) throw new Error('a sweep is four requests, the first a throwaway: got ' + r.calls);
    if(r.rtt !== 30) throw new Error('the anchor must come from a warm sample (rtt 30), got rtt ' + r.rtt);
    if(!r.reported || r.lat !== 30) throw new Error('the latency report is the warm samples only, got ' + r.lat);
  });

  // ------------------------------------- API 4.4: the clock anchor and its two hints
  // q_ms is the part of this round trip the server spent waiting for a worker. It is not
  // symmetric, so halving it puts the WHOLE error into the offset instead of half of it --
  // and half of a 51ms queue is 1.5 ticks at 60Hz, which is a visibly different start.
  await acheck('a start never moves the clock: t.txt is the only source', async () => {
    const A = mk(A_ID);
    A.__gameSess(B_ID, 'host');
    const busy = await A.__startWith({ q_ms: 51 });
    if(busy.rtt !== 99999) throw new Error('a queued start must not touch the anchor, rtt=' + busy.rtt);
    const B = mk(B_ID);
    B.__gameSess(A_ID, 'host');
    const idle = await B.__startWith({ q_ms: 0 });
    if(idle.rtt !== 99999) throw new Error('an unqueued start must not touch the anchor either, rtt=' + idle.rtt);
  });

  // A request that goes out beside another of ours pays the scheduling slice twice over --
  // which is what the server measured at the deal moment. So a start passes the gate, on the
  // EXEMPT lane: it is the duel handshake, the one thing a parked poll may not hold back, and
  // the stale gate leaves a 1 s budget a background wait would eat. Exempt is not ungated --
  // it still stands behind another request of ours, because a THIRD beside the poll is
  // forbidden. And the pts is read AFTER the wait, or it is old by the time it is sent.
  await acheck('the start request passes the pacing gate before its body is built', async () => {
    const A = mk(A_ID);
    A.__gameSess(B_ID, 'host');
    const r = await A.__startWith({});
    if(r.order.join(' ') !== 'gate:solo post:pts')
      throw new Error('start.php must take the exempt lane first, then read a fresh pts: ' + r.order.join(' '));
  });

  // The anchor is refreshed by AGE, never by the start itself: a pts is computed at send
  // time from whatever anchor is held. A first start sweeps only on a stale anchor -- or
  // on the server's resync hint, the pair cross-check only the server can make (it sees
  // BOTH clients' clocks proved against the same start). A rematch never sweeps.
  await acheck('a start sweeps on a stale anchor or a resync hint, once; a rematch never', async () => {
    const A = mk(A_ID);
    A.__gameSess(B_ID, 'host');
    const fresh = await A.__startWith({}, 'first');
    if(fresh.sync.length) throw new Error('a first start on a fresh anchor must not sweep, got ' + fresh.sync.join(','));
    const stale = await A.__startWith({}, 'first', true);
    if(stale.sync.join(',') !== 'sweep') throw new Error('a first start on a stale anchor must sweep, got ' + stale.sync.join(','));
    await A.__startWith({ resync: true }, 'first');
    const after = await A.__startWith({}, 'first');
    if(after.sync.join(',') !== 'sweep') throw new Error('the start after a resync must sweep regardless of age, got ' + after.sync.join(','));
    const later = await A.__startWith({}, 'first');
    if(later.sync.length) throw new Error('resync must be spent once, not latched');
    const again = await A.__startWith({}, 'rematch', true);
    if(again.sync.length) throw new Error('a rematch never sweeps, even on a stale anchor, got ' + again.sync.join(','));
  });

  // The REAL test: a structural desync (which the per-owner 'st' can never heal -- it carries no
  // level/bars/phase) must be resynced by the host's full-state 'rs' while BOTH sims keep ticking
  // and exchange packets both ways -- and it must STAY converged, not loop.
  check('a full resync converges two continuously-ticking sims and stays converged', () => {
    const A = mk(A_ID), B = mk(B_ID);                    // A = host (index 0), B = peer (index 1)
    A.__duelStart(0xF00D, 'host', 400);
    B.__duelStart(0xF00D, 'peer', 400);
    const step = (n)=>{ for(let i=0;i<n;i++){ A.__tick(1); B.__tick(1); A.__drain().forEach(p=>B.__recv(p)); B.__drain().forEach(p=>A.__recv(p)); } };
    step(40);
    if(A.__hashNow() !== B.__hashNow()) throw new Error('setup: synced sims must match');
    B.__corruptStructural();                             // structural divergence the 'st' path cannot fix
    if(A.__hashNow() === B.__hashNow()) throw new Error('setup: corruption should differ');
    // Keep both ticking + exchanging: the host must DETECT the desync and ship a full resync that
    // actually converges them (this is what looped before).
    let converged = false;
    for(let i=0;i<160 && !converged;i++){ step(1); if(A.__hashNow() === B.__hashNow()) converged = true; }
    if(!converged){
      const af = A.__hashFields(), bf = B.__hashFields(), diff = [];
      for(const k in af) if(af[k] !== bf[k]) diff.push(k + '[A=' + A.__field(k) + ' B=' + B.__field(k) + ']');
      throw new Error('resync never converged. desync=' + B.__rbDbg().desync + ' fix=' + B.__rbDbg().fix + ' DIFF: ' + diff.join(' | ').slice(0,400));
    }
    // And it holds: no re-divergence, no resync loop.
    step(80);
    if(A.__hashNow() !== B.__hashNow()) throw new Error('sims did not STAY converged after the resync');
  });

  // Mid-game reconnect: a dropped p2p link is rebuilt with an rc offer/answer that keeps
  // the SAME session (epoch, seed, sim) -- it must not restart the match.
  await acheck('a reconnect rebuilds the link (rc offer/answer) without restarting the match', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__gameSess(B_ID, 'host'); B.__gameSess(A_ID, 'peer');
    const seedBefore = B.__state().sess.seed, epochBefore = B.__state().sess.epoch;
    A.__reconnect();
    if(!A.__rcDbg().rc) throw new Error('host did not enter the reconnecting state');
    await new Promise(r=>setTimeout(r,0));                 // let the async re-offer resolve
    const off = A.__out.find(s=>s.type==='offer');
    if(!off || !JSON.parse(off.payload).rc) throw new Error('host did not send an rc reconnect offer');
    pump(A, B);                                            // deliver the rc offer to B (still in the game with A)
    await new Promise(r=>setTimeout(r,0));                 // let B's async re-answer resolve
    if(B.__state().sess.seed !== seedBefore || B.__state().sess.epoch !== epochBefore)
      throw new Error('reconnect must NOT reset the peer session (seed/epoch changed)');
    const ans = B.__out.find(s=>s.type==='answer');
    if(!ans || !JSON.parse(ans.payload).rc) throw new Error('peer did not send an rc reconnect answer');
    // The last packet is fresh, but the rebuilt channel is not open: the reconnect stands.
    B.__live();
    if(!B.__rcDbg().rc) throw new Error('a reconnect is not done before its channel is open');
    B.__dcOpen();
    if(B.__rcDbg().rc) throw new Error('the open channel ends the reconnect');
    // The host repeats its offer until an answer lands, so a copy can arrive after the open.
    const n = B.__pcCount();
    B.__deliver({ from:A_ID, type:'offer', payload:off.payload });
    await new Promise(r=>setTimeout(r,0));
    if(B.__pcCount() !== n) throw new Error('a repeated offer must not tear the healthy link down');
  });

  // ---------------------------------------------------------------- decline
  check('decline: the inviter is told and drops the handshake', () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__invite(B_ID); pump(A, B);
    B.__answer(false);
    const t = pump(B, A);
    if(!t.includes('decline')) throw new Error('expected a decline, got ' + t);
    if(A.__state().hs.sent !== null) throw new Error('A must drop the handshake on decline');
    if(A.__state().msg !== 'DECLINED') throw new Error('A must show DECLINED, got ' + A.__state().msg);
    if(A.__state().sess) throw new Error('a declined invite must not leave a session');
  });

  // ---------------------------------------------------------------- lost offer
  // The real-world killer: signals are one-shot. Drop A's offer entirely and the
  // retry must re-deliver it and still connect both sides.
  await acheck('lost offer: the retry re-delivers it and the connect still completes', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    await round(A, B);                 // A has offered
    A.__out.splice(0);                 // <-- the offer is LOST in transit
    if(B.__state().sess) throw new Error('B must not have a session yet');
    A.__ageOffer(3000); A.__hsTick();  // retry fires
    const t = pump(A, B);
    if(!t.includes('offer')) throw new Error('the lost offer must be re-sent, got ' + t);
    if(A.__state().hs.tries !== 2) throw new Error('retry count not tracked');
    await flush();
    const bs = B.__state();
    if(!bs.sess) throw new Error('B must connect from the re-sent offer');
    if(bs.sess.seed !== A.__state().sess.seed) throw new Error('re-sent offer carried a different seed');
    if(!B.__out.some(s => s.type === 'answer')) throw new Error('B must answer the re-sent offer');
  });

  // ---------------------------------------------------------------- lost answer
  // A's answer never arrives, so A re-sends the offer. B already has the session:
  // the duplicate must NOT reset it, only re-answer.
  await acheck('lost answer: a duplicate offer re-answers without resetting B', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    await round(A, B);
    pump(A, B); await flush();         // offer delivered, B builds its session
    if(!B.__state().sess) throw new Error('B has no session to keep');
    const seedBefore = B.__state().sess.seed;
    B.__out.splice(0);                 // <-- B's answer is LOST
    A.__ageOffer(3000); A.__hsTick();
    pump(A, B); await flush();         // duplicate offer reaches B
    const bs = B.__state();
    if(!bs.sess) throw new Error('a duplicate offer destroyed B\s session');
    if(bs.sess.seed !== seedBefore) throw new Error('a duplicate offer rebuilt B\s session');
    const t = pump(B, A);
    if(!t.includes('answer')) throw new Error('B must re-answer a duplicate offer, got ' + t);
    if(A.__state().hs.offerTo !== null) throw new Error('the re-answer must end the retry');
  });

  // ------------------------------------------------------------------- re-offer
  // Told apart by the OFFER, not by the peer. A re-sent offer (our answer was lost) and a
  // brand-new one from a host that tore its own attempt down and rebuilt (a tournament
  // ceremony re-offering, a reconnect) arrive as the same signal type from the same id --
  // and answering the second off the pc built for the first can never connect, because the
  // credentials in that answer belong to a pc neither side still has. It looks exactly like
  // a peer who will not come: the ladder re-offers, gets the dead answer back every time,
  // and the match hangs until it is given up on.
  await acheck('re-offer: a NEW offer is answered off a fresh pc, a re-sent one is not', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    const flush = () => new Promise(r => setTimeout(r, 0));
    A.__qmOffer(B_ID); await flush();
    const off1 = A.__out.find(s => s.type === 'offer');
    if(!off1) throw new Error('A never offered');
    B.__deliver(off1); await flush();
    const first = B.__out.filter(s => s.type === 'answer').pop();
    if(!first) throw new Error('B never answered the offer');
    const sdp1 = JSON.parse(first.payload).sdp.sdp;
    // The SAME offer again: our answer was lost, so re-answer off the pc already built.
    B.__out.splice(0);
    B.__deliver(off1); await flush();
    const dup = B.__out.filter(s => s.type === 'answer').pop();
    if(!dup) throw new Error('B must re-answer a duplicate offer');
    if(JSON.parse(dup.payload).sdp.sdp !== sdp1) throw new Error('a duplicate offer rebuilt B\'s pc');
    // A gives up on that attempt and offers again off a new pc.
    A.__out.splice(0); B.__out.splice(0);
    A.__qmOffer(B_ID); await flush();
    const off2 = A.__out.find(s => s.type === 'offer');
    if(!off2) throw new Error('A never re-offered');
    if(JSON.parse(off2.payload).sdp.sdp === JSON.parse(off1.payload).sdp.sdp)
      throw new Error('the harness minted one sdp for two pcs: the case cannot be tested');
    B.__deliver(off2); await flush();
    const ans2 = B.__out.filter(s => s.type === 'answer').pop();
    if(!ans2) throw new Error('B never answered the re-offer');
    if(JSON.parse(ans2.payload).sdp.sdp === sdp1)
      throw new Error('B answered a new offer with the answer from its dead pc');
  });

  // ---------------------------------------------------------------- navigation
  // The bug that started the review: an invite arriving on another screen used to
  // route through netLobbyEnter and wipe our own in-flight handshake.
  await acheck('navigation: an incoming invite does not kill our outgoing handshake', async () => {
    const A = mk(A_ID), B = mk(B_ID), C = mk('cccccccc');
    A.__invite(B_ID); pump(A, B);      // A is waiting on B
    // ...meanwhile C invites A while A sits on the 1vs1 menu
    C.__invite(A_ID); pump(C, A);
    if(A.__state().hs.sent !== B_ID) throw new Error('C\s invite wiped A\s handshake with B');
    // B's accept must still be honoured
    B.__answer(true); pump(B, A); await flush();
    if(!A.__state().sess) throw new Error('A ignored B\s accept after C\s invite arrived');
  });

  // ------------------------------------------------------------------ debris
  // A dead session with the very peer who accepts must not swallow the accept: the offer
  // is built off a fresh session and still goes out.
  await acheck('debris: a stale session never swallows the accept -- the offer still goes out', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__invite(B_ID); pump(A, B);
    A.__debris(B_ID);
    B.__answer(true); pump(B, A); await flush();
    const st = A.__state();
    if(!st.sess || st.sess.role !== 'host') throw new Error('debris must be replaced by the offerer session: ' + JSON.stringify(st));
    if(!A.__out.some(s => s.type === 'offer')) throw new Error('the offer must still go out');
  });

  // ------------------------------------------------------- snake looks in sync
  // Both clients must derive the SAME colour/cosmetic pair, keyed on player index
  // (P0 = host). Before, each side rendered P0 with its OWN colour, so the two
  // players saw different colours for the same snakes.
  await acheck('duel looks: both clients agree on colours and cosmetics', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__setLook(0, { hat: 1 });      // host picks colour 0 + a hat
    B.__setLook(3, { glasses3d: 1 }); // joiner picks colour 3 + glasses
    await play(A, B);
    const la = A.__look(), lb = B.__look();
    if(!la || !lb) throw new Error('no duel look on one side');
    if(la.c0 !== lb.c0 || la.c1 !== lb.c1)
      throw new Error('clients disagree on colours: ' + JSON.stringify([la.c0,la.c1]) + ' vs ' + JSON.stringify([lb.c0,lb.c1]));
    if(la.c0 !== 0 || la.c1 !== 3) throw new Error('P0 must be the host colour, P1 the joiner: ' + JSON.stringify(la));
    if(!la.i0.hat || !la.i1.glasses3d) throw new Error('host must render the peer cosmetics: ' + JSON.stringify(la));
    if(!lb.i0.hat || !lb.i1.glasses3d) throw new Error('joiner must render the peer cosmetics: ' + JSON.stringify(lb));
  });

  // Quick match reaches the offer with NO peer profile in hand -- the answer is
  // the only carrier. The invite tests above cannot catch a broken answer path,
  // because there the accept payload supplies the profile first.
  await acheck('duel looks: quick match agrees too (profile arrives via the answer)', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__setLook(1, { hat: 1 });
    B.__setLook(4, { glasses3d: 1 });
    A.__qmOffer(B_ID); await flush();   // match.php made A the offerer: no profile passed
    pump(A, B); await flush();          // A's offer (carries A's profile)
    pump(B, A); await flush();          // B's answer (the ONLY place A learns B's look)
    A.__dcOpen(); B.__dcOpen();
    const la = A.__look(), lb = B.__look();
    if(!la || !lb) throw new Error('no duel look on one side');
    if(la.c0 !== lb.c0 || la.c1 !== lb.c1)
      throw new Error('quick-match clients disagree: ' + JSON.stringify([la.c0,la.c1]) + ' vs ' + JSON.stringify([lb.c0,lb.c1]));
    if(la.c0 !== 1 || la.c1 !== 4) throw new Error('P0 = offerer colour, P1 = the stranger: ' + JSON.stringify(la));
    if(!la.i1.glasses3d) throw new Error('the offerer never received the stranger cosmetics: ' + JSON.stringify(la));
  });

  await acheck('duel looks: identical colour picks are nudged the same way on both', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__setLook(2, {}); B.__setLook(2, {});   // both picked colour 2
    await play(A, B);
    const la = A.__look(), lb = B.__look();
    if(la.c0 === la.c1) throw new Error('identical picks must be nudged apart');
    if(la.c0 !== lb.c0 || la.c1 !== lb.c1)
      throw new Error('the nudge must be identical on both clients: ' + JSON.stringify([la,lb]));
  });

  // HIDE REMOTE COSMETICS is a LOCAL view choice: it strips the peer down to a plain
  // default snake and must leave OUR OWN snake exactly as we picked it. The trap is the
  // same-pick nudge: it moves P1 by slot, and a joiner whose own colour is the default 0
  // meets a peer forced to 0 -- the slot rule then recolours the joiner's own snake.
  await acheck('duel looks: hiding the peer never recolours our own snake', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__setLook(0, { hat: 1 });          // host: the default colour, so the peer collides with it
    B.__setLook(0, { glasses3d: 1 });    // joiner: same pick
    B.__setHide(true);                   // ...and the joiner hides the peer
    await play(A, B);
    const la = A.__look(), lb = B.__look();
    if(!la || !lb) throw new Error('no duel look on one side');
    if(lb.hid !== 0) throw new Error('the joiner must mark P0 as the hidden peer: ' + JSON.stringify(lb));
    if(lb.c1 !== 0) throw new Error('the joiner own snake lost its colour to the nudge: ' + JSON.stringify(lb));
    if(lb.c0 === lb.c1) throw new Error('the two snakes must still be told apart: ' + JSON.stringify(lb));
    if(Object.keys(lb.i0).length) throw new Error('the hidden peer still wears cosmetics: ' + JSON.stringify(lb.i0));
    if(!lb.i1.glasses3d) throw new Error('hiding the peer took our own cosmetics too: ' + JSON.stringify(lb.i1));
    // The other side did not opt in, so it still sees the pair in full and nudges by slot.
    if(la.hid !== -1) throw new Error('the host marked a hidden peer it never asked for: ' + JSON.stringify(la));
    if(la.c0 !== 0 || la.c1 === 0) throw new Error('the host pair is no longer the slot nudge: ' + JSON.stringify(la));
    if(!la.i1.glasses3d) throw new Error('the host lost the peer cosmetics: ' + JSON.stringify(la));
  });

  // The host half of the same setting: there the peer IS P1, so the slot nudge already
  // moves the right snake -- what this pins is that it keeps doing so.
  await acheck('duel looks: a hiding host keeps P0 and blanks P1', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__setLook(0, { hat: 1 }); A.__setHide(true);
    B.__setLook(0, { glasses3d: 1 });
    await play(A, B);
    const la = A.__look();
    if(la.hid !== 1) throw new Error('the host must mark P1 as the hidden peer: ' + JSON.stringify(la));
    if(la.c0 !== 0) throw new Error('the hiding host lost its own colour: ' + JSON.stringify(la));
    if(la.c1 === la.c0) throw new Error('the two snakes must still be told apart: ' + JSON.stringify(la));
    if(!la.i0.hat) throw new Error('the hiding host lost its own cosmetics: ' + JSON.stringify(la.i0));
    if(Object.keys(la.i1).length) throw new Error('the hidden peer still wears cosmetics: ' + JSON.stringify(la.i1));
  });

  // ------------------------------------------------------------ leaving abruptly
  // A reload/close kills every JS timer we own, so the ONLY thing that spares the
  // peer its own timeout (3s in-game, 30s mid-handshake) is a goodbye on the way
  // out -- and it must go by sendBeacon, since fetch() is cancelled on unload.
  await acheck('unload: a running match byes its peer and tears down', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    await connect(A, B);
    A.__dcOpen();
    if(!A.__state().sess || !A.__state().sess.game) throw new Error('no running match to leave');
    A.__unload();
    const bye = A.__beacons.find(b => b.body.type === 'bye' && b.body.to === B_ID);
    if(!bye) throw new Error('no bye beacon: ' + JSON.stringify(A.__beacons));
    if(!/signal\.php$/.test(bye.url)) throw new Error('bye went to the wrong endpoint: ' + bye.url);
    if(A.__state().sess) throw new Error('session survived unload');
  });

  check('unload: an unanswered invite is withdrawn, and the peer is told once', () => {
    const A = mk(A_ID);
    A.__invite(B_ID); A.__out.splice(0);        // invite is out, nobody answered
    if(A.__state().hs.sent !== B_ID) throw new Error('no pending invite to withdraw');
    A.__unload();
    const byes = A.__beacons.filter(b => b.body.to === B_ID && b.body.type === 'bye');
    if(byes.length !== 1) throw new Error('expected exactly one bye, got ' + byes.length);
    if(A.__state().hs.sent) throw new Error('handshake survived unload');
  });

  // Reloading mid-connect: the peer occupies BOTH the forming session and the
  // unanswered-offer slot, and must still hear exactly one goodbye.
  await acheck('unload: mid-connect sends one bye, not one per slot', async () => {
    const A = mk(A_ID), B = mk(B_ID);
    await round(A, B);                          // A offers; B's answer is NOT pumped back
    const st = A.__state();
    if(!st.sess || st.hs.offerTo !== B_ID) throw new Error('expected a forming session AND a live offer: ' + JSON.stringify(st));
    A.__unload();
    const byes = A.__beacons.filter(b => b.body.to === B_ID && b.body.type === 'bye');
    if(byes.length !== 1) throw new Error('expected exactly one bye, got ' + byes.length);
  });

  // An invite sitting unanswered on OUR screen: leaving means unavailable, which is
  // a decline -- the same thing we send when an invite arrives outside a duel menu.
  check('unload: an open incoming invite is declined', () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__invite(B_ID); pump(A, B);
    if(B.__dialog() !== A_ID) throw new Error('no invite dialog to decline');
    B.__unload();
    const d = B.__beacons.find(b => b.body.to === A_ID && b.body.type === 'decline');
    if(!d) throw new Error('no decline beacon: ' + JSON.stringify(B.__beacons));
  });

  check('unload: offline mode says nothing at all', () => {
    const A = mk(A_ID);
    A.__invite(B_ID);
    A.__setOffline(true);
    A.__unload();
    if(A.__beacons.length) throw new Error('offline client phoned home on unload: ' + JSON.stringify(A.__beacons));
  });

  // ------------------------------------------------- the server refusing a signal
  // Every _netSignal result used to be discarded, so a refused invite was
  // indistinguishable from a delivered one: nothing reached the peer, nothing
  // reached the server's mailbox, and the UI showed WAITING until the 30s timeout.
  await acheck('refused invite: the user is told, not left waiting', async () => {
    const A = mk(A_ID);
    A.__setSigFail(500);
    await A.__invite(B_ID);
    if(A.__state().hs.sent) throw new Error('still waiting on an invite the server refused');
    if(!/FAILED|TRY AGAIN/.test(A.__state().msg)) throw new Error('no failure shown, msg was: ' + A.__state().msg);
  });

  // The permanent case: our local "we are friends" cache outlives the server's
  // view (they removed us, or the request never completed). netFriendRequest()
  // no-ops while that flag is set, so the friendship is never repaired and EVERY
  // invite 403s -- silently, forever. A 403 must reset the belief.
  await acheck('403 invite: the stale friendship belief is dropped and re-requested', async () => {
    const A = mk(A_ID);
    A.__frOk(B_ID);                       // we believe we are friends...
    if(!A.__isFrOk(B_ID)) throw new Error('setup failed');
    A.__setSigFail(403);                  // ...the server disagrees
    await A.__invite(B_ID);
    if(A.__isFrOk(B_ID)) throw new Error('a 403 left the stale friendship belief in place: invites stay broken forever');
    if(!/FRIENDS/.test(A.__state().msg)) throw new Error('no friendship message, msg was: ' + A.__state().msg);
  });

  // friend.php answers 429 for the 1h request ban. Read through the status-blind
  // _netPost it was indistinguishable from a blip, so the UI promised a retry that
  // could not succeed for an hour, and kept asking on every invite.
  await acheck('429 friend ban: the user is told, and we stop asking', async () => {
    const A = mk(A_ID);
    A.__useRealFr();
    A.__setSigFail(403);                  // the invite is refused: not friends
    A.__setFrStatus(429);                 // ...and the friend request is banned
    await A.__invite(B_ID);
    if(/RETRY IN A MOMENT/.test(A.__state().msg))
      throw new Error('a banned request still promised an imminent retry: ' + A.__state().msg);
    if(!/TRY LATER/.test(A.__state().msg)) throw new Error('the ban was not surfaced, msg was: ' + A.__state().msg);
    const before = A.__calls.filter(c => c === 'friend:request').length;
    await A.__invite(B_ID);               // a second attempt must not re-ask while banned
    const after = A.__calls.filter(c => c === 'friend:request').length;
    if(after > before) throw new Error('kept asking during the ban: ' + before + ' -> ' + after);
  });

  // The reported symptom: "I send an invite, it does not go out. I wait, send
  // another, it goes out." The invite is friendship-gated, and it was fired in the
  // same breath as the request that establishes the friendship -- so the first one
  // reached the server before the friendship existed and came back 403. By the
  // second attempt the friendship had landed, so that one worked.
  await acheck('invite waits for the friendship instead of racing it', async () => {
    const A = mk(A_ID);
    A.__useRealFr();
    if(A.__isFrOk(B_ID)) throw new Error('setup: must start as not-yet-friends');
    await A.__invite(B_ID);
    if(A.__calls[0] !== 'friend:request') throw new Error('the friendship must be requested first, got: ' + JSON.stringify(A.__calls));
    const inv = A.__out.find(s => s.type === 'invite');
    if(!inv) throw new Error('no invite reached the wire: ' + JSON.stringify(A.__out));
    // The point: the friendship must already be ESTABLISHED at the instant the
    // invite is sent. Racing it means the server sees the invite first -> 403.
    if(!inv.frOk) throw new Error('the invite raced the friendship: it was sent before the request resolved, so the server 403s it');
  });

  // ------------------------------------------------------------- the PTS contract
  // pts is unix MILLISECONDS and the server checks it with a strict integer test.
  // The offset is derived from rtt/2, so it carries a fraction: an un-rounded pts
  // serialises as 1784190294971.8 and is rejected 400 'invalid pts' -- silently
  // killing the signal. Intermittent, because rtt/2 sometimes lands whole.
  await acheck('pts is always a whole number, whatever the offset', async () => {
    const A = mk(A_ID);
    for(const ofs of [1.800048828125, -0.5, 21.8, 1234.4999, -7777.123]){
      A.__setOfs(ofs);
      const body = await A.__realSignalBody(B_ID, 'invite');
      if(body.pts === undefined) throw new Error('no pts stamped at all');
      if(!Number.isInteger(body.pts))
        throw new Error('fractional pts (the server rejects this with 400): ' + JSON.stringify(body.pts) + ' from offset ' + ofs);
      if(JSON.stringify(body).indexOf('.') >= 0)
        throw new Error('a decimal point reached the wire: ' + JSON.stringify(body));
    }
  });

  // ------------------------------------------------------------ lockstep netcode
  // The duel checks below start the two clients on WILDLY different free-running
  // simTick values (one idled in menus for minutes, one just opened the game): a
  // tick stamp is only meaningful relative to each client's own duel start, so every
  // convergence check also proves the stamps are duel-relative -- get that wrong and
  // each input is dropped as out-of-window and the sims diverge.

  // Both sims must reach the SAME state from the same seed + same inputs -- the whole
  // promise of the architecture. A late DIR only takes effect at the peer's next STEP
  // (every 2*gPer = 12 ticks at L1), so if the peer has not stepped since it was authored,
  // the direction is still pending and B applies it LIVE with no rewind -- and the worlds
  // must still be identical. This is the slack the step interval buys us.
  check('a late dir still pending applies live (no rewind) and converges', () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__duelStart(0xBEEF, 'host', 45000);
    B.__duelStart(0xBEEF, 'peer', 3000);
    A.__tick(70); B.__tick(70);        // inside one 64-tick hash block: a straddled boundary forces a rewind by design
    A.__drain(); B.__drain();
    A.__steer({x:0,y:-1});
    const p = A.__drain().filter(x => JSON.parse(x).t === 'in');
    B.__tick(8);                       // AHEAD by fewer than a step period: dir still queued
    p.forEach(x => B.__recv(x));
    if(B.__rbDbg().rb) throw new Error('B rewound for a dir that was still pending (should apply live)');
    A.__tick(50); B.__tick(42);        // both to tick 120
    if(A.__simTick() !== B.__simTick()) throw new Error('drove the two sims to different tick counts: test bug');
    if(A.__hashNow() !== B.__hashNow())
      throw new Error('the two clients diverged: a live-applied dir must match the rollback result');
  });

  // A grace-delayed boost (keyboard/dpad) that lands within its grace window has not
  // engaged on either sim yet, so it applies LIVE (no rewind) -- and both worlds stay
  // identical. This is why boost no longer costs rollbacks.
  check('a boost engages via the arming stage, crosses as a real transition, converges', () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__duelStart(0xBEEF, 'host', 45000);
    B.__duelStart(0xBEEF, 'peer', 3000);
    A.__tick(120); B.__tick(120);      // snakes moving
    A.__drain(); B.__drain();
    A.__steer({x:0,y:-1});
    A.__tick(30);                      // the turn is consumed: the live dir is known
    A.__boost({x:0,y:-1});             // ARMS only (device-local); the stage authors the REAL engage after grace
    A.__tick(30);
    const p = A.__drain().filter(x => JSON.parse(x).t === 'in');
    if(!p.some(x => /"k":"bs"/.test(x))) throw new Error('no engage transition on the wire');
    B.__tick(60);                      // both at 180
    p.forEach(x => B.__recv(x));
    A.__tick(60); B.__tick(60);        // both to 240: late transitions settle in (live or rewound, per accrual)
    if(A.__simTick() !== B.__simTick()) throw new Error('drove the two sims to different tick counts: test bug');
    if(A.__hashNow() !== B.__hashNow())
      throw new Error('the two clients diverged: a boost transition must replay identically');
    // The ANSWERER's own snake is players[1]: its arming slot must be the SIM index
    // (input maps it), or alignment watches the OPPONENT and boost never fires.
    B.__steer({x:0,y:-1});
    B.__tick(30);
    B.__boost({x:0,y:-1});
    B.__tick(30);
    const q = B.__drain().filter(x => JSON.parse(x).t === 'in');
    if(!q.some(x => /"k":"bs"/.test(x))) throw new Error('answerer boost never engaged / crossed the wire');
    A.__tick(60);
    q.forEach(x => A.__recv(x));
    A.__tick(60); B.__tick(60);
    if(A.__simTick() !== B.__simTick()) throw new Error('drove the two sims to different tick counts: test bug');
    if(A.__hashNow() !== B.__hashNow()) throw new Error('the answerer boost diverged the sims');
  });

  // The other half: a dir that arrives AFTER the step it belonged to (the peer already
  // moved with the old direction) can only be honoured by rewinding to its tick. That
  // path must still converge too.
  check('a late dir that missed its step rewinds and converges', () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__duelStart(0xBEEF, 'host', 45000);
    B.__duelStart(0xBEEF, 'peer', 3000);
    A.__tick(120); B.__tick(120);      // well past READY/GO (78t): snakes are MOVING
    A.__drain(); B.__drain();
    A.__steer({x:0,y:-1});
    const p = A.__drain().filter(x => JSON.parse(x).t === 'in');
    B.__tick(30);                      // AHEAD past several steps (every 12t): old dir consumed
    p.forEach(x => B.__recv(x));
    // The rewind is batched: __recv only records the earliest late tick, and B's next netTickPre
    // does the single rollback (so a burst of packets costs one re-sim). It fires on the tick
    // below, not on delivery -- hence the rb assertion after B ticks, not before.
    A.__tick(60); B.__tick(30);        // both to tick 180; B's next netTickPre flushes the rewind
    if(!B.__rbDbg().rb) throw new Error('B did not rewind for an input that missed its step');
    if(A.__simTick() !== B.__simTick()) throw new Error('drove the two sims to different tick counts: test bug');
    if(A.__hashNow() !== B.__hashNow())
      throw new Error('the two clients diverged after a rewind');
  });

  // With ZERO inputs two sims MUST be bit-identical, so a desync there is the detector
  // lying. The snapshot hauls each device's leftovers from its OWN last single-player
  // game (snake, score, heart, _shimmerThreshold from localStorage...) because it
  // mirrors the sim into the worker, and startDuel never resets what the duel never
  // reads. Hashing those compared two players' single-player HISTORY and called the
  // difference a divergence. Fresh test clients cannot see it: this needs a past.
  check('single-player history does not desync a duel', () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__history();            // A has played classic; B is a fresh install
    A.__duelStart(0xBEEF, 'host', 1000);
    B.__duelStart(0xBEEF, 'peer', 7000);
    A.__tick(120); B.__tick(120);
    if(A.__hashNow() !== B.__hashNow())
      throw new Error('two idle clients desync purely because their single-player pasts differ');
  });

  // Our own input is applied LIVE, before netTickPre reaches its tick. The ring entry
  // for that tick must still be the state BEFORE the input, or our snapshot bakes it
  // in while the peer -- applying the same input at the same tick, but after ITS
  // snapshot -- hashes without it. Identical sims, different snapshot boundary: a
  // desync on every steer, once per hash.
  check('a locally-applied input does not move the snapshot boundary', () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__duelStart(0xBEEF, 'host', 1000);
    B.__duelStart(0xBEEF, 'peer', 1000);
    A.__tick(120); B.__tick(120);
    A.__drain(); B.__drain();
    A.__steer({x:0,y:-1});                       // A applies it live and sends it
    A.__drain().filter(p => JSON.parse(p).t === 'in').forEach(p => B.__recv(p));
    A.__tick(40); B.__tick(40);                  // both run the tick that owns it
    if(A.__hashNow() !== B.__hashNow())
      throw new Error('the two sims diverged on a plain steer');
    // The rollback point for that tick must match on both: that is what the hash
    // compares, and what a rewind would restore.
    if(A.__ringHash(121) !== B.__ringHash(121))
      throw new Error('snapshot boundary differs: our ring entry baked in the live input, the peer one did not');
  });

  // ...but a REAL divergence is still caught (the skip list is a scalpel), and the
  // authoritative-state packet REPAIRS it. Each client owns its own snake (its index),
  // so the peer's copy adopts it. Corrupt A's copy of the peer (index 1) snake, let B --
  // its owner -- emit a state packet, and A must re-converge after the settle.
  check('an authoritative-state packet repairs a peer-snake divergence', () => {
    const A = mk(A_ID), B = mk(B_ID);
    A.__duelStart(0xBEEF, 'host', 1000);
    B.__duelStart(0xBEEF, 'peer', 1000);
    A.__tick(120); B.__tick(120);
    A.__drain(); B.__drain();
    if(A.__hashNow() !== B.__hashNow()) throw new Error('setup: identical sims must match');
    A.__desync();                                  // corrupt A's copy of the peer (index 1) snake
    if(A.__hashNow() === B.__hashNow()) throw new Error('setup: the corruption should differ');
    // The st repair channel is mismatch-gated: B only ships state once it can SEE the
    // divergence via A's periodic hash disagreeing with its ring. So A's h packets flow
    // to B; A's own st/rs are discarded, keeping B the clean reference. B's st then
    // reaches A, which adopts B's authoritative snake and rolls forward. Tick finely
    // and deliver promptly, like real 60Hz play.
    let repaired = false;
    for(let i = 0; i < 220 && !repaired; i++){
      B.__tick(1); B.__drain().forEach(p => A.__recv(p));
      A.__tick(1);
      A.__drain().forEach(p => { if(JSON.parse(p).t === 'h') B.__recv(p); });
      if(A.__hashNow() === B.__hashNow()) repaired = true;
    }
    if(!repaired) throw new Error('no re-converge. A.fix=' + A.__rbDbg().fix + ' A.desync=' + A.__rbDbg().desync);
  });

  // A restart that happens WHILE in game (rematch, level) must not ride why:'match': the
  // peer refuses that one when inGame, so only the sender would restart. This tests what
  // _netRequestStart SENDS -- the receiver was never the problem.
  await acheck('an in-game restart ships go why:rematch, never the first-start why:match', async () => {
    const A = mk(A_ID);
    A.__duelStart(0xBEEF, 'host', 1000);
    A.__drain();
    await A.__reqStart('rematch', 1);
    const gos = A.__drain().map(x => JSON.parse(x)).filter(p => p.t === 'go' && !p.a);
    if(gos.some(g => g.why === 'match')) throw new Error('a rematch shipped why:match: the peer ignores it while in game, so only one client restarts');
    if(!gos.some(g => g.why === 'rematch')) throw new Error('a rematch sent no go at all: ' + JSON.stringify(gos));
  });

  await acheck('the FIRST start syncs the clock like any level (host bursts, ships go+bth, begins once)', async () => {
    const A = mk(A_ID);
    A.__duelStart(0xBEEF, 'host', 1000);
    A.__drain();
    await A.__reqStart('first', 0);
    const pkts = A.__drain().map(x => JSON.parse(x));
    const go = pkts.find(p => p.t === 'go' && !p.a);
    if(!go || go.why !== 'match') throw new Error('the first start must ship go why:match (the one kind refused while inGame): ' + JSON.stringify(pkts.map(p => p.t)));
    // The load-bearing assertion: the first start opens the SAME bilateral clock burst every
    // level boundary does, instead of being the one path that shipped on two independent server syncs.
    if(!pkts.some(p => p.t === 'bs')) throw new Error('the first start must open the boundary burst (bs datagrams), same as every level: ' + JSON.stringify(pkts.map(p => p.t)));
    if(!('bth' in go)) throw new Error('the first-start go must carry the burst offset bth (the joiner applies its half): ' + JSON.stringify(go));
    if(A.__ctlBeginsN() !== 1) throw new Error('the host authors its own begin exactly once on the first start: ' + A.__ctlBeginsN());
  });

  await acheck('the FIRST-start joiner defers its begin to the host go (no self-start)', async () => {
    const B = mk(B_ID);
    B.__duelStart(0xBEEF, 'peer', 3000);
    B.__drain();
    await B.__reqStart(undefined, 0);   // the joiner's dc.onopen calls _netRequestStart with NO reason
    // A joiner that self-began off its OWN request would skip the go's bth nudge (the inGame gate
    // swallows it) and only half-apply the burst. It must instead wait for the host's go.
    if(B.__ctlBeginsN() !== 0) throw new Error('the joiner must NOT self-begin on the first start -- it defers to the host go: ' + B.__ctlBeginsN());
    const types = B.__drain().map(x => JSON.parse(x)).filter(p => !p.a).map(p => p.t);
    if(types.includes('go')) throw new Error('the joiner authored a go; only the host authors timeline origins: ' + JSON.stringify(types));
  });

  // Transitions (go) carry no redundancy of their own AND are retried by the sender until
  // echoed (neither transport guarantees delivery), so the receiver MUST act on each epoch
  // exactly once. A second copy re-triggering beginOnlineDuel would reset a level already
  // running -- the very hang/desync the retries are meant to prevent.
  check('a repeated go is deduped by epoch (transition retries are idempotent)', () => {
    const B = mk(B_ID);
    B.__ctlSetup();
    B.__deliverCtl('match', 0);
    if(B.__ctlBeginsN() !== 1) throw new Error('first go did not start: ' + B.__ctlBeginsN());
    B.__deliverCtl('match', 0);                                   // a retry of the SAME epoch
    if(B.__ctlBeginsN() !== 1) throw new Error('a duplicate go restarted the level: ' + B.__ctlBeginsN());
    B.__deliverCtl('rematch', 1);                                 // a genuine next-epoch boundary
    if(B.__ctlBeginsN() !== 2) throw new Error('a new-epoch go did not start: ' + B.__ctlBeginsN());
    B.__deliverCtl('rematch', 1); B.__deliverCtl('rematch', 1);   // and ITS retries
    if(B.__ctlBeginsN() !== 2) throw new Error('a duplicate go restarted a running level: ' + B.__ctlBeginsN());
  });

  // The receiver's half of the delivery contract: every received transition is answered
  // verbatim plus a:1 FROM THE RECEIVE HANDLER -- not from a timer or the render loop, so
  // a backgrounded tab (rAF frozen, dc.onmessage alive) still answers. Duplicates re-echo:
  // dedup applies to the effect, never to the answer, or a lost first echo would strand
  // the sender retrying a boundary the receiver already runs.
  check('a received go is echoed verbatim (a:1); a duplicate re-echoes, its effect stays deduped', () => {
    const B = mk(B_ID);
    B.__ctlSetup();
    B.__drain();
    B.__deliverCtl('match', 0);
    let ech = B.__drain().map(x => JSON.parse(x)).filter(p => p.t === 'go' && p.a === 1);
    if(ech.length !== 1) throw new Error('one go in, one echo out, got ' + ech.length);
    if(ech[0].why !== 'match' || (ech[0].epoch|0) !== 0 || (ech[0].seed>>>0) !== 0xBEEF)
      throw new Error('the echo must carry the original packet back verbatim: ' + JSON.stringify(ech[0]));
    B.__deliverCtl('match', 0);
    ech = B.__drain().map(x => JSON.parse(x)).filter(p => p.t === 'go' && p.a === 1);
    if(ech.length !== 1) throw new Error('a duplicate go must re-echo (a lost first echo strands the sender), got ' + ech.length);
    if(B.__ctlBeginsN() !== 1) throw new Error('the re-echo is answer-only, the effect stays deduped: begins=' + B.__ctlBeginsN());
  });

  // The sender's half: a landed echo stops the retries. A STALE echo -- a different
  // (t, epoch) key, e.g. the previous boundary's answer arriving late -- must NOT clear
  // the pending slot. And a SAME-KEY echo whose content differs means the peer
  // acknowledged a packet we never sent: two different truths for one boundary, killed
  // loudly instead of desyncing silently.
  check('an echo clears the pending go; a stale echo does not; a corrupted one kills', () => {
    const A = mk(A_ID);
    A.__hostAfterStart(1);
    if(A.__txPending() !== 'go') throw new Error('setup: the shipped go must be pending');
    const sp = A.__lastStartPts();
    A.__recv(JSON.stringify({ t:'go', a:1, why:'level', seed:0xBEEF, startPts:sp, epoch:0, lvl:2, bth:0 }));
    if(A.__txPending() !== 'go') throw new Error('a stale-epoch echo must not clear the pending go');
    A.__recv(JSON.stringify({ t:'go', a:1, why:'level', seed:0xBEEF, startPts:sp, epoch:1, lvl:2, bth:0 }));
    if(A.__txPending() !== null) throw new Error('the matching echo must clear the pending go (retries stop)');
    A.__hostAfterStart(2);
    A.__recv(JSON.stringify({ t:'go', a:1, why:'level', seed:0xBEEF, startPts:12345, epoch:2, lvl:2, bth:0 }));
    if(A.__sessAlive()) throw new Error('a same-key echo with different content must end the match loudly');
  });

  // An arriving go answers a pending ask: the go IS the boundary the req asked for, so
  // the req's retries stop without ever seeing their own echo.
  check('an arriving go supersedes the pending req (its retries stop)', () => {
    const B = mk(B_ID);
    B.__ctlSetup();
    B.__shipReq('level', 0);
    if(B.__txPending() !== 'req') throw new Error('setup: the req must be pending');
    B.__deliverCtl('level', 1, 2);
    if(B.__txPending() !== null) throw new Error('the go answers the ask: the pending req must be cleared');
  });

  // The ONE deadline: a go unanswered past RB_PERSIST_KILL_MS means the peer never adopted
  // the timeline we are already playing on -- that IS out of sync, attributed to THIS
  // sender's packet. A pending req never kills: humans may sit on a match-over screen
  // forever, and a dead link is the silence detector's verdict, not this one's.
  check('an unanswered go ends the match at the deadline; an unanswered req never does', () => {
    const A = mk(A_ID);
    A.__hostAfterStart(1);
    A.__txAge(3500);
    A.__txTick();
    if(!A.__sessAlive()) throw new Error('inside the deadline the go just keeps retrying');
    A.__txAge(1000);
    A.__txTick();
    if(A.__sessAlive()) throw new Error('a go unanswered past RB_PERSIST_KILL_MS must end the match');
    const B = mk(B_ID);
    B.__ctlSetup();
    B.__shipReq('again', 3);
    B.__txAge(10000);
    B.__txTick();
    if(!B.__sessAlive()) throw new Error('an unanswered req must never end the match');
    if(B.__txPending() !== 'req') throw new Error('the unanswered req keeps retrying instead');
  });

  // A lost go is not a late boundary, it is a permanent split: the joiner's epoch has
  // exactly ONE writer -- the go handler -- so a go that never lands leaves it behind for
  // good. The repair is the pending-transition slot: the liveness pass re-sends the go
  // ~1/s with the ORIGINAL startPts until it is echoed. A fresh startPts would put the
  // joiner on a second, private timeline -- the retry must re-serve the same boundary,
  // not author a new one.
  check('an unanswered go is re-served with the ORIGINAL startPts, rate-limited', () => {
    const A = mk(A_ID);
    A.__hostAfterStart(1);
    const sp = A.__lastStartPts();
    A.__txResendNow();
    A.__txTick();
    const rs = A.__drain().map(x => JSON.parse(x)).filter(p => p.t === 'go' && !p.a);
    if(rs.length !== 1) throw new Error('one due retry must re-send exactly one go, got ' + rs.length);
    if(rs[0].epoch !== 1) throw new Error('the retry must carry OUR current epoch: ' + JSON.stringify(rs[0]));
    if(rs[0].startPts !== sp) throw new Error('the retry must carry the ORIGINAL startPts -- a fresh one would put the joiner on a second, private timeline');
    A.__txTick();   // immediately again: inside the 1/s window
    if(A.__drain().filter(x => { const p = JSON.parse(x); return p.t === 'go' && !p.a; }).length !== 0)
      throw new Error('the retry ladder is rate-limited, not one per liveness pass');
    // The OK press path folds in too: a req below our line is the same stuck joiner asking
    // again. It is echoed (delivery ack) but opens NO second boundary -- the pending go's
    // retries are already re-serving the one it missed.
    A.__recv(JSON.stringify({ t:'req', why:'level', epoch:0 }));
    const out = A.__drain().map(x => JSON.parse(x));
    if(!out.some(p => p.t === 'req' && p.a === 1)) throw new Error('a behind-line ask must still be echoed (delivery ack)');
    if(out.some(p => p.t === 'go' && !p.a)) throw new Error('a behind-line ask must not open a second boundary -- the pending go already re-serves it');
    if(A.__epoch() !== 1) throw new Error('a behind-line ask must not bump the epoch');
  });

  // The flip side: a boundary IS legitimately one-sided while it is in flight (we bump the
  // epoch, burst, ship, and only then does the joiner adopt it). A behind-epoch tick
  // packet is the pure split DETECTOR; the repair lives in the pending go's retry ladder,
  // which has its own pacing -- a fresh ship must not re-send on the next liveness pass.
  check('a boundary still in flight does not re-send (the retry ladder is not due yet)', () => {
    const A = mk(A_ID);
    A.__hostAfterStart(1);   // shipped just now: the joiner has not had time to adopt it
    for(let i = 0; i < 30; i++) A.__peerPkt('in', 0);
    A.__txTick();
    if(A.__drain().length !== 0) throw new Error('a go still in flight must not be re-sent');
  });

  // A sim frozen >600 ticks (~10s) behind the shared clock can never catch up, and the peer heard
  // nothing from us for far longer than RB_PERSIST_KILL_MS -- it dropped the pairing long ago, so
  // there is nothing left to resume against. End the match; a small, catch-up-able gap must NOT
  // fire (that is the normal ladder's job).
  check('a >600-tick timeline break ends the match; a small gap does not', () => {
    const A = mk(A_ID);
    A.__breakSetup(5000);
    if(A.__tickGap() < 600) throw new Error('setup: expected a >600-tick break, got ' + A.__tickGap());
    if(!A.__breakRecover()) throw new Error('a >600-tick break must end the match');
    if(A.__rcDbg().has) throw new Error('the session must be torn down after a >600-tick break');
    A.__breakSetup(120);
    if(A.__breakRecover()) throw new Error('a small gap (120t) must NOT end the match -- the catch-up ladder handles it');
  });

  console.log(results.join('\n'));
  console.log('\nNET-HANDSHAKE PASSED');
} catch (e) {
  console.log(results.join('\n'));
  console.log('\nNET-HANDSHAKE FAIL: ' + (e && e.stack || e));
  process.exit(1);
}
})();
