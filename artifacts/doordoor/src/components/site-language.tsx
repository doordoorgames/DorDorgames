import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

const SiteLanguage = createContext({
  ar: true,
  toggleLanguage: () => {},
});

export function SiteLanguageProvider({ children }: { children: ReactNode }) {
  const [ar, setAr] = useState(true);

  useEffect(() => {
    document.documentElement.lang = ar ? "ar" : "en";
  }, [ar]);

  return (
    <SiteLanguage.Provider value={{ ar, toggleLanguage: () => setAr((previous) => !previous) }}>
      {children}
    </SiteLanguage.Provider>
  );
}

export function useSiteLanguage() {
  return useContext(SiteLanguage);
}
