import { useEffect } from "react";
import { useLocation } from "wouter";

const KEY = "dordor_previous";
// Pages that only pass people through: going "back" to them would bounce forward again.
const PASSING = /^\/(host|login|room|checkout|purchase|payment-result)(\/|$)/;

/** Remembers the last page a person actually looked at, also across a trip to a game. */
export function useRememberPage() {
  const [location] = useLocation();
  useEffect(() => {
    if (PASSING.test(location) || new URLSearchParams(window.location.search).has("returnTo")) return;
    try { sessionStorage.setItem(KEY, location); } catch { /* back goes home */ }
  }, [location]);
}

export function previousPage() {
  try { return sessionStorage.getItem(KEY) ?? "/"; } catch { return "/"; }
}
