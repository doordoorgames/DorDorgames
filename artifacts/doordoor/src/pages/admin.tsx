import { useState } from "react";
import { useLocation } from "wouter";
import { Layout } from "@/components/layout";
import { useSiteLanguage } from "@/components/site-language";
import { useAdminLogin } from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { motion } from "framer-motion";

export default function AdminLogin() {
  const [, setLocation] = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const { ar } = useSiteLanguage();
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  
  const adminLogin = useAdminLogin();
  const { toast } = useToast();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!username || !password) return;
    
    adminLogin.mutate({ data: { username, password } }, {
      onSuccess: (res) => {
        if (res.token) {
          localStorage.setItem("admin_token", res.token);
          setLocation("/admin/dashboard");
        }
      },
      onError: (err: any) => {
        toast({ title: t("Could not sign in", "تعذّر الدخول"), description: err?.message, variant: "destructive" });
      }
    });
  };

  return (
    <Layout>
      <motion.div 
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="nt-join"
      >
        <div className="w-full">
          <h1 className="nt-heading">{t("Admin", "الإدارة")}</h1>

          <form onSubmit={handleSubmit} className="nt-form">
            <div className="nt-form">
              <div>
                <input
                  type="text"
                  aria-label={t("Username", "اسم المستخدم")}
                  placeholder={t("Username", "اسم المستخدم")}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="nt-field"
                />
              </div>
              
              <div>
                <input
                  type="password"
                  aria-label={t("Password", "كلمة المرور")}
                  placeholder={t("Password", "كلمة المرور")}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="nt-field"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={adminLogin.isPending}
              className="nt-btn w-full"
            >
              {adminLogin.isPending ? t("Signing in…", "جارٍ الدخول…") : t("Sign in", "دخول")}
            </button>
          </form>
        </div>
      </motion.div>
    </Layout>
  );
}
