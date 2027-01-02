import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Code2,
  Coins,
  Lock,
  MessageCircle,
  ShieldCheck,
  Store,
  Wallet,
} from 'lucide-react';
import { PremiumButton, PremiumCard, PremiumModal, StatusBadge } from './ui/RuknDesignSystem';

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

  const faqs = [
    {
      q: 'كيف أبدأ استخدام محفظة نبض كاش NABD CASH؟',
      a: 'سجّل الدخول بحسابك الموثق، ثم أكمل مراحل التسجيل الخمس (البيانات الشخصية، تأكيد الجوال عبر SMS OTP، تعيين رمز الدخول السريع PIN، ورفع مستندات الهوية KYC). بعد مراجعة الإدارة واعتماد التوثيق تفعل محافظك والخدمات الرقمية تلقائياً.',
    },
    {
      q: 'ما هي الخدمات الرقمية المتاحة داخل نبض كاش؟',
      a: 'تضم نبض كاش ستة أقسام رئيسية: شحن الاتصالات والإنترنت، شحن الألعاب (مثل PUBG وFree Fire وPlayStation)، بطاقات المتاجر والتطبيقات، الاشتراكات الرقمية، خدمات الذكاء الاصطناعي، وخدمات USDT عبر TRC20.',
    },
    {
      q: 'كيف يتم التعامل مع أسعار ومزودي الخدمات؟',
      a: 'جميع العمليات تتم عبر نبض كاش بأسعار نهائية واضحة قبل التأكيد وبمرجع عملية موحد (NC-*). لا يظهر للمستخدم أي بيانات تقنية داخلية أو تفاصيل لمزودي الربط الخلفي.',
    },
    {
      q: 'هل تتوفر بوابة API للتجار والشركات؟',
      a: 'نعم، توفر نبض كاش بوابة تجار API مؤمّنة بمفاتيح مستقلة وتوقيع HMAC-SHA256 مع توثيق عربي كامل وحدود استخدام لكل تاجر.',
    },
  ];

  const feeTiers = [
    { range: '1.00 – 50.00 ₪', fee: '0.50 ₪' },
    { range: '50.01 – 100.00 ₪', fee: '1.00 ₪' },
    { range: '100.01 – 250.00 ₪', fee: '1.50 ₪' },
    { range: '250.01 – 500.00 ₪', fee: '2.00 ₪' },
    { range: '500.01 – 1,000.00 ₪', fee: '3.00 ₪' },
    { range: '1,000.01 – 3,000.00 ₪', fee: '5.00 ₪' },
    { range: 'أكثر من 3,000.00 ₪', fee: 'مبلغ ثابت يعتمده المدير العام' },
  ];

  const currencies = [
    { code: 'ILS', name: isAr ? 'الشيكل الجديد' : 'Israeli Shekel', symbol: '₪', precision: isAr ? '2 خانات' : '2 decimals' },
    { code: 'USD', name: isAr ? 'الدولار الأمريكي' : 'US Dollar', symbol: '$', precision: isAr ? '2 خانات' : '2 decimals' },
    { code: 'JOD', name: isAr ? 'الدينار الأردني' : 'Jordanian Dinar', symbol: 'د.أ', precision: isAr ? '3 خانات' : '3 decimals' },
    { code: 'EGP', name: isAr ? 'الجنيه المصري' : 'Egyptian Pound', symbol: 'ج.م', precision: isAr ? '2 خانات' : '2 decimals' },
  ];

  return (
    <div className="space-y-16 sm:space-y-20 pb-16">
      {/* LUXURY HERO SECTION */}
      <section className="max-w-7xl mx-auto px-4 md:px-6 pt-6 md:pt-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
          <div className="lg:col-span-7 rounded-3xl bg-gradient-to-br from-[#0F2942] via-[#1D4ED8] to-[#0EA5E9] text-white flex flex-col justify-between p-7 sm:p-10 md:p-12 shadow-xl">
            <div>
              <p className="text-xs font-bold tracking-wider text-sky-200 uppercase mb-4">
                NABD CASH · نبض كاش
              </p>
              <h1
                className="text-3xl sm:text-4xl lg:text-5xl font-extrabold leading-tight text-white mb-5 font-tajawal"
                style={{ textWrap: 'balance' }}
              >
                {isAr
                  ? 'نبض كاش... عالمك المالي والخدمات الرقمية بين يديك.'
                  : 'NABD CASH... Your Financial & Digital Services World.'}
              </h1>
              <p className="text-sm sm:text-base text-sky-50/90 leading-relaxed max-w-2xl mb-8">
                {isAr
                  ? 'منصة مالية رقمية متكاملة تجمع المحفظة متعددة العملات، شحن الألعاب والاتصالات، بطاقات المتاجر، الاشتراكات الرقمية، خدمات الذكاء الاصطناعي، وUSDT في تجربة سريعة وآمنة.'
                  : 'One secure FinTech platform uniting multi-currency wallets, gaming & telecom top-ups, gift cards, subscriptions, AI services, and USDT.'}
              </p>
            </div>

            <div className="space-y-6">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onLaunchCitizen}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-sm font-bold transition-colors shadow-lg"
                >
                  <span>
                    {isAuthenticated
                      ? isAr
                        ? 'فتح محفظة نبض كاش'
                        : 'Open NABD Wallet'
                      : isAr
                      ? 'ابدأ مع نبض كاش الآن'
                      : 'Start with NABD CASH'}
                  </span>
                  {isAr ? <ArrowLeft className="w-4 h-4" /> : <ArrowRight className="w-4 h-4" />}
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={onLaunchAdmin}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border border-white/30 hover:bg-white/10 text-white text-sm font-bold transition-colors"
                  >
                    {isAr ? 'بوابة الإدارة والموردين' : 'Admin Suite'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-3 gap-4 pt-6 border-t border-white/15 text-xs">
                <div>
                  <div className="font-extrabold text-lg font-mono-tabular text-white">6 أقسام</div>
                  <div className="text-sky-100">{isAr ? 'اتصالات · ألعاب · AI · USDT' : 'Digital Services Hub'}</div>
                </div>
                <div>
                  <div className="font-extrabold text-lg font-mono-tabular text-white">4 عملات</div>
                  <div className="text-sky-100">{isAr ? 'ILS · USD · JOD · EGP' : 'Multi-Currency'}</div>
                </div>
                <div>
                  <div className="font-extrabold text-lg font-mono-tabular text-white">HMAC-SHA256</div>
                  <div className="text-sky-100">{isAr ? 'بوابة تجار API مؤمنة' : 'Merchant API Gateway'}</div>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-3xl overflow-hidden border border-[#E5E7EB] dark:border-sky-400/25 bg-[#0F2942] min-h-[320px] shadow-xl">
            <img
              src="/src/assets/images/nabd_cash_hero_card_1798895308479.jpg"
              alt="بطاقة وتجربة نبض كاش NABD CASH"
              className="w-full h-full object-cover"
            />
          </div>
        </div>
      </section>

      {/* CORE CAPABILITIES */}
      <section id="services" className="max-w-7xl mx-auto px-4 md:px-6 space-y-8">
        <div className="max-w-2xl">
          <h2 className="text-2xl md:text-3xl font-extrabold text-[#0F2942] dark:text-white mb-2.5 font-tajawal">
            {isAr ? 'منظومة متكاملة من المحفظة حتى بوابة التجار' : 'End-to-End Digital Finance Ecosystem'}
          </h2>
          <p className="text-sm text-[#64748B] dark:text-slate-300 leading-relaxed">
            {isAr
              ? 'تربط NABD CASH تطبيق المواطن، لوحة الإدارة الديناميكية للموردين والخدمات، دفتر الأستاذ المحاسبي، وبوابة التجار API في بنية واحدة.'
              : 'Connecting Citizen Wallet, Dynamic Providers & Services Admin Suite, Ledger Engine, and Merchant APIs.'}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {[
            {
              num: '01',
              title: isAr ? 'محافظ متعددة العملات' : 'Multi-Currency Wallets',
              desc: isAr
                ? 'أرصدة منفصلة للشيكل والدولار والدينار والجنيه المصري مع فصل المتاح والمحجوز والمقيد.'
                : 'Separate ILS, USD, JOD & EGP wallets with strict available, pending & reserved isolation.',
              icon: Wallet,
            },
            {
              num: '02',
              title: isAr ? 'توثيق KYC واستعادة الدخول' : 'KYC & Recovery Guard',
              desc: isAr
                ? 'مراجعة مستندات الهوية، OTP عبر SMS بصيغة E.164، ومركز استعادة محمي بالتدقيق.'
                : 'Identity verification, E.164 SMS OTP, and audited recovery workflows.',
              icon: ShieldCheck,
            },
            {
              num: '03',
              title: isAr ? 'محرك المساعدات والتمويل' : 'Aid & Grants Engine',
              desc: isAr
                ? 'فصل كامل بين أموال الشركة والمساعدات مع سياسات صرف حرة ومقيدة وسلسلة تتبع أصلية.'
                : 'Isolated aid grants with donor tracking and policy enforcement.',
              icon: Lock,
            },
            {
              num: '04',
              title: isAr ? 'شبكة التجار والوكلاء' : 'Merchants & Cash Agents',
              desc: isAr
                ? 'سحب نقدي مجاني (0.00 ₪) عبر الوكلاء المعتمدين مع فحص السيولة والتسوية الفورية.'
                : 'Free 0.00 ILS cash withdrawals at verified agents with instant ledger settlement.',
              icon: Store,
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <PremiumCard key={item.num} padding="md" className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold font-mono-tabular text-[#C6A66B]">{item.num}.</span>
                  <div className="w-9 h-9 rounded-xl bg-[#172C46]/8 dark:bg-[#C6A66B]/15 text-[#172C46] dark:text-[#D8BD82] flex items-center justify-center">
                    <Icon className="w-4 h-4" />
                  </div>
                </div>
                <h3 className="text-base font-extrabold">{item.title}</h3>
                <p className="text-xs text-[#718096] dark:text-[#CBD5E1] leading-relaxed">{item.desc}</p>
              </PremiumCard>
            );
          })}
        </div>
      </section>

      {/* SUPPORTED CURRENCIES */}
      <section className="max-w-7xl mx-auto px-4 md:px-6 space-y-6">
        <div className="flex items-center gap-2.5">
          <Coins className="w-5 h-5 text-[#C6A66B]" />
          <h2 className="text-xl sm:text-2xl font-extrabold font-tajawal">
            {isAr ? 'العملات المعتمدة داخل المحفظة' : 'Supported Wallet Currencies'}
          </h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {currencies.map((c) => (
            <PremiumCard key={c.code} tone="subtle" padding="md" className="flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-[#C6A66B]">{c.code}</p>
                <h3 className="text-base font-extrabold mt-0.5">{c.name}</h3>
                <p className="text-xs text-[#718096] dark:text-[#94A3B8] mt-1">الدقة المحاسبية: {c.precision}</p>
              </div>
              <div className="w-12 h-12 rounded-2xl bg-[#172C46] text-[#D8BD82] flex items-center justify-center font-extrabold text-lg font-mono-tabular">
                {c.symbol}
              </div>
            </PremiumCard>
          ))}
        </div>
      </section>

      {/* FEE SCHEDULE & CARD SHOWCASE */}
      <section id="fees" className="max-w-7xl mx-auto px-4 md:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-5 rounded-3xl overflow-hidden border border-[#E5E7EB] dark:border-sky-400/25 bg-[#0F2942] shadow-lg">
            <img
              src="/src/assets/images/nabd_cash_digital_hub_1798895307969.jpg"
              alt="مركز الخدمات الرقمية والذكاء الاصطناعي في نبض كاش"
              className="w-full h-full object-cover min-h-[280px]"
            />
          </div>

          <PremiumCard padding="lg" className="lg:col-span-7 flex flex-col justify-between">
            <div>
              <h2 className="text-xl md:text-2xl font-extrabold mb-2 font-tajawal">
                تعرفة التحويل المعتمدة (نمط EXTRA)
              </h2>
              <p className="text-xs text-[#718096] dark:text-[#94A3B8] mb-5">
                تضاف العمولة فوق مبلغ التحويل ليصل المبلغ كاملاً إلى المستفيد دون أي اقتطاع. المبالغ الأقل من 1 ₪ غير مفعلة.
              </p>

              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-[#E2DFD5] dark:border-[#C6A66B]/20 text-xs text-[#718096] dark:text-[#94A3B8] text-right">
                    <th className="py-2.5">شريحة مبلغ التحويل (ILS)</th>
                    <th className="py-2.5 text-left">العمولة المضافة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2DFD5] dark:divide-[#C6A66B]/15 font-mono-tabular">
                  {feeTiers.map((row, i) => (
                    <tr key={i}>
                      <td className="py-2.5 font-medium">{row.range}</td>
                      <td className="py-2.5 text-left font-bold text-[#172C46] dark:text-[#D8BD82]">{row.fee}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-5 pt-4 border-t border-[#E2DFD5] dark:border-[#C6A66B]/15 text-xs text-[#718096] dark:text-[#CBD5E1] flex flex-wrap justify-between gap-2">
              <span>اشتراك خدمة رسائل SMS الشهري: 5.00 ₪ (بموافقة العميل)</span>
              <span className="font-bold text-[#16865D] dark:text-[#4ED29F]">السحب النقدي عبر الوكلاء: 0.00 ₪</span>
            </div>
          </PremiumCard>
        </div>
      </section>

      {/* FAQ & WHATSAPP SUPPORT */}
      <section id="support" className="max-w-7xl mx-auto px-4 md:px-6 grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 space-y-3">
          <h2 className="text-2xl font-extrabold mb-4 font-tajawal">الأسئلة الشائعة</h2>
          {faqs.map((item, idx) => (
            <PremiumCard key={idx} padding="none" className="overflow-hidden">
              <button
                type="button"
                onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                className="w-full px-5 py-4 flex items-center justify-between text-right text-sm font-bold"
              >
                <span>{item.q}</span>
                <ChevronDown
                  className={`w-4 h-4 text-[#C6A66B] transition-transform ${openFaq === idx ? 'rotate-180' : ''}`}
                />
              </button>
              {openFaq === idx && (
                <div className="px-5 pb-4 text-xs text-[#718096] dark:text-[#CBD5E1] leading-relaxed border-t border-[#E2DFD5] dark:border-[#C6A66B]/15 pt-3">
                  {item.a}
                </div>
              )}
            </PremiumCard>
          ))}
        </div>

        <PremiumCard tone="navy" padding="lg" className="lg:col-span-5 flex flex-col justify-between">
          <div className="space-y-4">
            <h3 className="text-xl font-extrabold font-tajawal">مركز التواصل والدعم الرسمي</h3>
            <p className="text-sm text-white/80 leading-relaxed">
              فريق الدعم الفني واستعادة الوصول متاح لمساعدة المواطنين والتجار والوكلاء على مدار الأسبوع.
            </p>
            <div className="p-4 rounded-2xl bg-white/8 border border-white/12 font-mono-tabular">
              <div className="text-xs text-[#D8BD82] mb-1">رقم الواتساب الرسمي المعتمد</div>
              <div className="text-2xl font-extrabold tracking-wider text-white" dir="ltr">
                0594344675
              </div>
            </div>
          </div>

          <a
            href="https://wa.me/970594344675"
            target="_blank"
            rel="noreferrer"
            className="mt-6 inline-flex items-center justify-center gap-2 w-full min-h-[46px] rounded-xl bg-gradient-to-l from-[#C6A66B] to-[#D8BD82] text-[#091321] text-sm font-bold hover:opacity-95 transition-opacity"
          >
            <MessageCircle className="w-4 h-4" />
            تواصل مباشرة عبر واتساب
          </a>
        </PremiumCard>
      </section>

      {/* QUIET FOOTER */}
      <footer className="max-w-7xl mx-auto px-4 md:px-6 pt-8 border-t border-[#E5E7EB] dark:border-sky-400/15 flex flex-wrap items-center justify-between gap-4 text-xs text-[#64748B] dark:text-slate-400">
        <div>جميع الحقوق محفوظة © NABD CASH – نبض كاش 2027</div>
        <div className="flex items-center gap-5">
          <button type="button" onClick={() => setLegalModal('privacy')} className="hover:text-[#1D4ED8] dark:hover:text-white">
            سياسة الخصوصية
          </button>
          <button type="button" onClick={() => setLegalModal('terms')} className="hover:text-[#1D4ED8] dark:hover:text-white">
            الشروط والأحكام
          </button>
          <a href="https://wa.me/970594344675" target="_blank" rel="noreferrer" className="font-mono-tabular">
            WhatsApp: 0594344675
          </a>
        </div>
      </footer>

      <PremiumModal
        open={Boolean(legalModal)}
        onClose={() => setLegalModal(null)}
        title={legalModal === 'privacy' ? 'سياسة الخصوصية وحماية البيانات' : 'الشروط والأحكام وضوابط الامتثال'}
        size="md"
      >
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-[#64748B] dark:text-slate-300">
            {legalModal === 'privacy'
              ? 'تعزل منظومة NABD CASH – نبض كاش بيانات الهوية الشخصية الحساسة (PII) في مجموعات معزولة ومقيدة الصلاحية، وتشفر مفاتيح الموردين داخل الخادم فقط، وتمنع ظهور أي بيانات مزودين أو أسرار للمتصفح أو المواطن.'
              : 'تخضع كافة العمليات المالية والتسويات لقيود دفتر الأستاذ المحاسبي المزدوج وضوابط التوثيق KYC والرقابة الأمنية. لا يتم تفعيل أي خدمة أو بوابة دفع قبل اجتياز اختبار الاتصال الفعلي.'}
          </p>
          <div className="flex justify-end">
            <PremiumButton variant="primary" size="sm" onClick={() => setLegalModal(null)}>
              إغلاق
            </PremiumButton>
          </div>
        </div>
      </PremiumModal>
    </div>
  );
};
