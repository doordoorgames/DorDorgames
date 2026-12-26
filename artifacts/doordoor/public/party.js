/* The Dordor party, shared by every game site.
   www.dordor.games sends a phone to a game with "#party=…". This file remembers who the phone
   belongs to, tells the room when it has reached the game's lobby, draws the friends list,
   and brings everyone back to the same room. Without a party it does nothing. */
(function () {
  "use strict";
  if (window.DordorParty) return;

  var API = "https://dordorgames-production.up.railway.app/api/rooms/";
  var SITE = "https://www.dordor.games";
  var STORE = "dordor_party", GO = "dordor_party_go";
  var ar = function () { return !/(?:^|;\s*)dordor_lang=en(?:;|$)/.test(document.cookie); };
  var say = function (a, e) { return ar() ? a : e; };
  var wait = function (ms) { return new Promise(function (done) { setTimeout(done, ms); }); };

  // ── Who is this phone? ────────────────────────────────────────────────────
  var me = null, entering = false;
  function save() { try { sessionStorage.setItem(STORE, JSON.stringify(me)); } catch (_) {} }
  function forget() { me = null; P.on = false; try { sessionStorage.removeItem(STORE); } catch (_) {} }
  try { me = JSON.parse(sessionStorage.getItem(STORE)); } catch (_) {}
  var ticket = /^#party=([A-Za-z0-9_-]+)$/.exec(location.hash);
  if (ticket) {
    try {
      var bytes = atob(ticket[1].replace(/-/g, "+").replace(/_/g, "/"));
      var data = JSON.parse(decodeURIComponent(escape(bytes)));
      if (/^\d{5}$/.test(data.c) && data.k && data.n) { me = { c: data.c, n: data.n, k: data.k, h: data.h ? 1 : 0, i: data.i, y: data.y ? 1 : 0 }; entering = true; save(); }
    } catch (_) {}
    history.replaceState(null, "", location.pathname + location.search);
  }

  // Asks again if the page changes its mind while leaving.
  var again = 0, onTrip = false;
  function travel(path) {
    location.replace(SITE + path);
    clearInterval(again);
    again = setInterval(function () { location.replace(SITE + path); }, 4000);
  }
  try {
    var trip = JSON.parse(sessionStorage.getItem(GO));
    sessionStorage.removeItem(GO);
    if (trip && !entering && Date.now() - trip[0] < 5000) { onTrip = true; travel(trip[1]); }
  } catch (_) {}

  var css = document.createElement("style");
  css.textContent =
    "html.dp-entering{overflow:hidden}html.dp-entering body{visibility:hidden}" +
    ".dp-wait{visibility:visible;position:fixed;inset:0;z-index:2147483647;display:grid;place-content:center;justify-items:center;gap:22px;" +
    "background:#23247a;color:#fff;font:700 24px/1.5 Lalezar,'Playpen Sans Arabic',Changa,system-ui,sans-serif;text-align:center}" +
    ".dp-wait i{width:74px;height:16px;transform:skewX(-14deg);background:#ff3f8e;animation:dp-slide 1.1s ease-in-out infinite alternate}" +
    "@keyframes dp-slide{from{translate:-34px;background:#ff3f8e}to{translate:34px;background:#ffd83a}}" +
    ".dp-list{list-style:none;margin:0 auto;padding:0;width:100%;display:grid;justify-items:center;gap:8px}" +
    ".dp-p{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:4px 10px;font-size:var(--dp-size,20px);line-height:1.5;min-height:40px}" +
    ".dp-name{display:inline-flex;align-items:center;gap:9px;padding:4px 2px;-webkit-tap-highlight-color:transparent}" +
    ".dp-p.can .dp-name{cursor:pointer}" +
    ".dp-dot{box-sizing:border-box;width:12px!important;height:12px!important;min-width:0!important;min-height:0!important;margin:0!important;padding:0!important;border-radius:50%!important;border:2px solid currentColor;flex:none}" +
    ".dp-state{font-size:.7em}" +
    ".dp-p.here .dp-name,.dp-p.here .dp-name *,.dp-p.here .dp-state{color:var(--dp-on,#45ff8f)!important}.dp-p.here .dp-dot{background:currentColor}" +
    ".dp-p.here .dp-name{animation:dp-breathe 2.2s ease-in-out infinite}" +
    ".dp-p.away{color:var(--dp-off,#fff)}.dp-p.away .dp-name,.dp-p.away .dp-state{opacity:.5}" +
    "@keyframes dp-breathe{0%,100%{opacity:1}50%{opacity:.5}}" +
    ".dp-ask{display:none;align-items:center;gap:8px;color:var(--dp-off,#fff)}.dp-p.asking .dp-ask{display:inline-flex}.dp-p.asking .dp-state{display:none}" +
    ".dp-x{display:inline-grid;place-items:center;width:44px;height:44px;cursor:pointer;color:#ff2d46!important;-webkit-tap-highlight-color:transparent}" +
    ".dp-x svg{width:30px;height:30px;display:block}" +
    "@media(prefers-reduced-motion:reduce){.dp-p.here .dp-name,.dp-wait i{animation:none}}";
  (document.head || document.documentElement).appendChild(css);

  // ── Talking to the room ───────────────────────────────────────────────────
  async function call(what, body) {
    var response = await fetch(API + me.c + "/" + what, {
      method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.assign({ key: me.k }, body)),
      signal: AbortSignal.timeout ? AbortSignal.timeout(9000) : undefined,
    });
    if (!response.ok) throw Object.assign(new Error("PARTY_" + response.status), { status: response.status });
    return response.json();
  }
  async function steady(what, body) {
    for (var i = 0; ; i++) {
      try { return await call(what, body); }
      catch (error) { if (i === 3 || (error.status && error.status < 500)) throw error; await wait(700 * (i + 1)); }
    }
  }
  function go(path) {
    stop(); leaving = true;
    // The game may be changing page at the same moment; the next page then finishes the trip.
    try { sessionStorage.setItem(GO, JSON.stringify([Date.now(), path])); } catch (_) {}
    travel(path);
  }

  // ── Checking in, and following the host ───────────────────────────────────
  var listeners = [], timer = 0, busy = false, leaving = false, inLobby = false, gameCode = "";
  function changed() { draw(); listeners.forEach(function (fn) { fn(P); }); }
  function stop() { clearTimeout(timer); timer = -1; }
  async function beat() {
    if (busy || leaving || timer === -1 || !me) return;
    busy = true; clearTimeout(timer);
    try {
      P.state = await call("party", { name: me.n, here: inLobby && !document.hidden });
      P.lost = false;
      if (!P.host && (!P.state.launch || P.state.launch.gameCode !== gameCode)) return go("/room/" + me.c);
      changed();
    } catch (error) {
      if (error.status === 403 && !P.host) { var room = me.c; forget(); return go("/join/" + room + "?removed=1"); }
      // The room is gone (closed or expired): the game carries on without it.
      if (error.status === 404) { P.lost = true; stop(); changed(); }
    } finally {
      busy = false;
      if (timer !== -1 && !leaving) timer = setTimeout(beat, inLobby ? 2500 : 5000);
    }
  }
  function follow(code, lobby) {
    if (!me) return;
    gameCode = String(code); inLobby = lobby; if (timer === -1) timer = 0;
    me.g = gameCode; save(); beat();
  }
  document.addEventListener("visibilitychange", function () { if (gameCode) beat(); });
  window.addEventListener("pageshow", function (event) { if (event.persisted) clearInterval(again); if (event.persisted && gameCode) { leaving = false; busy = false; timer = 0; beat(); } });

  // ── The friends list ──────────────────────────────────────────────────────
  var box = null, opts = {}, rows = {};
  function tap(el, fn) {
    el.setAttribute("role", "button"); el.tabIndex = 0;
    el.addEventListener("click", fn);
    el.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); } });
  }
  function row(key, person) {
    var li = document.createElement("li"), name = document.createElement("span"), dot = document.createElement("i");
    var text = document.createElement("bdi"), state = document.createElement("span"), ask = document.createElement("span");
    name.className = "dp-name"; dot.className = "dp-dot"; state.className = "dp-state"; ask.className = "dp-ask";
    text.textContent = person.name; name.append(dot, text); li.append(name, state);
    if (P.host && !person.isHost) {
      var words = document.createElement("span"), x = document.createElement("span");
      x.className = "dp-x";
      x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4l16 16M20 4L4 20" stroke="#ff2d46" stroke-width="5" fill="none"/></svg>';
      ask.append(words, x); li.append(ask);
      li.askText = words;
      tap(name, function () {
        var open = li.classList.contains("asking");
        Object.keys(rows).forEach(function (k) { rows[k].classList.remove("asking"); });
        li.classList.toggle("asking", !open);
      });
      tap(x, async function () {
        if (li.kicking) return;
        li.kicking = true; li.style.opacity = ".4";
        try {
          if (opts.kick) await opts.kick(person.name);
          if (P.state && P.state.guests.some(function (g) { return g.name === person.name; })) P.state = await call("kick", { name: person.name });
        } catch (error) { console.error("[party] kick", error); }
        li.kicking = false; li.style.opacity = ""; li.classList.remove("asking");
        changed();
      });
      li.canAsk = true;
    }
    li.stateText = state;
    return li;
  }
  function draw() {
    if (!box || !P.state) return;
    var list = box.querySelector(":scope > .dp-list");
    if (!list) { list = document.createElement("ul"); list.className = "dp-list"; box.replaceChildren(list); rows = {}; }
    var party = P.state.guests, known = [P.state.hostName].concat(party.map(function (g) { return g.name; }));
    var extras = (opts.extras ? opts.extras() : []).filter(function (p) { return known.indexOf(p.name) === -1; });
    var people = [{ name: P.state.hostName, here: P.state.hostHere || P.host, isHost: true }].concat(party, extras);
    var seen = {};
    people.forEach(function (person, i) {
      var key = (person.isHost ? "h:" : "p:") + person.name;
      seen[key] = true;
      var li = rows[key] || (rows[key] = row(key, person));
      if (list.children[i] !== li) list.insertBefore(li, list.children[i] || null);
      li.className = "dp-p " + (person.here ? "here" : "away") + (li.canAsk ? " can" : "") + (li.classList.contains("asking") ? " asking" : "");
      li.stateText.textContent = (person.isHost ? say("المضيف", "admin") + " · " : "") + (person.here ? say("متصل", "online") : say("بالطريق…", "on the way…"));
      if (li.askText) { li.askText.textContent = say("طرد من الغرفة؟", "Kick out?"); li.askText.nextSibling.setAttribute("aria-label", say("طرد ", "Kick ") + person.name); }
    });
    Object.keys(rows).forEach(function (key) { if (!seen[key]) { rows[key].remove(); delete rows[key]; } });
  }

  // ── No start pages ────────────────────────────────────────────────────────
  // Rooms are created and joined on www.dordor.games only. Anyone who lands on a game's own
  // start page without a party is taken there, whatever link or old tab brought them.
  var GAMES = { "tfadhloon.dordor.games": "tfadhloon", "spy.dordor.games": "spy", "guessyourword.dordor.games": "forehead", "guessthecharacter.dordor.games": "guessthecharacter", "charades.dordor.games": "charades" };
  var START = /^\/(?:(?:tfadhloon|spy)-homepage(?:\.html)?|forehead|character|charades|home|mode)?\/?$/;
  function toDordor() {
    var game = GAMES[location.hostname];
    if (P.on || onTrip || !game || !START.test(location.pathname)) return false;
    cover();
    travel(new URLSearchParams(location.search).has("room") ? "/join" : "/play?game=" + game);
    return true;
  }
  /* The game could not open: back to the room, which says why. Never the start page. */
  function failed(error) {
    var path = P.host ? "/host/dashboard?failed=" + ((error && error.status) || 0) : "/room/" + me.c + "?busy=1";
    console.error("[party] could not open the game", error);
    forget(); go(path);
  }

  function cover() {
    document.documentElement.classList.add("dp-entering");
    var show = function () {
      if (!document.documentElement.classList.contains("dp-entering") || document.querySelector(".dp-wait")) return;
      var el = document.createElement("div"); el.className = "dp-wait"; el.dir = ar() ? "rtl" : "ltr";
      el.innerHTML = "<i></i><span></span>"; el.lastChild.textContent = leaving ? say("نرجع لدور دور…", "Back to Dordor.games…") : say("نجهز اللعبة…", "Getting the game ready…");
      document.body.appendChild(el);
    };
    if (document.body) show(); else document.addEventListener("DOMContentLoaded", show);
  }

  var P = window.DordorParty = {
    on: !!me, entering: entering, host: !!(me && me.h), name: me ? me.n : "", code: me ? me.c : "",
    joinUrl: me ? SITE + "/join/" + me.c : "", state: null, lost: false,

    /* Straight from the room to the game's lobby, with no screens in between.
       game: resume(code) create(name) join(code, name) open(code) */
    enter: async function (game) {
      cover();
      try { P.state = await steady("party", { name: me.n, here: false }); }
      catch (error) {
        if (error.status === 403 || error.status === 404) { var room = me.c; forget(); return go(P.host ? "/host/dashboard" : "/join/" + room); }
        return failed(error);
      }
      var launch = P.state.launch, code;
      if (!P.host) {
        if (!launch) return go("/room/" + me.c);
        try { await game.join(launch.gameCode, me.n); }
        catch (error) { console.error("[party] join", error); return go("/room/" + me.c + "?busy=1"); }
        me.g = launch.gameCode; save();
        return game.open(launch.gameCode);
      }
      try {
        code = launch && P.state.gameId === me.i && (await Promise.resolve(game.resume(launch.gameCode)).catch(function () { return false; })) ? launch.gameCode : await game.create(me.n);
        P.state = await steady("launch", { gameCode: String(code), gameId: me.i });
        me.g = String(code); save();
      } catch (error) { return failed(error); }
      game.open(code);
    },
    /* On the game's lobby page: this phone has arrived. The host calls everyone in. */
    lobby: function (code) {
      if (!me) return;
      if (P.host) steady("launch", { gameCode: String(code), gameId: me.i }).catch(function (error) { if (error.status === 404) { P.lost = true; changed(); } });
      follow(code, true);
    },
    /* On any other page of the game: only follow the host. */
    watch: function (code) { follow(code || (me && me.g) || "", false); },
    /* Back to the same room. When the host goes, everyone goes. */
    leave: async function () {
      if (!me || leaving) return;
      stop(); leaving = true; cover();
      var path = P.host ? "/host/dashboard" : "/room/" + me.c;
      if (P.host) await steady("launch", { gameCode: null }).catch(function () {});
      forget(); go(path);
    },
    mount: function (el, options) { box = el; opts = options || {}; draw(); },
    onchange: function (fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (l) { return l !== fn; }); }; },
    toDordor: toDordor,
    /* "Use one token?" was already answered with yes on www.dordor.games. True once. */
    agreed: function () { if (!me || !me.y) return false; me.y = 0; save(); return true; },
    hostName: function () { return P.state ? P.state.hostName : ""; },
    away: function () { return P.lost || !P.state ? [] : P.state.guests.filter(function (g) { return !g.here; }).map(function (g) { return g.name; }); },
    /* Everyone in the room has reached this lobby. */
    ready: function () { return P.lost || (!!P.state && P.away().length === 0); },
    waitingText: function () { return say("ننتظر ", "Waiting for ") + P.away().join(say("، ", ", ")); },
  };
  Object.defineProperty(P, "leaving", { get: function () { return leaving; } });
  if (entering || onTrip) cover(); else toDordor();
  // A page that never got going (removed player, lost game): ask the room where this phone belongs.
  if (P.on && !entering) setTimeout(function () { if (!gameCode && !leaving && me) { if (P.host) follow(me.g || "", false); else follow(me.g || "none", false); } }, 4000);
})();
