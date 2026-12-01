import { Link } from "wouter";
import "@/night-theme.css";

export default function NotFound() {
  return (
    <div className="nt nt-page min-h-screen w-full flex items-center justify-center px-4">
      <div className="nt-card w-full max-w-md text-center p-8">
        <Link href="/">
          <img
            className="nt-brand mx-auto mb-4"
            src="/images/logo.png"
            alt="دور دور"
            width={96}
            height={96}
          />
        </Link>
        <h1 className="nt-title">404</h1>
        <p className="mt-2 text-sm" style={{ color: "rgba(243,236,255,0.72)" }}>
          الصفحة غير موجودة · Page not found
        </p>
      </div>
    </div>
  );
}
