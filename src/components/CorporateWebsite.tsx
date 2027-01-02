import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  CheckCircle2,
  ChevronDown,
  Code2,
  Coins,
  CreditCard,
  FileText,
  Gamepad2,
  HandHeart,
  Headphones,
  Lock,
  MessageCircle,
  QrCode,
  Receipt,
  Repeat,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Store,
  Wallet,
  Wifi,
} from 'lucide-react';
import {
  NABD_MOBILE_MOCKUP_URL,
  NABD_OFFICIAL_LOGO_URL,
  NABD_VIRTUAL_CARD_ART_URL,
  NabdLogo,
} from './nabd/NabdLogo';
import { PWAInstallButton } from './PWAControls';
import { PremiumModal } from './ui/RuknDesignSystem';

interface CorporateWebsiteProps {
  onLaunchCitizen: () => void;
  onLaunchAdmin: () => void;
  onOpenDeveloperPortal?: () => void;
  isAuthenticated: boolean;
  isAdmin: boolean;
  lang: 'ar' | 'en';
}

export const CorporateWebsite: React.FC<CorporateWebsiteProps> = ({
  onLaunchCitizen,
  onLaunchAdmin,
  onOpenDeveloperPortal,
  isAuthenticated,
  isAdmin,
  lang,
}) => {
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | null>(null);
  const isAr = lang === 'ar';

  const cardFeatures = [
    'بطاقات افتراضية متعددة العملات (ILS · USD · JOD · EGP) برقم خاص لكل عملة.',
    'إمكانية طلب واستخراج البطاقة مباشرة من شركة نبض كاش واعتمادها رقمياً.',
    'شحن البطاقة فوراً من رصيد المحفظة والشراء بها إلكترونياً بأمان.',
    'إيقاف (تجميد) البطاقة أو إعادة تفعيلها بلمسة واحدة من داخل التطبيق.',
    'كشف تفصيلي فوري لجميع حركات البطاقة وإشعارات لحظية عند كل عملية.',
  ];

  const appFeatures = [
    'تحويلات مالية داخلية فورية بين محافظ نبض كاش برسوم 0.00 دائماً.',
    'شحن المحفظة ودفع الفواتير والإنترنت والاتصالات والألعاب والخدمات الرقمية.',
    'كشف حساب رسمي PDF يحمل شعار نبض كاش والختم الرسمي ورمز QR للتحقق.',
    'تنبيهات وإشعارات لحظية فورية عند نجاح أو فشل الحوالات والعمليات.',
    'إدارة المساعدات المالية والأسر المستفيدة ومراقبة الرصيد بكل شفافية.',
    'حماية متقدمة برمز PIN والتحقق الثنائي وإمكانية إيقاف العمليات لحمايتك.',
  ];

  const servicesShowcase = [
    { icon: Repeat, label: 'تحويلات مجانية 0.00' },
    { icon: CreditCard, label: 'بطاقاتي الافتراضية' },
    { icon: Wallet, label: 'شحن المحفظة' },
    { icon: Receipt, label: 'دفع الفواتير' },
    { icon: Gamepad2, label: 'شحن الألعاب' },
    { icon: Wifi, label: 'إنترنت واتصالات' },
    { icon: Sparkles, label: 'الذكاء الاصطناعي' },
    { icon: Coins, label: 'خدمات USDT' },
    { icon: FileText, label: 'كشف حساب PDF' },
    { icon: HandHeart, label: 'المساعدات المالية' },
    { icon: Bell, label: 'إشعارات فورية' },
    { icon: Headphones, label: 'دعم فني مباشر' },
  ];

  const currencies = [
    { code: 'ILS', name: isAr ? 'الشيكل الجديد' : 'Israeli Shekel', symbol: '₪', tone: 'from-[#6D28D9] to-[#9333EA]' },
    { code: 'USD', name: isAr ? 'الدولار الأمريكي' : 'US Dollar', symbol: '$', tone: 'from-[#0284C7] to-[#0EA5E9]' },
    { code: 'JOD', name: isAr ? 'الدينار الأردني' : 'Jordanian Dinar', symbol: 'د.أ', tone: 'from-[#4C1D95] to-[#06B6D4]' },
    { code: 'EGP', name: isAr ? 'الجنيه المصري' : 'Egyptian Pound', symbol: 'ج.م', tone: 'from-[#0F766E] to-[#14B8A6]' },
  ];

  const faqs = [
    {
      q: 'ما هي محفظة وبطاقات نبض كاش NABD CASH؟',
      a: 'منظومة مالية رقمية مستقلة تجمع المحفظة متعددة العملات، بطاقات افتراضية لكل عملة قابلة للشحن والتجميد الفوري، تحويلات داخلية مجانية 0.00، كشوف حساب رسمية PDF مختومة مع QR للتحقق، و14 خدمة رقمية يومية.',
    },
    {
      q: 'هل التحويل الداخلي بين مستخدمي نبض كاش مجاني؟',
      a: 'نعم، كافة التحويلات الداخلية بين محافظ نبض كاش رسومها 0.00 دائماً وبشكل إلزامي في النظام المحاسبي مع إشعار فوري للمرسل والمستفيد.',
    },
    {
      q: 'كيف أحصل على بطاقتي الافتراضية لكل عملة؟',
      a: 'من قسم «بطاقاتي» داخل لوحة المواطن يمكنك طلب إصدار بطاقة مخصصة لكل عملة (ILS / USD / JOD / EGP)، وبعد اعتمادها من الشركة يمكنك شحنها من محفظتك، الشراء بها، أو تجميدها وإعادة تفعيلها فوراً.',
    },
    {
      q: 'هل يمكنني التحقق من صحة كشف الحساب الرسمي؟',
      a: 'نعم، كل كشف حساب PDF يصدر من نبض كاش يحتوي على رمز تحقق فريد ورمز QR رسمي يمكن فحصه للتأكد من تطابق الأرصدة الافتتاحية والختامية.',
    },
  ];

  return (
    <div className="space-y-16 sm:space-y-24 pb-16">
      {/* ================================================================ */}
      {/* HERO SECTION — Converted from NeoCash layout to NABD CASH Luxury */}
      {/* ================================================================ */}
      <section className="max-w-7xl mx-auto px-4 md:px-6 pt-6 md:pt-10">
        <div className="relative overflow-hidden rounded-[2rem] nabd-gradient-royal text-white shadow-2xl">
          {/* Subtle decorative pulse rings */}
          <div className="pointer-events-none absolute -top-24 -left-24 w-72 h-72 rounded-full bg-white/10 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 -right-16 w-80 h-80 rounded-full bg-[#06B6D4]/25 blur-3xl" />

          <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center p-7 sm:p-10 lg:p-14">
            {/* Right Copy Column */}
            <div className="lg:col-span-6 space-y-6">
              <div className="inline-flex items-center gap-2.5 bg-white/15 border border-white/25 rounded-2xl px-3.5 py-2 backdrop-blur-md">
                <img
                  src={NABD_OFFICIAL_LOGO_URL}
                  alt="نبض كاش"
                  className="w-7 h-7 rounded-lg bg-white p-0.5 object-contain"
                />
                <span className="text-xs font-extrabold tracking-wide text-white">
                  {isAr ? 'محفظة نبض كاش · NABD CASH' : 'NABD CASH Digital Wallet'}
                </span>
              </div>

              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold leading-[1.2] font-tajawal">
                {isAr ? (
                  <>
                    افتح حسابك المجاني خلال دقائق .. واطلب{' '}
                    <span className="text-[#7DD3FC]">بطاقة نبض كاش</span> .. واستمتع بأفضل الخدمات الرقمية
                  </>
                ) : (
                  <>
                    Open your free wallet in minutes .. Request your{' '}
                    <span className="text-[#7DD3FC]">NABD CASH Card</span>
                  </>
                )}
              </h1>

              <p className="text-sm sm:text-base text-purple-50/90 leading-relaxed max-w-xl">
                {isAr
                  ? 'محفظة رقمية فاخرة متعددة العملات مع بطاقات افتراضية، تحويلات داخلية مجانية 0.00، إشعارات لحظية، وكشوف حساب رسمية مختومة مع رمز QR للتحقق.'
                  : 'Premium multi-currency digital wallet with virtual cards, zero-fee internal transfers, instant alerts, and QR-verified official PDF statements.'}
              </p>

              {/* Main CTAs */}
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onLaunchCitizen}
                  className="inline-flex items-center gap-2 px-6 py-3.5 rounded-2xl bg-white text-[#4C1D95] hover:bg-purple-50 text-sm font-extrabold shadow-lg transition-all"
                >
                  <span>
                    {isAuthenticated
                      ? isAr
                        ? 'الدخول إلى محفظة نبض كاش'
                        : 'Open NABD Wallet'
                      : isAr
                      ? 'ابدأ الآن مجاناً'
                      : 'Get Started Free'}
                  </span>
                  {isAr ? <ArrowLeft className="w-4 h-4" /> : <ArrowRight className="w-4 h-4" />}
                </button>

                <PWAInstallButton lang={lang} />

                {isAdmin && (
                  <button
                    type="button"
                    onClick={onLaunchAdmin}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl border border-white/35 bg-white/10 hover:bg-white/20 text-white text-sm font-bold transition-colors"
                  >
                    <Lock className="w-4 h-4" />
                    <span>{isAr ? 'لوحة الإدارة' : 'Admin Portal'}</span>
                  </button>
                )}

                {onOpenDeveloperPortal && (
                  <button
                    type="button"
                    onClick={onOpenDeveloperPortal}
                    className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl border border-white/25 hover:bg-white/10 text-purple-100 text-xs font-bold transition-colors"
                  >
                    <Code2 className="w-4 h-4" />
                    <span>{isAr ? 'خدمات التجار API' : 'Merchant API'}</span>
                  </button>
                )}
              </div>

              {/* Store Badges + QR Scan Box (NeoCash structure converted to NABD CASH) */}
              <div className="pt-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onLaunchCitizen}
                  className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-black/40 hover:bg-black/55 border border-white/20 text-start transition-colors"
                >
                  <Smartphone className="w-5 h-5 text-[#7DD3FC]" />
                  <div>
                    <div className="text-[10px] text-purple-100 leading-none">
                      {isAr ? 'متوفر قريباً على' : 'Coming soon on'}
                    </div>
                    <div className="text-xs font-extrabold text-white mt-0.5">App Store</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={onLaunchCitizen}
                  className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-black/40 hover:bg-black/55 border border-white/20 text-start transition-colors"
                >
                  <Store className="w-5 h-5 text-[#5EEAD4]" />
                  <div>
                    <div className="text-[10px] text-purple-100 leading-none">
                      {isAr ? 'ثبّت تطبيق الويب الآن' : 'Install PWA Now'}
                    </div>
                    <div className="text-xs font-extrabold text-white mt-0.5">Google Play / PWA</div>
                  </div>
                </button>
                <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-white/15 border border-white/20 backdrop-blur-sm">
                  <div className="w-9 h-9 rounded-lg bg-white text-[#4C1D95] flex items-center justify-center">
                    <QrCode className="w-6 h-6" />
                  </div>
                  <span className="text-[11px] font-bold leading-snug text-purple-50">
                    {isAr ? 'امسح الكود\nلتثبيت التطبيق' : 'Scan to\ninstall app'}
                  </span>
                </div>
              </div>
            </div>

            {/* Left Visual Showcase Column (Virtual Card + Phone Mockup) */}
            <div className="lg:col-span-6 relative flex items-center justify-center min-h-[320px] sm:min-h-[380px]">
              {/* Attached Phone Mockup */}
              <div className="hidden sm:block absolute left-2 lg:left-4 bottom-0 w-44 md:w-52 rounded-[2rem] overflow-hidden border-4 border-white/30 shadow-2xl -rotate-6 bg-white">
                <img
                  src={NABD_MOBILE_MOCKUP_URL}
                  alt="واجهة تطبيق نبض كاش على الجوال"
                  className="w-full h-auto object-cover"
                />
              </div>

              {/* Attached Official Virtual Debit Card */}
              <div className="relative z-10 sm:mr-20 w-full max-w-md rounded-2xl overflow-hidden shadow-[0_25px_60px_-15px_rgba(15,23,42,0.75)] ring-1 ring-white/30 hover:scale-[1.02] transition-transform duration-300">
                <img
                  src={NABD_VIRTUAL_CARD_ART_URL}
                  alt="بطاقة نبض كاش الافتراضية"
                  className="w-full h-auto object-cover"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================ */}
      {/* "لماذا أستخدم محفظة نبض كاش؟" — Split Cards matching NeoCash flow */}
      {/* ================================================================ */}
      <section className="max-w-7xl mx-auto px-4 md:px-6 space-y-8">
        <div className="text-center space-y-2 max-w-2xl mx-auto">
          <p className="text-xs font-extrabold tracking-widest text-[#6D28D9] dark:text-[#A78BFA] uppercase">
            NABD CASH EXPERIENCE
          </p>
          <h2 className="text-2xl sm:text-4xl font-extrabold text-[#2E1065] dark:text-white font-tajawal">
            {isAr ? 'لماذا أستخدم محفظة نبض كاش؟' : 'Why Choose NABD CASH?'}
          </h2>
          <p className="text-sm text-[#64748B] dark:text-slate-300">
            {isAr
              ? 'تجربة مالية رقمية متكاملة تجمع بطاقات الدفع متعددة العملات وتطبيق الجوال في منظومة واحدة آمنة.'
              : 'One unified platform combining multi-currency virtual cards and a full-featured mobile wallet.'}
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Card 1: Virtual & Prepaid Cards */}
          <div className="rounded-3xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 p-6 sm:p-8 shadow-sm hover:shadow-xl transition-shadow flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#6D28D9] to-[#9333EA] text-white flex items-center justify-center shadow">
                    <CreditCard className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-xl font-extrabold text-[#2E1065] dark:text-white">
                      {isAr ? 'بطاقات الدفع المسبق والافتراضية' : 'Virtual & Prepaid Cards'}
                    </h3>
                    <p className="text-xs text-[#0EA5E9] font-bold">ILS · USD · JOD · EGP</p>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl overflow-hidden border border-purple-100 dark:border-white/10 shadow-md">
                <img
                  src={NABD_VIRTUAL_CARD_ART_URL}
                  alt="بطاقة نبض كاش"
                  className="w-full h-44 object-cover"
                />
              </div>

              <ul className="space-y-2.5 text-sm text-[#334155] dark:text-slate-200">
                {cardFeatures.map((item, i) => (
                  <li key={i} className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-[#6D28D9] dark:text-[#A78BFA] shrink-0 mt-1" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <button
              type="button"
              onClick={onLaunchCitizen}
              className="w-full py-3 rounded-xl bg-gradient-to-l from-[#6D28D9] to-[#0EA5E9] text-white text-sm font-extrabold hover:opacity-95 transition-opacity"
            >
              {isAr ? 'اطلب بطاقتك الآن من نبض كاش' : 'Request Your Card Now'}
            </button>
          </div>

          {/* Card 2: NABD CASH Mobile App */}
          <div className="rounded-3xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 p-6 sm:p-8 shadow-sm hover:shadow-xl transition-shadow flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#0EA5E9] to-[#14B8A6] text-white flex items-center justify-center shadow">
                  <Smartphone className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-xl font-extrabold text-[#2E1065] dark:text-white">
                    {isAr ? 'تطبيق محفظة نبض كاش' : 'NABD CASH Mobile App'}
                  </h3>
                  <p className="text-xs text-[#6D28D9] dark:text-[#A78BFA] font-bold">
                    {isAr ? '14 خدمة رقمية متكاملة' : '14 Unified Digital Services'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {servicesShowcase.slice(0, 6).map((s) => {
                  const Icon = s.icon;
                  return (
                    <div
                      key={s.label}
                      className="p-3 rounded-2xl bg-[#F7FAFC] dark:bg-[#0F0A29]/60 border border-[#E5E7EB] dark:border-purple-400/15 flex flex-col items-center text-center gap-1.5"
                    >
                      <div className="w-9 h-9 rounded-full bg-purple-100 dark:bg-purple-900/40 text-[#6D28D9] dark:text-[#C4B5FD] flex items-center justify-center">
                        <Icon className="w-4 h-4" />
                      </div>
                      <span className="text-[11px] font-bold text-[#1E1B4B] dark:text-slate-100">
                        {s.label}
                      </span>
                    </div>
                  );
                })}
              </div>

              <ul className="space-y-2.5 text-sm text-[#334155] dark:text-slate-200">
                {appFeatures.map((item, i) => (
                  <li key={i} className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-[#0EA5E9] shrink-0 mt-1" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <button
              type="button"
              onClick={onLaunchCitizen}
              className="w-full py-3 rounded-xl bg-[#2E1065] hover:bg-[#4C1D95] text-white text-sm font-extrabold transition-colors"
            >
              {isAr ? 'افتح محفظتك واستكشف الخدمات' : 'Open Wallet & Explore Services'}
            </button>
          </div>
        </div>
      </section>

      {/* ================================================================ */}
      {/* 4 SUPPORTED CURRENCIES STRIP                                     */}
      {/* ================================================================ */}
      <section className="max-w-7xl mx-auto px-4 md:px-6 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-2xl font-extrabold text-[#2E1065] dark:text-white font-tajawal">
              {isAr ? 'محافظ وبطاقات بأربع عملات معتمدة' : 'Four Supported Currencies'}
            </h2>
            <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-300 mt-1">
              {isAr
                ? 'رسوم التحويل الداخلي بين حسابات المواطنين داخل نبض كاش = 0.00 دائماً.'
                : 'Internal citizen-to-citizen transfers carry a 0.00 fee.'}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-600 dark:text-emerald-400">
            <ShieldCheck className="w-4 h-4" />
            {isAr ? 'فصل محاسبي تام لكل عملة' : 'Strict Single-Currency Accounting'}
          </span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {currencies.map((c) => (
            <div
              key={c.code}
              className={`rounded-2xl bg-gradient-to-br ${c.tone} text-white p-5 shadow-md flex flex-col justify-between gap-4`}
            >
              <div className="flex items-center justify-between">
                <span className="text-2xl font-extrabold font-mono-tabular">{c.symbol}</span>
                <span className="text-xs font-bold bg-white/20 px-2.5 py-1 rounded-lg font-mono-tabular">
                  {c.code}
                </span>
              </div>
              <div>
                <div className="text-sm font-extrabold">{c.name}</div>
                <div className="text-[11px] text-white/80 mt-0.5">
                  {isAr ? 'محفظة + بطاقة افتراضية + كشف حساب' : 'Wallet + Virtual Card + Statement'}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ================================================================ */}
      {/* FAQ SECTION                                                      */}
      {/* ================================================================ */}
      <section className="max-w-4xl mx-auto px-4 md:px-6 space-y-5">
        <h2 className="text-2xl sm:text-3xl font-extrabold text-center text-[#2E1065] dark:text-white font-tajawal">
          {isAr ? 'الأسئلة الشائعة' : 'Frequently Asked Questions'}
        </h2>
        <div className="space-y-3">
          {faqs.map((faq, idx) => {
            const open = openFaq === idx;
            return (
              <div
                key={idx}
                className="rounded-2xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setOpenFaq(open ? null : idx)}
                  className="w-full px-5 py-4 text-start flex items-center justify-between gap-3 text-sm font-extrabold text-[#2E1065] dark:text-white"
                >
                  <span>{faq.q}</span>
                  <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
                </button>
                {open && (
                  <div className="px-5 pb-4 text-xs sm:text-sm text-[#64748B] dark:text-slate-300 leading-relaxed">
                    {faq.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* ================================================================ */}
      {/* LUXURY CORPORATE FOOTER                                          */}
      {/* ================================================================ */}
      <footer className="max-w-7xl mx-auto px-4 md:px-6">
        <div className="rounded-3xl bg-[#1E1B4B] text-white p-7 sm:p-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-3">
            <NabdLogo size="md" inverted />
            <p className="text-xs text-purple-100/80 max-w-md leading-relaxed">
              {isAr
                ? 'نبض كاش NABD CASH — منظومة مالية رقمية متكاملة لإدارة المحافظ، البطاقات الافتراضية، التحويلات المجانية، المساعدات، وكشوف الحساب الرسمية.'
                : 'NABD CASH — Unified digital financial ecosystem for wallets, virtual cards, transfers, aid programs, and verified statements.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs font-bold">
            <a
              href="https://wa.me/970594344675"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              <span className="font-mono-tabular">0594344675</span>
            </a>
            <button
              type="button"
              onClick={() => setLegalModal('privacy')}
              className="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 transition-colors"
            >
              {isAr ? 'الخصوصية' : 'Privacy'}
            </button>
            <button
              type="button"
              onClick={() => setLegalModal('terms')}
              className="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 transition-colors"
            >
              {isAr ? 'الشروط والأحكام' : 'Terms'}
            </button>
          </div>
        </div>
      </footer>

      <PremiumModal
        open={legalModal !== null}
        onClose={() => setLegalModal(null)}
        title={legalModal === 'privacy' ? 'سياسة الخصوصية – نبض كاش' : 'الشروط والأحكام – نبض كاش'}
        size="md"
      >
        <p className="text-sm text-[#334155] dark:text-slate-200 leading-relaxed">
          {legalModal === 'privacy'
            ? 'تحافظ نبض كاش على سرية البيانات الشخصية والهويات الوطنية وأرقام الجوال داخل مخازن مشفرة، ولا تكشف أي بيانات داخلية أو ملاحظات إدارية للمستخدمين أو الجهات الخارجية. عند حذف الحساب، يتم الاحتفاظ بالقيود المالية المحاسبية فقط وفق المتطلبات القانونية.'
            : 'يخضع استخدام محفظة نبض كاش وبطاقاتها الافتراضية لسياسة التحقق والامتثال المالي. التحويل الداخلي بين حسابات المواطنين داخل نبض كاش مجاني (0.00)، وتخضع الحسابات لإمكانية التقييد المؤقت أو الكلي عند الحاجة الرقابية مع ضمان بقاء الرصيد وسجل الحركات محفوظين بالكامل.'}
        </p>
      </PremiumModal>
    </div>
  );
};
