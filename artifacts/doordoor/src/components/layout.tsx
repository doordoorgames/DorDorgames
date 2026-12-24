import { ReactNode } from "react";
import { PublicLayout } from "@/pages/public-site";
import "@/night-theme.css";
import "@/indigo.css";

interface LayoutProps {
  children: ReactNode;
  showHeader?: boolean;
  headerTitle?: string;
  wide?: boolean;
}

/*
  Join, room, admin and game pages share the site header (menu, logo, language),
  the indigo background and the menu layer. No bottom bar.
*/
export function Layout({ children, wide = false }: LayoutProps) {
  return (
    <PublicLayout>
      <div className="nt nt-inner" style={{ maxWidth: wide ? "1040px" : "430px" }}>
        {children}
      </div>
    </PublicLayout>
  );
}
