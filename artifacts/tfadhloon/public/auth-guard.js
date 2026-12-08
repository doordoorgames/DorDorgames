/* Load a host account when available; guests may join without one. */
(function () {
  "use strict";

  const apiOrigin =
    window.DORDOR_API_ORIGIN || "https://dordorgames-production.up.railway.app";
  async function request(path, options) {
    return fetch(apiOrigin + path, {
      credentials: "include",
      headers: { Accept: "application/json" },
      ...options,
    });
  }

  async function loadAccount() {
    let response = await request("/api/auth/me");
    if (response.status === 401) {
      const refreshed = await request("/api/auth/refresh", { method: "POST" });
      if (refreshed.status === 409) await new Promise(resolve => setTimeout(resolve, 250));
      if (refreshed.ok || refreshed.status === 409) response = await request("/api/auth/me");
    }
    if (response.status === 401 || response.status === 403) {
      return null;
    }
    if (!response.ok)
      throw new Error("Account verification returned " + response.status);
    return response.json();
  }

  window.DordorAccountReady = loadAccount()
    .then(function (account) {
      window.DordorAccount = account;
      if (!account) return null;
      window.dispatchEvent(
        new CustomEvent("dordor-account-ready", { detail: account }),
      );
      return account;
    })
    .catch(function (error) {
      console.error("[Account] Verification failed.", error);
      return null;
    });
})();
