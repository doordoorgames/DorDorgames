import { Link } from "wouter";
import "@/night-theme.css";
import "@/indigo.css";
import { IndigoBackdrop } from "@/components/indigo-backdrop";

export default function NotFound() {
  return (
    <div className="nt nt-page min-h-screen w-full flex items-center justify-center px-4">
      <IndigoBackdrop />
      <div className="nt-card w-full max-w-md text-center p-8">
        <Link href="/">
          <img
            className="nt-brand mx-auto mb-4"
            src="/images/logo-neon.webp"
            alt="دور دور"
            width={400}
            height={376}
          />
        </Link>
        <h1 className="nt-title">404</h1>
        <p className="mt-2 text-sm" style={{ color: "rgba(243,236,255,0.72)" }}>
          الصفحة غير موجودة · Page not found
        </p>
        <Link href="/" className="nt-btn mt-6">
          الرئيسية · Back to Home
        </Link>
      </div>
    </div>
  );
}
