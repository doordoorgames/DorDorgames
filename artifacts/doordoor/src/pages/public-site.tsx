import { BuyWords, CreateWords, JoinWords, JOIN_HREF, useCreateHref } from "@/components/words";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowUpRight,
  Check,
  Clock3,
  CreditCard,
  Layers3,
  Sparkles,
  Crown,
  DoorOpen,
  Gamepad2,
  Menu,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { useLiveGames } from "@/hooks/use-live-games";
import { getGameById } from "@/games-config";
import {
  getGetAuthMeQueryKey,
  useGetAuthMe,
  customFetch,
  useGetPaymentOrder,
  useProcessPayment,
} from "@workspace/api-client-react";
import {
  tokenLabel, tokenPricing, HOSTING_PACKAGES,
  HOURS_PER_BLOCK,
  packagePrice,
} from "@/hosting-packages";
import { useSiteLanguage } from "@/components/site-language";
import "./public-site.css";
import "@/night-theme.css";
import "@/indigo.css";
import { IndigoBackdrop } from "@/components/indigo-backdrop";
import { TokenPosters } from "@/components/token-posters";

export function PublicLayout({ children, rooftop = false, restoring = false }: {
  restoring?: boolean;
  children: ReactNode | ((ar: boolean) => ReactNode);
  rooftop?: boolean;
}) {
  const { ar, toggleLanguage } = useSiteLanguage();
  const createHref = useCreateHref();
  const [open, setOpen] = useState(false);
  const account = useGetAuthMe({
    query: {
      queryKey: getGetAuthMeQueryKey(),
      retry: false,
      refetchOnWindowFocus: false,
    },
  });
  useEffect(() => {
    if (!window.location.hash) window.scrollTo(0, 0);
  }, []);
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  return (
    <div className={rooftop ? "dd-public dd-night dd-rooftop" : "dd-public dd-night"} dir={ar ? "rtl" : "ltr"} lang={ar ? "ar" : "en"}>
      <IndigoBackdrop />
      <header className="dd-header dd-container">
        <div
          className={open ? "dd-veil is-open" : "dd-veil"}
          aria-hidden="true"
          onClick={() => setOpen(false)}
        />
        <button
          type="button"
          className="dd-language"
          onClick={toggleLanguage}
          lang={ar ? "en" : "ar"}
          aria-label={ar ? "Switch to English" : "التبديل إلى العربية"}
        >
          {ar ? "EN" : "ع"}
        </button>
        <Link
          href="/"
          className="dd-brand"
          aria-label={t("Dordor Games home", "دور دور الرئيسية")}
        >
          <img src="/images/logo-neon.webp" alt="دور دور" />
        </Link>
        <nav
          id="dd-mobile-nav"
          className={open ? "dd-nav is-open" : "dd-nav"}
          aria-label={t("Main navigation", "القائمة الرئيسية")}
          onClick={() => setOpen(false)}
        >
          <Link href="/account" className="dd-button dd-nav-item">
            <span>
              {account.isLoading || restoring
                ? t("Checking…", "جارٍ التحقق…")
                : account.data
                  ? t("My account", "حسابي")
                  : t("Log in or sign up", "تسجيل الدخول أو إنشاء حساب")}
            </span>
          </Link>
          <Link href={createHref} className="dd-button dd-secondary dd-nav-item">
            <span><CreateWords /></span>
          </Link>
          <Link href={JOIN_HREF} className="dd-button dd-secondary dd-nav-item">
            <span><JoinWords /></span>
          </Link>
          <Link href="/pricing" className="dd-button dd-secondary dd-nav-item">
            <span>{tokenPricing ? <BuyWords /> : t("Hosting packages", "باقات الاستضافة")}</span>
          </Link>
        </nav>
        <button
          className="dd-menu"
          aria-expanded={open}
          aria-controls="dd-mobile-nav"
          aria-label={t("Toggle navigation", "فتح وإغلاق القائمة")}
          onClick={() => setOpen(!open)}
        >
          <Menu />
        </button>
      </header>
      <main>{typeof children === "function" ? children(ar) : children}</main>
    </div>
  );
}

function BlockVisual({
  paid,
  bonus,
  ar,
}: {
  paid: number;
  bonus: number;
  ar: boolean;
}) {
  return (
    <div className="dd-block-visual">
      <div className="dd-block-tokens" aria-hidden="true">
        {Array.from({ length: paid + bonus }, (_, i) => (
          <span key={i} className={i >= paid ? "bonus" : ""}>
            <Layers3 size={16} />
          </span>
        ))}
      </div>
      <span>
        {ar
          ? `${paid} مدفوع${bonus ? ` + ${bonus} مجاني` : ""}`
          : `${paid} paid${bonus ? ` + ${bonus} free` : ""}`}
      </span>
    </div>
  );
}

function Packages({ ar, game, compact = false }: { ar: boolean; game?: string | null; compact?: boolean }) {
  const reduced = useReducedMotion();
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  return (
    <div className="dd-packages">
      {HOSTING_PACKAGES.map((p, index) => (
        <motion.article
          key={p.id}
          className={`dd-package ${p.tier === "game-night" ? "recommended" : ""} ${p.tier === "ultimate" ? "ultimate" : ""}`}
          initial={reduced ? false : { opacity: 0, y: 22 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.15 }}
          transition={{ duration: 0.45, delay: index * 0.08 }}
          whileHover={reduced ? undefined : { y: -6 }}
        >
          <div className="dd-package-top">
            <span className="dd-package-icon">
              {p.tier === "ultimate" ? (
                <Crown />
              ) : p.tier === "game-night" ? (
                <Sparkles />
              ) : (
                <Gamepad2 />
              )}
            </span>
            <span>{tokenPricing ? t("TOKEN PACK","باقة رموز") : ar ? "باقة لعب" : "GAME PASS"}</span>
          </div>
          <div className="dd-package-label">
            {p.tier === "game-night"
              ? t("RECOMMENDED", "موصى به")
              : p.tier === "ultimate"
                ? t("BEST VALUE", "أفضل قيمة")
                : t("START SOMETHING FUN", "ابدأ المرح")}
          </div>
          <h2>{ar ? p.nameAr : p.name}</h2>
          <p className="dd-price" dir="auto">
            {packagePrice(p.price, ar)}
          </p>
          {p.tokens ? <p className="dd-hours">{tokenLabel(p.tokens, ar)}</p> : <>
          <p className="dd-hours">
            {(p.paid + p.bonus) * HOURS_PER_BLOCK}{" "}
            <span>{t("hours of gameplay", "ساعات لعب")}</span>
          </p>
          <BlockVisual paid={p.paid} bonus={p.bonus} ar={ar} />
          {p.bonus > 0 && (
            <strong className="dd-bonus">
              {p.bonus}{" "}
              {t(p.bonus === 1 ? "FREE BLOCK" : "FREE BLOCKS", "بلوك مجاني")}
            </strong>
          )}
          {!compact && <ul>
            <li>
              <Check />
              {t(
                `${p.paid} paid game pass ${p.paid === 1 ? "block" : "blocks"}`,
                `${p.paid} بلوك لعب مدفوع`,
              )}
            </li>
            {p.bonus > 0 && (
              <li>
                <Check />
                {t(
                  `${p.bonus} bonus ${p.bonus === 1 ? "block" : "blocks"} · ${p.paid + p.bonus} total blocks`,
                  `${p.bonus} بلوك مجاني · ${p.paid + p.bonus} بلوك إجمالي`,
                )}
              </li>
            )}
            <li>
              <Check />
              {t(
                "Access to available games while hosting",
                "الوصول للألعاب المتاحة أثناء الاستضافة",
              )}
            </li>
            <li>
              <Check />
              {t("Invite friends for free", "ادعُ أصدقاءك مجاناً")}
            </li>
          </ul>}
          </>}
          {p.provisional && (
            <p className="dd-notice">
              {t(
                "Provisional price. Confirmation required before this offer goes live.",
                "سعر مبدئي. يلزم تأكيده قبل نشر العرض للبيع.",
              )}
            </p>
          )}
          <Link
            className="dd-button"
            href={`/checkout?package=${p.id}${game ? `&game=${encodeURIComponent(game)}` : ""}`}
          >
            {t(
              p.tier === "starter"
                ? "GET STARTED"
                : p.tier === "game-night"
                  ? "GET GAME NIGHT"
                  : "GET ULTIMATE",
              `اختر ${p.nameAr}`,
            )}
            <ArrowUpRight size={18} />
          </Link>
        </motion.article>
      ))}
    </div>
  );
}

function HostingBlocks({ ar }: { ar: boolean }) {
  return (
    <section className="dd-blocks dd-container">
      <div>
        <p className="dd-eyebrow">
          {ar ? "وقتك، لعبتك" : "YOUR TIME. YOUR GAME."}
        </p>
        <h2>{ar ? "ما هو بلوك الاستضافة؟" : "WHAT IS A HOSTING BLOCK?"}</h2>
        <p>
          {ar
            ? "بلوك استضافة واحد يمنحك ساعتين لاستضافة الألعاب على دور دور."
            : "One hosting block gives you two hours of access to host games on Dordor."}
        </p>
        <p>
          {ar
            ? "المضيف فقط يحتاج لشراء وقت الاستضافة. المدعوون ينضمون دون دفع."
            : "Only the host needs to purchase hosting time. Invited participants can join without paying."}
        </p>
      </div>
      <dl>
        {[1, 4, 8].map((n) => (
          <div key={n}>
            <dt>
              {n} {ar ? "بلوك" : n === 1 ? "BLOCK" : "BLOCKS"}
            </dt>
            <dd>
              {n * 2} {ar ? "ساعات" : "HOURS"}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function HowItWorks({ ar }: { ar: boolean }) {
  const reduced = useReducedMotion();
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const steps = [
    {
      icon: Gamepad2,
      title: t("Pick your game", "اختر لعبتك"),
      detail: t(
        "Find your group's next favorite.",
        "اختاروا اللعبة اللي تناسب جمعتكم.",
      ),
    },
    {
      icon: Clock3,
      title: tokenPricing ? t("Buy tokens", "اشترِ رموز") : t("Make time for fun", "خصص وقت للوناسة"),
      detail: tokenPricing ? t("Choose a token pack to play.", "اختر باقة رموز للعب.") : t("Choose your hosting package.", "اختر باقة وقت الاستضافة."),
    },
    {
      icon: DoorOpen,
      title: t("Create your room", "أنشئ غرفتك"),
      detail: t(
        "Create a room to bring everyone in.",
        "أنشئ غرفة تجمع فيها الكل.",
      ),
    },
    {
      icon: Users,
      title: t("Bring your people", "اجمع ربعك"),
      detail: t(
        "Invite your friends. They join free.",
        "ادعُ أصدقاءك. ينضمون مجاناً.",
      ),
    },
    {
      icon: Sparkles,
      title: t("Let the night begin", "خلّ الليلة تبدأ"),
      detail: t(
        "Play together. Make it a memory.",
        "العبوا معاً واصنعوا ذكرى حلوة.",
      ),
    },
  ];
  return (
    <section id="how-it-works" className="dd-how">
      <div className="dd-section dd-container">
        <div className="dd-how-heading">
          <div>
            <p className="dd-eyebrow">
              {t("LESS SETUP. MORE PLAY.", "تجهيز أقل. لعب أكثر.")}
            </p>
            <h2>
              {t("FIVE STEPS. ONE GREAT NIGHT.", "خمس خطوات. وليلة ما تنسى.")}
            </h2>
          </div>
          <span className="dd-how-kicker">
            <Gamepad2 size={18} />
            {t("YOU HOST. EVERYONE PLAYS.", "أنت تستضيف. والكل يلعب.")}
          </span>
        </div>
        <ol>
          {steps.map(({ icon: Icon, title, detail }, i) => (
            <motion.li
              key={title}
              initial={reduced ? false : { opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{ duration: 0.35, delay: i * 0.09 }}
            >
              <div className="dd-step-node">
                <Icon size={24} aria-hidden="true" />
              </div>
              <div className="dd-step-copy">
                <span className="dd-step-number">0{i + 1}</span>
                <h3>{title}</h3>
                <p>{detail}</p>
              </div>
            </motion.li>
          ))}
        </ol>
        <div className="dd-how-footer">
          <p>
            <Users size={20} aria-hidden="true" />
            {t(
              "One admin pays. The whole group plays.",
              "مضيف واحد يدفع. والقروب كله يلعب.",
            )}
          </p>
          <Link className="dd-button" href="/pricing">
            {tokenPricing ? t("Buy tokens", "اشترِ رموز") : t("Find Your Game Pass", "اختر باقة لعبك")}
            <ArrowUpRight size={18} />
          </Link>
        </div>
      </div>
    </section>
  );
}

function Faq({ ar }: { ar: boolean }) {
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const provisional = t(
    "This rule is awaiting business approval and will be confirmed before payments go live.",
    "هذه القاعدة بانتظار اعتماد الإدارة وسيتم تأكيدها قبل تفعيل الدفع.",
  );
  const items = tokenPricing ? [
    [t("What does one token cover?", "ماذا يشمل الرمز الواحد؟"), t("2 rounds of any category in Tfadhloon or Guess Your Word, 2 rounds of Spy, 3 words in Charades, or 3 characters in Guess the Character.", "جولتين من أي فئة في تفضلون أو خمن كلمتك، أو جولتين في الجاسوس، أو 3 كلمات في بدون كلام، أو 3 شخصيات في خمّن الشخصية.")],
    [t("Do guests pay?", "هل يدفع الضيوف؟"), t("No. Guests join for free with a room code.", "لا، ينضم الضيوف مجاناً برمز الغرفة.")],
    [t("When is another token used?", "متى يُستخدم رمز آخر؟"), t("The admin confirms before spending another token.", "يؤكد المضيف قبل استخدام رمز آخر.")],
  ] : [
    [
      t("What is a hosting block?", "ما هو بلوك الاستضافة؟"),
      t(
        "One block gives the host two hours of access to available Dordor games.",
        "البلوك الواحد يمنح المضيف ساعتين للوصول إلى ألعاب دور دور المتاحة.",
      ),
    ],
    [
      t("Do participants need to pay?", "هل يحتاج المشاركون للدفع؟"),
      t(
        "No. Only the host purchases hosting time. Participants join the room for free.",
        "لا. المضيف فقط يشتري وقت الاستضافة، والمشاركون ينضمون إلى الغرفة مجاناً.",
      ),
    ],
    [
      t("Can I play different games?", "هل يمكنني لعب ألعاب مختلفة؟"),
      t(
        "A hosting pass provides access to available games while your hosting session is active.",
        "تمنحك باقة الاستضافة وصولاً إلى الألعاب المتاحة أثناء جلسة الاستضافة النشطة.",
      ),
    ],
    [
      t("When does my hosting time start?", "متى يبدأ وقت الاستضافة؟"),
      provisional,
    ],
    [
      t(
        "Can I use blocks on different days?",
        "هل يمكن استخدام البلوكات في أيام مختلفة؟",
      ),
      provisional,
    ],
    [
      t("What happens when my time expires?", "ماذا يحدث عند انتهاء الوقت؟"),
      provisional,
    ],
    [
      t("Do unused blocks expire?", "هل تنتهي صلاحية البلوكات غير المستخدمة؟"),
      provisional,
    ],
    [
      t("Can I purchase more blocks?", "هل يمكنني شراء بلوكات إضافية؟"),
      t(
        "Yes. You can return to the pricing page to purchase another hosting pass.",
        "نعم. يمكنك العودة إلى صفحة الأسعار لشراء باقة استضافة إضافية.",
      ),
    ],
  ];

  return (
    <section className="dd-section dd-container dd-faq">
      <p className="dd-eyebrow">{t("GOOD TO KNOW", "معلومات مهمة")}</p>
      <h2>{t("FREQUENTLY ASKED QUESTIONS", "الأسئلة الشائعة")}</h2>
      <div className="dd-faq-grid">
        {items.map(([question, answer]) => (
          <details name="dd-faq" key={question}>
            <summary>{question}</summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function PublicHome() {
  const { games } = useLiveGames();
  const ids = ["spy", "tfadhloon", "forehead", "guessthecharacter", "charades"];
  return (
    <PublicLayout rooftop>
      {(ar) => {
        const t = (en: string, arabic: string) => (ar ? arabic : en);
        const arabicNames: Record<string, string> = {
          spy: "الجاسوس",
          tfadhloon: "تفضلون",
          forehead: "خمن كلمتك",
          guessthecharacter: "خمن الشخصية",
          charades: "تمثيل",
        };
        return (
          <>
            <section className="dd-hero">
              <div
                className="dd-hero-scene"
                role="img"
                aria-label={t("Dor Dor logo over an illustrated city at night", "شعار دور دور فوق رسم لمدينة ليلاً")}
              />
              <div className="dd-hero-band">
                <div className="dd-container dd-hero-inner">
                  <div>
                    <h1>
                      {t("Game night", "ليلة الألعاب")}{" "}
                      <span>{t("starts here.", "تبدأ هنا.")}</span>
                    </h1>
                    <p className="dd-hero-description">
                      {t(
                        "Pick a game, create a room, and invite your friends to play for free.",
                        "اختاروا لعبة، أنشئوا غرفة، وخلّوا ربعكم ينضمون مجاناً.",
                      )}
                    </p>
                  </div>
                  <div className="dd-hero-actions">
                    <Link className="dd-button dd-hero-start" href="/play">
                      {t("Get Started", "ابدأ الآن")}
                    </Link>
                    <a className="dd-button dd-hero-browse" href="#games">
                      {t("Explore games", "تصفّح الألعاب")}
                    </a>
                  </div>
                </div>
              </div>
            </section>
            <section id="games" className="dd-section dd-container">
              <div className="dd-catalogue-heading">
                <h2>{t("Explore our games", "اكتشف ألعابنا")}</h2>
                <p>{t("Pick one for your group", "اختاروا اللعبة اللي تناسب جمعتكم")}</p>
              </div>
              <div className="dd-games">
                {ids.map((id) => {
                  const g = games.find((game) => game.id === id);
                  if (!g) return null;
                  return (
                    <article className={id === "spy" ? "dd-game dd-game-feature" : "dd-game"} key={id}>
                      <a
                        href={`/play?game=${g.id}`}
                        aria-label={t(
                          `Play ${g.title}`,
                          `العب ${arabicNames[id]}`,
                        )}
                      >
                        <img
                          src={g.imageUrl}
                          alt=""
                          loading="lazy"
                        />
                        <div className="dd-game-copy">
                          <h3>{ar ? arabicNames[id] : g.title}</h3>
                          <p>{ar ? g.descriptionAr : g.description}</p>
                        </div>
                      </a>
                    </article>
                  );
                })}
              </div>
            </section>
            <HowItWorks ar={ar} />
          </>
        );
      }}
    </PublicLayout>
  );
}

export function Pricing() {
  const game = new URLSearchParams(window.location.search).get("game");
  return (
    <PublicLayout>
      {(ar) => (
        <>
          <section className="dd-section dd-container dd-pricing ib-pricing">
            <h1>
              {tokenPricing ? (ar ? "اشترِ رموز" : "Buy tokens") : ar
                ? "وقت أكثر. ألعاب أكثر. مرح أكثر."
                : "MORE TIME. MORE GAMES. MORE FUN."}
            </h1>
            {tokenPricing ? (
              <TokenPosters ar={ar} game={game} />
            ) : (
            <div className="ib-packs">
              {HOSTING_PACKAGES.map((pack, index) => {
                const count = pack.tokens ? pack.tokens : (pack.paid + pack.bonus) * HOURS_PER_BLOCK;
                const unit = pack.tokens ? (ar ? "رموز" : "tokens") : ar ? "ساعات" : "hours";
                return (
                  <Link
                    key={pack.id}
                    href={`/checkout?package=${pack.id}${game ? `&game=${encodeURIComponent(game)}` : ""}`}
                    className={index === 1 ? "dd-button ib-pack" : "dd-button dd-secondary ib-pack"}
                  >
                    <span className="ib-pack-in">
                      <b className="ib-n">{count}</b>
                      {unit}
                      <em>
                        <i>{pack.price} {ar ? "د.ك" : "KD"}</i>
                      </em>
                    </span>
                  </Link>
                );
              })}
            </div>
            )}
          </section>
          {!tokenPricing && <HostingBlocks ar={ar} />}
          <Faq ar={ar} />
        </>
      )}
    </PublicLayout>
  );
}

export function Purchase() {
  const params = new URLSearchParams(window.location.search);
  const requested = params.get("package");
  const selectedGame = params.get("game");
  const game = selectedGame ? getGameById(selectedGame) : undefined;
  const selected = HOSTING_PACKAGES.find((p) => p.id === requested);
  const account = useGetAuthMe({
    query: {
      queryKey: getGetAuthMeQueryKey(),
      retry: false,
      refetchOnWindowFocus: false,
    },
  });
  const payment = useProcessPayment();
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const returnTo = `${window.location.pathname}${window.location.search}`;

  const beginPayment = () => {
    if (!selected || payment.isPending) return;
    setPaymentError(null);
    payment.mutate(
      { data: { packageId: selected.id } },
      {
        onSuccess: (response) => {
          const { paymentUrl, orderId, returnProof } = response as typeof response & { returnProof?: string };
          try {
            if (returnProof) sessionStorage.setItem("dd-return:" + orderId, returnProof);
          } catch { /* A receipt can still be displayed without tab storage. */ }
          window.location.assign(paymentUrl);
        },
        onError: (error) => {
          setPaymentError(
            error instanceof Error
              ? error.message
              : "Unable to open payment page.",
          );
        },
      },
    );
  };
  return (
    <PublicLayout>
      {(ar) => {
        const t = (en: string, arabic: string) => (ar ? arabic : en);
        return (
          <section className="dd-section dd-container dd-compact-checkout">
            <h1 className="dd-purchase-title">{t("Checkout", "إتمام الشراء")}</h1>
            {!selected ? (
              <div className="dd-empty">
                <p>
                  {t(
                    requested
                      ? "This pack is unavailable. Please choose another pack."
                      : "Choose a pack to see your purchase summary.",
                    requested ? "هذه الباقة غير متاحة. اختر باقة أخرى." : "اختر باقة لعرض ملخص الشراء.",
                  )}
                </p>
                <Link className="dd-button" href="/pricing">
                  {t("View packs", "عرض الباقات")}
                </Link>
              </div>
            ) : (
              <div className="dd-order dd-checkout-summary">
                <div className="dd-pick">
                  <div>
                  <h2>{ar ? selected.nameAr : selected.name}</h2>
                  {selected.tokens ? <p>{tokenLabel(selected.tokens, ar)}</p> : <p>{(selected.paid + selected.bonus) * HOURS_PER_BLOCK} {t("hours of game time", "ساعات لعب")}</p>}
                  <p dir="auto"><strong>{packagePrice(selected.price, ar)}</strong> · {t("One-time payment", "دفعة واحدة")}</p>
                  {game && <p>{ar ? game.titleAr : game.title}</p>}
                  <Link className="dd-text-link" href="/pricing">{t("Change package", "تغيير الباقة")}</Link>
                  </div>
                  {selected.tokens ? (
                    <img
                      className="tp-frame"
                      src={`/images/tokens/${ar ? "ar" : "en"}-${selected.tokens}.webp`}
                      alt=""
                      width={600}
                      height={800}
                    />
                  ) : null}
                </div>
                  {account.data && (
                    <details>
                      <summary>{t("Billing details", "بيانات الفوترة")}</summary>
                      <p>{account.data.fullName}</p>
                      <p dir="auto">{account.data.email}</p>
                      <p dir="auto">{account.data.phone}</p>
                    </details>
                  )}
                  {account.isLoading ? (
                    <button className="dd-button" disabled>
                      {t("Checking account…", "جارٍ التحقق من الحساب...")}
                    </button>
                  ) : account.data ? (
                    <button
                      className="dd-button"
                      onClick={beginPayment}
                      disabled={payment.isPending}
                    >
                      <CreditCard size={18} />
                      {payment.isPending
                        ? t("Opening payment…", "جارٍ فتح الدفع...")
                        : t("Pay securely", "ادفع بأمان")}
                    </button>
                  ) : (
                    <Link
                      className="dd-button"
                      href={`/account?returnTo=${encodeURIComponent(returnTo)}`}
                    >
                      {t("Log in to continue", "سجّل الدخول للمتابعة")}
                    </Link>
                  )}
                  <p className="dd-payment-state" role="status">
                    {paymentError?.replace(/^HTTP \d+\s*:\s*/i, "") ??
                      t(
                        "You will complete payment securely on MyFatoorah.",
                        "ستكمل الدفع بأمان عبر ماي فاتورة.",
                      )}
                  </p>
                  <nav
                    hidden
                    className="dd-policy-links"
                    aria-label={t("Purchase policies", "سياسات الشراء")}
                  >
                    <a href="#terms">{t("Terms", "الشروط")}</a>
                    <a href="#privacy">{t("Privacy", "الخصوصية")}</a>
                    <a href="#refunds">{t("Refunds", "الاسترداد")}</a>
                    <a href="#support">{t("Support", "الدعم")}</a>
                  </nav>
              </div>
            )}
            <section
              hidden
              id="purchase-information"
              className="dd-purchase-information"
            >
              <h2>{t("Purchase information", "معلومات الشراء")}</h2>
              <p>
                {t(
                  "Required before publication: approved merchant details and policies must be supplied.",
                  "مطلوب قبل النشر: توفير بيانات التاجر والسياسات المعتمدة.",
                )}
              </p>
              {[
                ["terms", "Terms and Conditions", "الشروط والأحكام"],
                [
                  "refunds",
                  "Refund and Cancellation Policy",
                  "سياسة الاسترداد والإلغاء",
                ],
                ["privacy", "Privacy Policy", "سياسة الخصوصية"],
                ["support", "Customer Support", "دعم العملاء"],
                [
                  "merchant",
                  "Merchant contact details",
                  "بيانات التواصل مع التاجر",
                ],
              ].map(([id, en, arabic]) => (
                <details name="dd-purchase-policies" id={id} key={id}>
                  <summary>{t(en, arabic)}</summary>
                  <p>
                    {t(
                      "Required before publication. Approved information has not yet been supplied.",
                      "مطلوب قبل النشر. لم يتم توفير المعلومات المعتمدة بعد.",
                    )}
                  </p>
                </details>
              ))}
            </section>
          </section>
        );
      }}
    </PublicLayout>
  );
}

type ReceiptResult = {
  status: "paid" | "failed" | "cancelled" | "pending";
  tokens?: number;
  minutes?: number;
  insufficient?: boolean;
};

export function PaymentResult() {
  const orderId = new URLSearchParams(window.location.search).get("order") ?? "";
  const key = "dd-receipt:" + orderId;
  const [receipt] = useState(() => {
    const incoming = new URLSearchParams(window.location.hash.slice(1)).get("receipt");
    if (incoming) return incoming.startsWith(orderId + ".") ? incoming : null;
    try { return sessionStorage.getItem(key); } catch { return null; }
  });
  useEffect(() => {
    if (window.location.hash.startsWith("#receipt=")) {
      try { if (receipt) sessionStorage.setItem(key, receipt); } catch { /* Memory only */ }
      history.replaceState(history.state, "", location.pathname + location.search);
    }
  }, [receipt, key]);
  const account = useGetAuthMe({
    query: { queryKey: getGetAuthMeQueryKey(), retry: false, refetchOnMount: "always" },
  });
  const [proof] = useState(() => {
    try { return receipt && sessionStorage.getItem("dd-return:" + orderId); }
    catch { return null; }
  });
  const resume = useQuery({
    queryKey: ["checkout-resume", orderId],
    enabled: Boolean(proof && receipt && account.isSuccess && !account.data && !account.isFetching),
    queryFn: async () => {
      await customFetch<void>("/api/checkout/resume", {
        method: "POST", credentials: "include", signal: AbortSignal.timeout(10000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ receipt, proof }),
      });
      await account.refetch();
      return true;
    },
    retry: false, staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  useEffect(() => {
    if (proof && (account.data || resume.isSuccess || resume.isError)) {
      try { sessionStorage.removeItem("dd-return:" + orderId); } catch { /* Storage unavailable */ }
    }
  }, [proof, orderId, account.data, resume.isSuccess, resume.isError]);
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    const timer = window.setTimeout(() => setChecking(false), 60_000);
    return () => window.clearTimeout(timer);
  }, []);
  const result = useQuery({
    queryKey: ["checkout-receipt", orderId],
    enabled: Boolean(receipt && orderId),
    queryFn: ({signal}) => customFetch<ReceiptResult>("/api/checkout/receipt", {
      method: "POST", credentials: "omit", signal,
      headers: {"Content-Type":"application/json"}, body: JSON.stringify({receipt}),
    }),
    retry: false, staleTime: 0, gcTime: 0,
    refetchInterval: query => checking && query.state.data?.status === "pending" ? 3000 : false,
  });
  const order = useGetPaymentOrder(orderId, {
    query: {
      queryKey: ["payment-order", orderId, account.data?.id],
      enabled: Boolean(orderId && account.data && (!receipt || result.isError)),
      staleTime: 0,
      refetchOnWindowFocus: query => query.state.data?.status === "pending" || query.state.status === "error",
      retry: false,
      refetchInterval: query => checking && query.state.data?.status === "pending" ? 3000 : false,
    },
  });
  const restoring = Boolean(proof && !account.data && !account.isError && !resume.isError && !resume.isSuccess);
  const data = result.data ?? order.data;
  const status = data?.status;
  const loading = checking && Boolean(orderId) && !status &&
    (result.isFetching || account.isLoading || order.isFetching);
  const refreshed = useRef(false);
  useEffect(() => {
    if (status === "paid" && account.data && !refreshed.current) {
      refreshed.current = true;
      void account.refetch();
    }
  }, [status, account]);
  return (
    <PublicLayout restoring={restoring}>
      {(ar) => {
        const t = (en: string, arabic: string) => (ar ? arabic : en);
        const title = status === "paid" ? t("Payment successful", "تم الدفع بنجاح")
          : status === "cancelled" ? t("Payment cancelled", "تم إلغاء الدفع")
          : status === "failed" && result.data?.insufficient ? t("Insufficient funds", "الرصيد غير كافٍ")
          : status === "failed" ? t("Payment declined", "تم رفض الدفع")
          : loading ? t("Checking your payment", "جارٍ التحقق من الدفع")
          : status === "pending" ? t("Payment pending", "الدفع قيد الانتظار")
          : t("Payment not confirmed", "لم يتم تأكيد الدفع");
        const message = status === "paid" && data?.tokens
          ? t(`${data.tokens} tokens were added to the account used at checkout.`, `تمت إضافة ${tokenLabel(data.tokens, true)} إلى الحساب المستخدم عند الدفع.`)
          : status === "paid" && data?.minutes
          ? t(`${data.minutes} minutes were added to your account.`, `تمت إضافة ${data.minutes} دقيقة إلى حسابك.`)
          : status === "paid" ? t("Your purchase was credited.", "تمت إضافة مشترياتك إلى حسابك.")
          : status === "cancelled" ? t("Checkout was cancelled. You can try again when ready.", "أُلغيت عملية الدفع. يمكنك المحاولة مرة أخرى عندما تكون مستعداً.")
          : status === "failed" && result.data?.insufficient
          ? t("Your available balance is too low for this purchase. Add funds or use another payment method.", "رصيدك غير كافٍ لإتمام عملية الشراء. أضف رصيدًا أو استخدم وسيلة دفع أخرى.")
          : status === "failed" ? t("The payment was declined. Check your available balance and card details, or use another payment method.", "رُفضت عملية الدفع. تحقق من رصيدك المتاح وبيانات البطاقة أو استخدم وسيلة دفع أخرى.")
          : loading ? t("Please wait. Do not pay again.", "يرجى الانتظار وعدم تكرار الدفع.")
          : status === "pending" ? t("We’re waiting for confirmation. Do not pay again. Check back shortly.", "ننتظر تأكيد الدفع. لا تدفع مرة أخرى. تحقق بعد قليل.")
          : t("We couldn’t verify the result. Check your account before paying again. If you were charged, contact support.", "تعذر التحقق من النتيجة. تحقق من حسابك قبل تكرار الدفع. إذا خُصم المبلغ، تواصل مع الدعم.");
        return (
          <section className="dd-section dd-container dd-payment-result">
            <div className="dd-order" role="status" aria-live="polite" translate="no">
              {status === "paid" ? <ShieldCheck size={38}/> : status === "failed" || status === "cancelled" ? <X size={38}/> : <Clock3 size={38}/>}
              <h1>{title}</h1>
              <p>{message}</p>
              <div className="dd-result-actions">
                {!loading && (!status || status === "pending") && orderId && (
                  <button className="dd-text-link" onClick={() => window.location.reload()}>{t("Check again", "تحقق مرة أخرى")}</button>
                )}
                {restoring ? <p>{t("Restoring your session…", "جارٍ استعادة جلستك…")}</p> : (
                  <Link className="dd-button" href="/account">
                    {account.data ? t("View account", "عرض الحساب") : t("Sign in to view balance", "سجّل الدخول لعرض الرصيد")}
                  </Link>
                )}
                <Link className="dd-text-link" href="/pricing">
                  {tokenPricing ? t("View token packs", "عرض باقات الرموز") : t("View game passes", "عرض باقات اللعب")}
                </Link>
              </div>
            </div>
          </section>
        );
      }}
    </PublicLayout>
  );
}
