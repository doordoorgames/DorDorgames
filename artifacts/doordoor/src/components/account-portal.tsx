import { tokenLabel, tokenPricing } from "@/hosting-packages";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { TurnstileWidget, type TurnstileWidgetHandle } from "./turnstile-widget";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import {
  getGetAuthMeQueryKey,
  useAuthLogin,
  customFetch,
  useAuthLogout,
  useAuthLogoutAll,
  useChangeAuthPassword,
  useGetAuthMe,
  useUpdateAuthProfile,
} from "@workspace/api-client-react";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { PublicLayout } from "@/pages/public-site";
import { useSiteLanguage } from "./site-language";
import { useToast } from "@/hooks/use-toast";

type Role = "host" | "participant";
type Mode = "login" | "signup";

const phoneCountries = [
  // Gulf countries first, followed by the wider Middle East.
  ["KW", "965"], ["SA", "966"], ["AE", "971"], ["BH", "973"], ["QA", "974"], ["OM", "968"],
  ["EG", "20"], ["IR", "98"], ["IQ", "964"], ["IL", "972"], ["JO", "962"], ["LB", "961"],
  ["PS", "970"], ["SY", "963"], ["TR", "90"], ["YE", "967"],
  ["MA", "212"], ["TN", "216"],
  // Common Asian calling codes.
  ["PK", "92"], ["IN", "91"], ["BD", "880"], ["LK", "94"], ["NP", "977"], ["PH", "63"],
] as const;

type SignupField = "fullName" | "email" | "phone" | "password";

function signupPhone(input: string, dialCode: string): string {
  const digits = input.trim().replace(/[٠-٩۰-۹]/g, (digit) =>
    String(digit.charCodeAt(0) % 16),
  ).replace(/[\s().-]/g, "");
  if (digits.startsWith("+")) return digits;
  if (digits.startsWith("00")) return "+" + digits.slice(2);
  if (!dialCode || !/^\d+$/.test(digits)) return "";
  const local = dialCode === "965" || dialCode === "1" ? digits : digits.replace(/^0/, "");
  return "+" + dialCode + local;
}

const inputClass = "dd-field";

function errorMessage(error: any, fallback: string) {
  return error?.data?.details?.[0] || error?.data?.error || error?.message || fallback;
}

function formatEndTime(value: string | null | undefined): string | null {
  if (!value) return null;
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

function requestedReturnTo(): string | null {
  const value = new URLSearchParams(window.location.search).get("returnTo");
  if (!value) return null;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const url = new URL(value);
    const trustedHost = url.hostname === "dordor.games" || url.hostname.endsWith(".dordor.games");
    return url.protocol === "https:" && trustedHost ? url.href : null;
  } catch {
    return null;
  }
}

export function AccountPortal({ redirectHostToDashboard = false }: { redirectHostToDashboard?: boolean }) {
  const { ar } = useSiteLanguage();
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { toast: showToast } = useToast();
  const toast: typeof showToast = (options) => showToast({
    ...options,
    className: "dd-site-toast",
    dir: ar ? "rtl" : "ltr",
    lang: ar ? "ar" : "en",
  });
  const role: Role = "host";
  const [mode, setMode] = useState<Mode>("login");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [country, setCountry] = useState("KW");
  const [signupErrors, setSignupErrors] = useState<Partial<Record<SignupField, string>>>({});
  const dialCode = phoneCountries.find(([code]) => code === country)?.[1] ?? "";
  const countryNames = new Intl.DisplayNames([ar ? "ar" : "en"], { type: "region" });

  function clearSignupError(field: SignupField) {
    setSignupErrors(errors => ({ ...errors, [field]: undefined }));
  }

  function signupFieldError(field: SignupField) {
    return signupErrors[field] && (
      <p id={`signup-${field}-error`} role="alert" className="mt-1 text-sm text-destructive">
        {signupErrors[field]}
      </p>
    );
  }
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");

  const me = useGetAuthMe({
    query: {
      queryKey: getGetAuthMeQueryKey(),
      retry: false,
      refetchOnWindowFocus: false,
    },
  });
  const login = useAuthLogin();
  const updateProfile = useUpdateAuthProfile();
  const changePassword = useChangeAuthPassword();
  const logout = useAuthLogout();
  const logoutAll = useAuthLogoutAll();
  const returnTo = requestedReturnTo();

  const continueAfterAuth = (accountRole: Role) => {
    const destination = returnTo ?? (accountRole === "host" ? "/host/dashboard" : "/account");
    if (/^https:\/\//.test(destination)) window.location.replace(destination);
    else setLocation(destination);
  };

  useEffect(() => {
    if (me.data) setProfileName(me.data.fullName);
    if (me.data && returnTo) {
      continueAfterAuth(me.data.role);
    } else if (redirectHostToDashboard && me.data?.role === "host") {
      setLocation("/host/dashboard");
    }
  }, [me.data, redirectHostToDashboard, returnTo, setLocation]);

  const refreshProfile = async () => {
    await queryClient.invalidateQueries({ queryKey: getGetAuthMeQueryKey() });
  };

  const submitLogin = (event: React.FormEvent) => {
    event.preventDefault();
    login.mutate(
      { data: { role, identifier, password } },
      {
        onSuccess: async ({ account }) => {
          await refreshProfile();
          toast({ title: t("WELCOME BACK", "أهلاً بعودتك"), description: account.fullName });
          continueAfterAuth(account.role);
        },
        onError: (error) => toast({ title: t("LOGIN FAILED", "تعذّر تسجيل الدخول"), description: errorMessage(error, t("Invalid credentials", "بيانات تسجيل الدخول غير صحيحة")), variant: "destructive" }),
      },
    );
  };


  type SignupResult = { account: NonNullable<typeof me.data> } | { challenge: string; resendAfter: number };
  const [challenge, setChallenge] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [otpError, setOtpError] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now);
  const resendSeconds = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const turnstile = useRef<TurnstileWidgetHandle>(null);
  const [turnstileToken, setTurnstileToken] = useState("");

  useEffect(() => {
    if (!challenge) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [challenge]);

  function signupRequest<T>(path: string, body: object) {
    return customFetch<T>("/api/auth/signup" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  function setChallengeDeadline(seconds: number) {
    setNow(Date.now());
    setResendAt(Date.now() + seconds * 1000);
  }

  async function finishSignup(account: NonNullable<typeof me.data>) {
    setPassword("");
    setChallenge("");
    await refreshProfile();
    const endTime = formatEndTime(account.activeSessionEndsAt);
    toast({
      title: t("ACCOUNT READY", "حسابك جاهز"),
      description: tokenPricing ? t("Use tokens to host a game. Friends join for free.", "استخدم الرموز لاستضافة لعبة. ينضم أصدقاؤك مجانًا.") : t(
        `Your free 30-minute session is active${endTime ? ` until ${endTime}` : ""}.`,
        `جلستك المجانية لمدة 30 دقيقة نشطة${endTime ? ` حتى ${endTime}` : ""}.`,
      ),
    });
    continueAfterAuth(account.role);
  }

  async function submitSignup(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const normalizedPhone = signupPhone(phone, dialCode);
    const messages: Record<SignupField, string> = {
      fullName: t("Enter your full name (2–80 characters).", "أدخل اسمك الكامل (من حرفين إلى ٨٠ حرفاً)."),
      email: t("Enter a valid email address.", "أدخل بريداً إلكترونياً صالحاً."),
      phone: t("Enter a valid phone number for the selected country, or use a full international number starting with +.", "أدخل رقم هاتف صالحاً للبلد المحدد، أو أدخل الرقم الدولي الكامل بدءاً بعلامة +."),
      password: t("Enter a password with 3–72 characters.", "أدخل كلمة مرور من ٣ إلى ٧٢ حرفاً."),
    };
    const errors: Partial<Record<SignupField, string>> = {};
    if (fullName.trim().length < 2 || fullName.trim().length > 80) errors.fullName = messages.fullName;
    if (email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = messages.email;
    if (!/^\+[1-9]\d{7,14}$/.test(normalizedPhone) ||
        (normalizedPhone.startsWith("+965") && !/^\+965\d{8}$/.test(normalizedPhone))) errors.phone = messages.phone;
    if (password.length < 3 || password.length > 72) errors.password = messages.password;
    setSignupErrors(errors);
    if (Object.keys(errors).length) return;
    if (!turnstileToken) {
      toast({ title: t("Security check required", "التحقق الأمني مطلوب"), description: t("Complete the security check, then try again.", "أكمل التحقق الأمني ثم حاول مجدداً."), variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      const result = await signupRequest<SignupResult>("", { role, fullName, email, phone: normalizedPhone, password, turnstileToken, language: ar ? "ar" : "en" });
      if ("account" in result) { await finishSignup(result.account); return; }
      setPassword("");
      setOtpError("");
      setCode("");
      setChallengeDeadline(result.resendAfter);
      setChallenge(result.challenge);
    } catch (error) {
      const { status, data } = (error ?? {}) as { status?: number; data?: { code?: string; fields?: string[] } };
      const serverErrors: Partial<Record<SignupField, string>> = {};
      if (status === 400 && Array.isArray(data?.fields)) {
        for (const field of ["fullName", "email", "phone", "password"] as const) {
          if (data.fields.includes(field)) serverErrors[field] = messages[field];
        }
      }
      if (status === 409 && data?.code === "PHONE_ALREADY_REGISTERED") {
        serverErrors.phone = t("This phone number is already registered. Sign in or use a different number.", "رقم الهاتف هذا مسجّل بالفعل. سجّل الدخول أو استخدم رقماً آخر.");
      }
      if (Object.keys(serverErrors).length) {
        setSignupErrors(serverErrors);
        return;
      }
      const description = data?.code === "SIGNUP_SECURITY_CHECK_FAILED" || data?.fields?.includes("turnstileToken")
        ? t("The security check failed or expired. Please complete it again.", "فشل التحقق الأمني أو انتهت صلاحيته. يرجى إكماله مرة أخرى.")
        : status === 429 ? t("Too many signup attempts. Please wait and try again.", "محاولات تسجيل كثيرة. انتظر ثم حاول مجدداً.")
        : status === 409 ? t("An account with these details already exists. Sign in or use different details.", "يوجد حساب بهذه البيانات بالفعل. سجّل الدخول أو استخدم بيانات أخرى.")
        : data?.code === "SIGNUP_EMAIL_UNAVAILABLE" ? t("We couldn’t send your verification email right now. Try again later.", "لم نتمكن من إرسال رسالة التحقق الآن. حاول لاحقاً.")
        : t("Signup is temporarily unavailable. Please try again.", "التسجيل غير متاح مؤقتاً. يرجى المحاولة مجدداً.");
      toast({ title: t("SIGNUP FAILED", "تعذّر إنشاء الحساب"), description, variant: "destructive" });
    } finally {
      setTurnstileToken("");
      turnstile.current?.reset();
      setBusy(false);
    }
  }

  async function submitOtp(event: React.FormEvent) {
    event.preventDefault();
    if (busy || code.length !== 6) return;
    setBusy(true);
    setOtpError("");
    try {
      const result = await signupRequest<{ account: NonNullable<typeof me.data> }>("/verify-otp", { challenge, code });
      await finishSignup(result.account);
    } catch (error) {
      const status = (error as { status?: number })?.status;
      setOtpError(status === 409 ? t("This email or phone number is already registered. Sign in or start signup with different details.", "هذا البريد الإلكتروني أو رقم الهاتف مسجّل بالفعل. سجّل الدخول أو ابدأ التسجيل ببيانات أخرى.")
        : status === 429 ? t("Too many attempts. Please wait and try again.", "محاولات كثيرة. يرجى الانتظار والمحاولة مجدداً.")
        : status === 503 ? t("Verification is temporarily unavailable.", "التحقق غير متاح مؤقتاً.")
        : t("The code could not be verified. Check it or start signup again.", "تعذّر التحقق من الرمز. تأكّد منه أو ابدأ التسجيل من جديد."));
    } finally { setBusy(false); }
  }

  async function resendOtp() {
    if (busy || resendSeconds) return;
    setBusy(true);
    setOtpError("");
    try {
      const result = await signupRequest<{ resendAfter: number }>("/resend-otp", { challenge });
      setCode("");
      setChallengeDeadline(result.resendAfter);
    } catch (error) {
      if (error instanceof Error && "status" in error && error.status === 429) {
        const retryAfter = "headers" in error && error.headers instanceof Headers
          ? Number(error.headers.get("Retry-After"))
          : 0;
        setChallengeDeadline(Number.isSafeInteger(retryAfter) && retryAfter > 0 ? retryAfter : 60);
        setOtpError(t("Please wait before requesting another code.", "يرجى الانتظار قبل طلب رمز آخر."));
        return;
      }
      setOtpError(t("A new code could not be sent. Wait and retry or start signup again.", "تعذّر إرسال رمز جديد. انتظر وحاول مجدداً أو ابدأ التسجيل من جديد."));
    } finally { setBusy(false); }
  }

  async function changeEmail() {
    setBusy(true);
    try {
      await signupRequest<void>("/cancel-otp", { challenge });
      setChallenge("");
      setCode("");
      setOtpError("");
    } catch {
      setOtpError(t("Could not cancel verification. Please try again.", "تعذّر إلغاء التحقق. يرجى المحاولة مجدداً."));
    } finally { setBusy(false); }
  }

  const performLogout = (all = false) => {
    const mutation = all ? logoutAll : logout;
    mutation.mutate(undefined, {
      onSuccess: async () => {
        queryClient.clear();
        setMode("login");
        setLocation("/");
      },
    });
  };

  if (me.isLoading) {
    return <PublicLayout><div className="min-h-[65vh] grid place-items-center px-4 text-center text-primary animate-pulse">{t("RESTORING SESSION...", "جارٍ استعادة الجلسة…")}</div></PublicLayout>;
  }

  if (me.data) {
    const account = me.data;
    return (
      <PublicLayout>
        <div className="min-h-[calc(100dvh-150px)] flex items-center justify-center px-4 py-6 sm:px-6 sm:py-10 lg:px-8">
          <motion.section initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-3xl dd-panel p-5 sm:p-8 lg:p-10">
            <div className="flex flex-col items-start justify-between gap-4 mb-7 sm:flex-row sm:mb-8">
              <div>
                <p className="text-xs tracking-[0.28em] text-primary">{t("DORDOR ID", "معرّف دور دور")}</p>
                <h1 className="text-3xl font-black text-foreground mt-2">{account.fullName}</h1>
                <p className="break-all text-muted-foreground text-sm mt-1"><bdi>{account.email}</bdi></p>
              </div>
              <span className="px-3 py-1 rounded-full border border-border text-primary text-xs font-bold uppercase">{account.role === "host" ? t("Host", "مضيف") : t("Player", "لاعب")}</span>
            </div>

            <div className="grid gap-3 text-sm mb-6 sm:grid-cols-2">
              <div className="rounded-xl border border-border bg-muted p-4"><span className="text-muted-foreground">{t("Phone", "الهاتف")}</span><p className="text-foreground mt-1"><bdi>{account.phone}</bdi></p></div>
              {tokenPricing && account.role === "host" && account.tokenBalance != null && !account.permanentTestAccess && <div className="rounded-xl border border-border bg-muted p-4"><span className="text-muted-foreground">{t("Token balance", "رصيد الرموز")}</span><p className="text-primary text-xl font-black mt-1">{tokenLabel(account.tokenBalance, ar)}</p></div>}
              {account.role === "host" && (!tokenPricing || account.permanentTestAccess || (account.remainingMinutes ?? 0) > 0 || (account.activeSessionEndsAt && new Date(account.activeSessionEndsAt).getTime() > Date.now())) && <div className="rounded-xl border border-border bg-muted p-4"><span className="text-muted-foreground">{t("Hosting access", "صلاحية الاستضافة")}</span><p className="text-primary text-xl font-black mt-1">{account.permanentTestAccess === true ? t("Unlimited test access", "وصول تجريبي غير محدود") : account.activeSessionEndsAt && new Date(account.activeSessionEndsAt).getTime() > Date.now() ? t(`Session ends at ${formatEndTime(account.activeSessionEndsAt)}`, `تنتهي الجلسة عند ${formatEndTime(account.activeSessionEndsAt)}`) : t(`${account.remainingMinutes} purchased minutes available`, `الدقائق المشتراة المتاحة: ${account.remainingMinutes}`)}</p></div>}
            </div>

            <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
              {account.role === "host" && <button onClick={() => setLocation("/host/dashboard")} className="dd-button">{t("HOST DASHBOARD", "لوحة تحكم المضيف")}</button>}
              <button onClick={() => setEditingProfile((value) => !value)} className="dd-button dd-secondary">{t("EDIT PROFILE", "تعديل الملف الشخصي")}</button>
              <button onClick={() => setChangingPassword((value) => !value)} className="dd-button dd-secondary">{t("CHANGE PASSWORD", "تغيير كلمة المرور")}</button>
              <button onClick={() => performLogout(false)} className="dd-button dd-secondary dd-danger">{t("LOG OUT", "تسجيل الخروج")}</button>
            </div>

            <AnimatePresence>
              {editingProfile && <motion.form initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="mt-5 pt-5 border-t border-border space-y-3" onSubmit={(event) => {
                event.preventDefault();
                updateProfile.mutate({ data: { fullName: profileName } }, { onSuccess: async () => { await refreshProfile(); setEditingProfile(false); toast({ title: t("PROFILE UPDATED", "تم تحديث الملف الشخصي") }); }, onError: (error) => toast({ title: t("UPDATE FAILED", "تعذّر التحديث"), description: errorMessage(error, t("Try again", "حاول مجدداً")), variant: "destructive" }) });
              }}>
                <input className={inputClass} aria-label={t("Full name", "الاسم الكامل")} value={profileName} onChange={(event) => setProfileName(event.target.value)} autoComplete="name" />
                <button className="w-full dd-button" disabled={updateProfile.isPending || profileName.trim().length < 2}>{t("SAVE NAME", "حفظ الاسم")}</button>
              </motion.form>}

              {changingPassword && <motion.form initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="mt-5 pt-5 border-t border-border space-y-3" onSubmit={(event) => {
                event.preventDefault();
                changePassword.mutate({ data: { currentPassword, newPassword } }, { onSuccess: () => { setChangingPassword(false); setCurrentPassword(""); setNewPassword(""); toast({ title: t("PASSWORD CHANGED", "تم تغيير كلمة المرور"), description: t("Other devices were logged out.", "تم تسجيل الخروج من الأجهزة الأخرى.") }); }, onError: (error) => toast({ title: t("PASSWORD NOT CHANGED", "تعذّر تغيير كلمة المرور"), description: errorMessage(error, t("Check your current password", "تحقّق من كلمة المرور الحالية")), variant: "destructive" }) });
              }}>
                <input type="password" className={inputClass} aria-label={t("Current password", "كلمة المرور الحالية")} placeholder={t("Current password", "كلمة المرور الحالية")} value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" />
                <input type="password" className={inputClass} aria-label={t("New password (3+ characters)", "كلمة المرور الجديدة (٣ أحرف على الأقل)")} placeholder={t("New password (3+ characters)", "كلمة المرور الجديدة (٣ أحرف على الأقل)")} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" minLength={3} />
                <button className="w-full dd-button" disabled={changePassword.isPending}>{t("UPDATE PASSWORD", "تحديث كلمة المرور")}</button>
              </motion.form>}
            </AnimatePresence>

            <button onClick={() => performLogout(true)} className="w-full mt-7 text-xs text-muted-foreground hover:text-destructive">{t("Log out all devices", "تسجيل الخروج من جميع الأجهزة")}</button>
          </motion.section>
        </div>
      </PublicLayout>
    );
  }

  return (
    <PublicLayout>
      <div className="min-h-[calc(100dvh-150px)] flex items-center justify-center px-4 py-6 sm:px-6 sm:py-10">
        <motion.section initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} translate="no" className="notranslate w-full max-w-lg dd-panel p-5 sm:p-8">
          <div className="text-center mb-7">
            <p className="text-xs tracking-[0.3em] text-primary">{t("ONE ACCOUNT · EVERY GAME", "حساب واحد لكل الألعاب")}</p>
            <h1 className="text-3xl font-black text-foreground mt-3">{mode === "login" ? t("Welcome back", "أهلاً بعودتك") : t("Create your Dordor ID", "أنشئ معرّف دور دور")}</h1>
            <p className="text-muted-foreground text-sm mt-2">{t("Host games with tokens. Your friends join for free with a room code.", "استضف الألعاب باستخدام الرموز. يمكن لأصدقائك الانضمام مجاناً برمز الغرفة.")}</p>
          </div>

          <div className="grid grid-cols-2 border-b border-border mb-6">
            {(["login", "signup"] as Mode[]).map((value) => <button key={value} type="button" disabled={busy} onClick={() => { setMode(value); setShowPassword(false); setTurnstileToken(""); }} className={`py-3 text-sm font-bold uppercase border-b-2 transition ${mode === value ? "border-primary text-primary" : "border-transparent text-muted-foreground"}`}>{value === "login" ? t("Log in", "تسجيل الدخول") : t("Sign up", "إنشاء حساب")}</button>)}
          </div>

          {mode === "login" ? (
            <form onSubmit={submitLogin} className="space-y-3">
              <input className={inputClass} aria-label={t("Username, email or phone", "اسم المستخدم أو البريد الإلكتروني أو الهاتف")} placeholder={t("Username, email or phone", "اسم المستخدم أو البريد الإلكتروني أو الهاتف")} value={identifier} onChange={(event) => setIdentifier(event.target.value)} autoComplete="username" />
              <div className="relative">
                <input type={showPassword ? "text" : "password"} className={inputClass} style={{ paddingInlineEnd: "3rem" }} aria-label={t("Password", "كلمة المرور")} placeholder={t("Password", "كلمة المرور")} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
                <button
                  type="button"
                  className="absolute inset-y-0 end-0 flex w-11 items-center justify-center text-muted-foreground hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  aria-label={showPassword ? t("Hide password", "إخفاء كلمة المرور") : t("Show password", "إظهار كلمة المرور")}
                  onClick={() => setShowPassword((visible) => !visible)}
                >
                  {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </button>
              </div>
              <button className="w-full dd-button" disabled={login.isPending || !identifier || !password}>{login.isPending ? t("SIGNING IN...", "جارٍ تسجيل الدخول…") : t("Sign in", "تسجيل الدخول")}</button>
            </form>

          ) : challenge ? (
            <form onSubmit={submitOtp} className="space-y-3" dir={ar ? "rtl" : "ltr"}>
              <h2 className="text-lg font-bold">{t("Verify your email", "تحقّق من بريدك الإلكتروني")}</h2>
              <p className="text-sm text-muted-foreground">{t("Enter the six-digit code sent to", "أدخل الرمز المكوّن من ستة أرقام المُرسل إلى")} <bdi className="break-all">{email.trim()}</bdi>.</p>
              <div dir="ltr">
                <InputOTP
                  autoFocus
                  aria-label={t("Verification code", "رمز التحقق")}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  disabled={busy}
                  onChange={(value) => setCode(value.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, digit => String(digit.charCodeAt(0) & 15)).replace(/[^0-9]/g, ""))}
                  pasteTransformer={(value) => value.replace(/\s|-/g, "")}
                  containerClassName="justify-center"
                >
                  <InputOTPGroup aria-hidden="true" className="grid w-full max-w-sm grid-cols-6 gap-1.5 sm:gap-2">
                    {Array.from({ length: 6 }, (_, index) => (
                      <InputOTPSlot
                        key={index}
                        index={index}
                        className="h-12 w-full rounded-none border border-border bg-background text-xl font-bold text-foreground first:rounded-none last:rounded-none"
                      />
                    ))}
                  </InputOTPGroup>
                </InputOTP>
              </div>
              <p role="alert" hidden={!otpError} className="text-sm text-destructive"><span>{otpError}</span></p>
              <button className="w-full dd-button" disabled={busy || code.length !== 6}>{busy ? t("Please wait.", "يرجى الانتظار.") : t("Verify email", "تحقّق من البريد الإلكتروني")}</button>
              <div className="flex flex-wrap justify-between gap-3 text-sm">
                <button type="button" disabled={busy || resendSeconds > 0} onClick={resendOtp}><span>{resendSeconds ? t(`Resend in ${resendSeconds}s`, `إعادة الإرسال بعد ${resendSeconds} ث`) : t("Resend code", "إعادة إرسال الرمز")}</span></button>
                <button type="button" disabled={busy} onClick={changeEmail}>{t("Change email", "تغيير البريد الإلكتروني")}</button>
              </div>
            </form>
          ) : (
            <form noValidate onSubmit={submitSignup} className="space-y-3">
              <input className={inputClass} aria-label={t("Full name", "الاسم الكامل")} placeholder={t("Full name", "الاسم الكامل")} value={fullName} aria-invalid={Boolean(signupErrors.fullName)} aria-describedby={signupErrors.fullName ? "signup-fullName-error" : undefined} onChange={(event) => { setFullName(event.target.value); clearSignupError("fullName"); }} autoComplete="name" />
              {signupFieldError("fullName")}
              <input type="email" className={inputClass} aria-label={t("Email", "البريد الإلكتروني")} placeholder={t("Email", "البريد الإلكتروني")} value={email} aria-invalid={Boolean(signupErrors.email)} aria-describedby={signupErrors.email ? "signup-email-error" : undefined} onChange={(event) => { setEmail(event.target.value); clearSignupError("email"); }} autoComplete="email" />
              {signupFieldError("email")}
              <div className="flex gap-2" dir="ltr">
                <Select value={country || "other"} onValueChange={(value) => { setCountry(value === "other" ? "" : value); clearSignupError("phone"); }}>
                  <SelectTrigger className={`${inputClass} !w-28 shrink-0`} aria-label={country
                    ? t("Country calling code", "رمز الاتصال الدولي") + `: ${countryNames.of(country)} +${dialCode}`
                    : t("Other country calling code", "رمز اتصال دولي آخر")}>
                    <SelectValue>
                      {country ? (
                        <span className="!flex items-center gap-1.5">
                          <img src={`https://flagcdn.com/w40/${country.toLowerCase()}.png`} width={20} height={15} className="shrink-0 object-contain" alt="" />
                          +{dialCode}
                        </span>
                      ) : t("Other", "أخرى")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent align="start" className="max-w-[calc(100vw-2rem)]">
                    {phoneCountries.map(([code, prefix]) => (
                      <SelectItem key={code} value={code} textValue={countryNames.of(code) ?? code}>
                        <span className="flex items-center gap-2">
                          <img src={`https://flagcdn.com/w40/${code.toLowerCase()}.png`} width={20} height={15} className="shrink-0 object-contain" alt="" />
                          <bdi>+{prefix}</bdi> {countryNames.of(code)}
                        </span>
                      </SelectItem>
                    ))}
                    <SelectItem value="other">{t("Other (+…)", "أخرى (+…)")}</SelectItem>
                  </SelectContent>
                </Select>
                <input type="tel" dir="ltr" className={`${inputClass} min-w-0`} aria-label={t("Phone number", "رقم الهاتف")} placeholder={t("Phone number", "رقم الهاتف")} value={phone} aria-invalid={Boolean(signupErrors.phone)} aria-describedby={signupErrors.phone ? "signup-phone-error" : undefined} onChange={(event) => { setPhone(event.target.value); clearSignupError("phone"); }} autoComplete="tel-national" />
              </div>
              {signupFieldError("phone")}
              <div className="relative">
                <input type={showPassword ? "text" : "password"} className={inputClass} style={{ paddingInlineEnd: "3rem" }} aria-label={t("Password (3+ characters)", "كلمة المرور (٣ أحرف على الأقل)")} placeholder={t("Password (3+ characters)", "كلمة المرور (٣ أحرف على الأقل)")} value={password} aria-invalid={Boolean(signupErrors.password)} aria-describedby={signupErrors.password ? "signup-password-error" : undefined} onChange={(event) => { setPassword(event.target.value); clearSignupError("password"); }} autoComplete="new-password" minLength={3} />
                <button
                  type="button"
                  className="absolute inset-y-0 end-0 flex w-11 items-center justify-center text-muted-foreground hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  aria-label={showPassword ? t("Hide password", "إخفاء كلمة المرور") : t("Show password", "إظهار كلمة المرور")}
                  onClick={() => setShowPassword((visible) => !visible)}
                >
                  {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </button>
              </div>
              {signupFieldError("password")}
              <TurnstileWidget ref={turnstile} onToken={setTurnstileToken} />
              <button className="w-full dd-button" disabled={busy}>{busy ? t("CREATING ACCOUNT...", "جارٍ إنشاء الحساب…") : t("CREATE ACCOUNT", "إنشاء الحساب")}</button>
            </form>
          )}

        </motion.section>
      </div>
    </PublicLayout>
  );
}
