/* Load a host account when available; guests may join without one. */
(function () {
  "use strict";

  const apiOrigin = (window.DORDOR_API_ORIGIN || "https://dordorgames-production.up.railway.app").replace(/\/+$/, "");
  let refreshing;
  let resolving;

  async function request(path, options, refresh = true) {
    const send = () => fetch(apiOrigin + path, {
      credentials: "include",
      ...options,
      headers: { Accept: "application/json", ...options?.headers },
    });
    let response = await send();
    if (response.status === 401 && refresh) {
      refreshing ||= fetch(apiOrigin + "/api/auth/refresh", {
        method: "POST", credentials: "include",
      }).then(async result => { if (result.status === 409) await new Promise(resolve => setTimeout(resolve, 250)); return result.ok || result.status === 409; }).finally(() => { refreshing = undefined; });
      if (await refreshing) response = await send();
    }
    return response;
  }

  function resolveAccount() {
    resolving ||= request("/api/auth/me").then(async response => {
      if ([401, 403].includes(response.status)) return null;
      if (!response.ok) throw new Error("Account verification failed");
      return response.json();
    }).finally(() => { resolving = undefined; });
    return resolving;
  }

  window.SpyAccount = Object.freeze({ resolve: resolveAccount, request });
})();
