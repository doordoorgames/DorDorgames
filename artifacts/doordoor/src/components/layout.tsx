import { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { BottomNav } from "./bottom-nav";
import "@/night-theme.css";
import "@/indigo.css";
import { IndigoBackdrop } from "@/components/indigo-backdrop";

interface LayoutProps {
  children: ReactNode;
  showHeader?: boolean;
  headerTitle?: string;
  wide?: boolean;
}

export function Layout({ children, showHeader = true, headerTitle, wide = false }: LayoutProps) {
  const [location] = useLocation();
  const isHome = location === "/";

  return (
    <div
      className="nt"
      style={{
        minHeight: "100%",
        height: "100%",
        display: "flex",
        justifyContent: "center",
        width: "100%",
      }}
    >
      <IndigoBackdrop />
      <div
        style={{
          width: "100%",
          maxWidth: wide ? "1040px" : "430px",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          position: "relative",
        }}
      >
        {/* Top header - hidden on home, shown on inner pages */}
        {showHeader && !isHome && (
          <header
            style={{
              position: "sticky",
              top: 0,
              zIndex: 100,
              display: "flex",
              alignItems: "center",
              justifyContent: "flex-end",
              minHeight: "68px",
              padding: "10px 16px",
              background: "rgba(10,6,22,0.92)",
              borderBottom: "1px solid rgba(170,120,255,0.22)",
            }}
          >
            <Link href="/" className="nt-brand-link">
              <img
                className="nt-brand"
                src="/images/logo-neon.webp"
                alt="دور دور"
                width={400}
                height={376}
              />
            </Link>
            {headerTitle && (
              <span
                style={{
                  fontFamily: "var(--game)",
                  fontSize: "15px",
                  color: "rgba(243,236,255,0.7)",
                }}
              >
                {headerTitle}
              </span>
            )}
          </header>
        )}

        {/* Scrollable main area */}
        <main
          style={{
            flex: 1,
            overflowY: wide ? "visible" : "auto",
            overflowX: "hidden",
            paddingBottom: "100px",
            WebkitOverflowScrolling: "touch",
          }}
        >
          {children}
        </main>

        <BottomNav />
      </div>
    </div>
  );
}
