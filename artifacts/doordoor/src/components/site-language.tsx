import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

const readArabic = () => (document.cookie.match(/(?:^|;\s*)dordor_lang=(ar|en)(?:;|$)/)?.[1]) !== "en";

const SiteLanguage = createContext({
  ar: true,
  toggleLanguage: () => {},
});

export function SiteLanguageProvider({ children }: { children: ReactNode }) {
  const [ar, setAr] = useState(readArabic);

  useEffect(() => {
    document.documentElement.lang = ar ? "ar" : "en";
  }, [ar]);

  useEffect(() => {
    const sync = () => setAr(readArabic());
    window.addEventListener("pageshow", sync);
    window.addEventListener("focus", sync);
    return () => {
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("focus", sync);
    };
  }, []);

  const toggleLanguage = () => {
    const next = !ar;
    document.cookie = `dordor_lang=${next ? "ar" : "en"}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}${/(^|\.)dordor\.games$/.test(location.hostname) ? "; Domain=dordor.games" : ""}`;
    setAr(next);
  };

  return (
    <SiteLanguage.Provider value={{ ar, toggleLanguage }}>
      {children}
    </SiteLanguage.Provider>
  );
}

export function useSiteLanguage() {
  return useContext(SiteLanguage);
}
