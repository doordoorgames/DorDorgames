import { Link } from "wouter";
import { Layout } from "@/components/layout";
import { useSiteLanguage } from "@/components/site-language";

export default function NotFound() {
  const { ar } = useSiteLanguage();
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  return (
    <Layout>
      <div className="nt-join">
        <h1 className="nt-heading">404</h1>
        <p className="nt-note nt-center">{t("This page doesn't exist.", "هذه الصفحة غير موجودة.")}</p>
        <Link href="/" className="nt-btn">
          {t("Back to home", "العودة للرئيسية")}
        </Link>
      </div>
    </Layout>
  );
}
