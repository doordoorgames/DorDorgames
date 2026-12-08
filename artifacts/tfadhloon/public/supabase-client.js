// Room state and voice discovery go through the Dordor API.
(function () {
  "use strict";

  const API_BASE = (function () {
    const backendOrigin = window.DORDOR_API_ORIGIN || "https://dordorgames-production.up.railway.app";
    return backendOrigin.replace(/\/+$/, "") + "/tfadhloon/api";
  })();

  let _refreshPromise = null;
  const sessionKey = (code, bot = false) => "tfadhloon:player:" + code + (bot ? ":bot" : "");

  async function apiFetch(path, options = {}, roomSession) {
    const headers = { "Content-Type": "application/json" };
    if (roomSession) headers["X-Tfadhloon-Player"] = roomSession;
    const request = () => fetch(API_BASE + path, {
      headers,
      credentials: "include",
      signal: AbortSignal.timeout(10000),
      ...options,
    });
    let res = await request();
    if (res.status === 401 && !roomSession) {
      const authBase = API_BASE.replace(/\/tfadhloon\/api$/, "");
      _refreshPromise ||= fetch(authBase + "/api/auth/refresh", {
        method: "POST",
        credentials: "include",
      }).then(async response => { if (response.status === 409) await new Promise(resolve => setTimeout(resolve, 250)); return response.ok || response.status === 409; }).catch(() => false).finally(() => { _refreshPromise = null; });
      if (await _refreshPromise) {
        res = await request();
      }
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw Object.assign(new Error(body.error || "API error " + res.status), { status: res.status });
    }
    return res.json();
  }

  // ─── Public API ──────────────────────────────────────────────────────────

  function memberFetch(code, suffix = "", options = {}, bot = false) {
    return apiFetch("/games/" + code + suffix, options, sessionStorage.getItem(sessionKey(code, bot)));
  }

  window.tfadhloonApi = {

    // ── Game lifecycle ──────────────────────────────────────────────────────

    createGame: async (hostName, language, code) => {
      const game = await apiFetch("/games", { method: "POST", body: JSON.stringify({ hostName, language, code }) });
      sessionStorage.removeItem(sessionKey(code));
      return game;
    },

    getGame: (code) => memberFetch(code),

    previewGame: (code) => apiFetch("/games/" + code + "/preview"),

    patchGame: (code, updates) =>
      apiFetch("/games/" + code, { method: "PATCH", body: JSON.stringify(updates) }),

    joinGame: async (code, playerName, bot = false) => {
      const joined = await apiFetch("/games/" + code + "/join", { method: "POST", body: JSON.stringify({ playerName }) });
      sessionStorage.setItem(sessionKey(code, bot), joined.playerSession);
      return joined;
    },

    updateGame: (code, updates) =>
      apiFetch("/games/" + code, { method: "PATCH", body: JSON.stringify(updates) }),

    startGame: (code) =>
      apiFetch("/games/" + code + "/start", { method: "POST" }),

    getCurrentRound: (code) =>
      memberFetch(code, "/round"),

    nextAction: (code) =>
      apiFetch("/games/" + code + "/next", { method: "POST" }),

    endGame: (code) =>
      apiFetch("/games/" + code + "/end", { method: "POST" }),

    // ── Gameplay ────────────────────────────────────────────────────────────

    submitAnswer: (code, answer, turn, bot = false) =>
      memberFetch(code, "/submit", {
        method: "POST",
        body: JSON.stringify({
          answer,
          roundNumber: turn.roundNumber,
          actionNumber: turn.actionNumber,
          questionId: turn.questionId,
        }),
      }, bot),

    awardPoints: (code) =>
      apiFetch("/games/" + code + "/award-points", { method: "POST" }),

    // ── Players ─────────────────────────────────────────────────────────────

    removePlayer: (code, playerName) =>
      apiFetch("/games/" + code + "/players/" + encodeURIComponent(playerName), {
        method: "DELETE",
      }),

    leaveGame: async (code) => {
      await memberFetch(code, "/membership", { method: "DELETE" });
      sessionStorage.removeItem(sessionKey(code));
    },

    // ── Questions (admin) ───────────────────────────────────────────────────

    getQuestions: (filters = {}) => {
      const qs = new URLSearchParams(filters).toString();
      return apiFetch("/admin/questions" + (qs ? "?" + qs : ""));
    },

    getPlayableQuestions: async (language, category) => {
      const questionLanguage =
        language === "en" || language === "english" ? "english" : "arabic";
      const filters = { language: questionLanguage };
      if (category) filters.category = category;

      const questions = await apiFetch(
        "/admin/questions?" + new URLSearchParams(filters).toString(),
      );

      return questions.filter(
        (question) =>
          question &&
          question.language === questionLanguage &&
          question.category &&
          Array.isArray(question.options) &&
          question.options.length > 0,
      );
    },

    getPlayableCategories: async (language) => {
      const questions = await window.tfadhloonApi.getPlayableQuestions(language);
      return [...new Set(questions.map((question) => question.category))];
    },

    createQuestion: (data) =>
      apiFetch("/admin/questions", { method: "POST", body: JSON.stringify(data) }),

    updateQuestion: (id, data) =>
      apiFetch("/admin/questions/" + id, { method: "PUT", body: JSON.stringify(data) }),

    deleteQuestion: (id) =>
      apiFetch("/admin/questions/" + id, { method: "DELETE" }),

    // ── Categories (admin) ──────────────────────────────────────────────────

    getCategories: (language) =>
      apiFetch("/admin/categories" + (language ? "?language=" + language : "")),

    createCategory: (name, language) =>
      apiFetch("/admin/categories", { method: "POST", body: JSON.stringify({ name, language }) }),

    deleteCategory: (id) =>
      apiFetch("/admin/categories/" + id, { method: "DELETE" }),

    // ── Ads (admin) ─────────────────────────────────────────────────────────

    getAds: (type) =>
      apiFetch("/admin/ads" + (type ? "?type=" + type : "")),

    createAd: (data) =>
      apiFetch("/admin/ads", { method: "POST", body: JSON.stringify(data) }),

    updateAd: (id, data) =>
      apiFetch("/admin/ads/" + id, { method: "PUT", body: JSON.stringify(data) }),

    deleteAd: (id) =>
      apiFetch("/admin/ads/" + id, { method: "DELETE" }),

    // ── Settings (admin) ────────────────────────────────────────────────────

    getSettings: () => apiFetch("/admin/settings"),

    updateSetting: (key, value) =>
      apiFetch("/admin/settings/" + key, { method: "PUT", body: JSON.stringify({ value }) }),

    // ── Suggestions ─────────────────────────────────────────────────────────

    suggestQuestions: (code, data) =>
      memberFetch(code, "/suggest", { method: "POST", body: JSON.stringify(data) }),

    getSuggestions: (status) =>
      apiFetch("/admin/suggestions" + (status ? "?status=" + status : "")),

    reviewSuggestion: (id, status) =>
      apiFetch("/admin/suggestions/" + id, { method: "PATCH", body: JSON.stringify({ status }) }),

    // ── Stats (admin) ───────────────────────────────────────────────────────

    getStats: () => apiFetch("/admin/stats"),

    // Pull updates through the same membership check on every request.
    subscribeGame: async (code, callback, onError) => {
      let previous = JSON.stringify(await memberFetch(code));
      callback();
      return pollRoom(async () => {
        const current = JSON.stringify(await memberFetch(code));
        if (current !== previous) {
          previous = current;
          callback();
        }
      }, onError, 1500);
    },

    createPresenceChannel: async (code, peerId, onPeers, onError) => {
      const heartbeat = async () => {
        const { peers } = await memberFetch(code, "/presence", {
          method: "POST", body: JSON.stringify({ peerId }),
        });
        onPeers(peers);
      };
      await heartbeat();
      return pollRoom(heartbeat, onError, 5000);
    },
  };

  function pollRoom(refresh, onError, interval) {
    let stopped = false;
    let timer;
    async function tick() {
      if (stopped) return;
      try {
        await refresh();
      } catch (error) {
        if (error.status === 401 || error.status === 403 || error.status === 404) stopped = true;
        onError?.(error);
      } finally {
        if (!stopped) timer = setTimeout(tick, interval);
      }
    }
    timer = setTimeout(tick, interval);
    return () => { stopped = true; clearTimeout(timer); };
  }
})();
