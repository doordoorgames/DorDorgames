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
    let response = await request("/api/auth/me?optional=1");
    if (response.status === 401) {
      const refreshed = await request("/api/auth/refresh", { method: "POST" });
      if (refreshed.ok) return refreshed.json();
      if (refreshed.status !== 401 && refreshed.status !== 403) throw new Error("Account refresh returned " + refreshed.status);
    }
    if ([204, 401, 403].includes(response.status)) {
      return null;
    }
    if (!response.ok)
      throw new Error("Account verification returned " + response.status);
    return response.json();
  }

  window.SpyAccount = { request };
  let pendingAccount;
  window.DordorResolveAccount = function () {
    if (!pendingAccount) {
      pendingAccount = loadAccount().then(account => {
        window.DordorAccount = account;
        if (account) window.dispatchEvent(new CustomEvent("dordor-account-ready", { detail: account }));
        return account;
      }).finally(() => { pendingAccount = undefined; });
    }
    return pendingAccount;
  };
  window.DordorAccountReady = window.DordorResolveAccount().catch(() => null);

  window.DordorActivateHostSession = async function () {
    const response = await request("/api/auth/host-session/activate", { method: "POST" });
    if (response.status === 401) throw new Error("HOST_ACCOUNT_REQUIRED");
    if (response.status === 403) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.error === "Host account required" ? "HOST_ACCOUNT_REQUIRED" : "HOSTING_TIME_REQUIRED");
    }
    if (!response.ok) throw new Error("ACCOUNT_CHECK_FAILED");
    const result = await response.json();
    const account = { ...window.DordorAccount, activeSessionEndsAt: result.sessionEndsAt };
    window.DordorAccount = account;
    return result;
  };

  window.DordorRequireActiveHostSession = async function () {
    const response = await request("/api/auth/host-session");
    const result = response.ok ? await response.json() : null;
    if (!result?.active) throw new Error("HOSTING_TIME_REQUIRED");
    return result;
  };
})();
