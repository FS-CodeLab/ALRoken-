import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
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
  isAuthenticated: boolean;
  isAdmin: boolean;
  lang: 'ar' | 'en';
}

export const CorporateWebsite: React.FC<CorporateWebsiteProps> = ({
  onLaunchCitizen,
  onLaunchAdmin,
  isAuthenticated,
  isAdmin,
  lang,
}) => {
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | null>(null);
  const isAr = lang === 'ar';

  const faqs = [
    {
      q: 'كيف أبدأ استخدام محفظة الركن RUKN WALLET؟',
      a: 'سجّل الدخول بحسابك الموثق، ثم أكمل مراحل التسجيل الخمس (البيانات الشخصية، تأكيد الجوال عبر SMS OTP، تعيين رمز الدخول السريع PIN، ورفع مستندات الهوية KYC). بعد مراجعة الإدارة واعتماد التوثيق تفعل محافظك تلقائياً.',
    },
    {
      q: 'ما هي العملات المدعومة وكيف يتم فصل الأرصدة؟',
      a: 'تدعم المنظومة ثلاث عملات مستقلة: الشيكل (ILS)، الدولار (USD)، والدينار الأردني (JOD). يتم فصل الرصيد الشخصي المتاح عن رصيد المساعدات والرصيد المحجوز والرصيد المقيد عبر دفتر أستاذ محاسبي مزدوج.',
    },
    {
      q: 'ما هي رسوم التحويل والسحب النقدي؟',
      a: 'تعتمد عمولة التحويل نمط EXTRA حيث تضاف فوق المبلغ ويستلم المستفيد المبلغ كاملاً. أما السحب النقدي عبر شبكة الوكلاء المعتمدين فمشمول بسياسة FREE برسوم 0.00 ₪ على المواطن.',
    },
    {
      q: 'كيف يتم التعامل مع أموال المساعدات والبرامج الممولة خارجياً؟',
      a: 'تُفصل أموال المساعدات تماماً عن حسابات الشركة التشغيلية، وتخضع كل منحة لسياسات الممول. المساعدات الحرة التي تسمح بالتحويل تحافظ على سلسلة التتبع الأصلية من المصدر حتى المستفيد.',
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
    { code: 'ILS', name: isAr ? 'الشيكل الجديد' : 'Israeli Shekel', symbol: '₪', precision: '2 خانات' },
    { code: 'USD', name: isAr ? 'الدولار الأمريكي' : 'US Dollar', symbol: '$', precision: '2 خانات' },
    { code: 'JOD', name: isAr ? 'الدينار الأردني' : 'Jordanian Dinar', symbol: 'د.أ', precision: '3 خانات' },
  ];

  return (
    <div className="space-y-16 sm:space-y-20 pb-16">
      {/* LUXURY HERO SECTION */}
      <section className="max-w-7xl mx-auto px-4 md:px-6 pt-6 md:pt-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
          <PremiumCard tone="navy" padding="lg" className="lg:col-span-7 flex flex-col justify-between p-7 sm:p-10 md:p-12">
            <div>
              <div className="flex items-center gap-2.5 mb-4 flex-wrap">
                <StatusBadge tone="gold" label="AL RUKN WALLET · 2026" />
                <StatusBadge tone="success" label={isAr ? 'بنية مصرفية مؤمنة' : 'Secured FinTech'} />
              </div>
              <h1
                className="text-3xl sm:text-4xl lg:text-5xl font-extrabold leading-tight text-white mb-5 font-tajawal"
                style={{ textWrap: 'balance' }}
              >
                {isAr
                  ? 'محفظتك الرقمية... عالم مالي أكثر سهولة'
                  : 'Your Digital Wallet... A Simpler Financial World'}
              </h1>
              <p className="text-sm sm:text-base text-white/80 leading-relaxed max-w-2xl mb-8">
                {isAr
                  ? 'منظومة الركن المالية تجمع بين المحفظة متعددة العملات (ILS, USD, JOD)، والتحويلات الفورية الآمنة، وبرامج المساعدات، ودفتر الأستاذ المحاسبي المزدوج في تجربة موحدة عالية الاعتمادية.'
                  : 'AL RUKN WALLET unites multi-currency accounts (ILS, USD, JOD), instant verified transfers, aid disbursements, and double-entry ledger governance in one secure platform.'}
              </p>
            </div>

            <div className="space-y-6">
              <div className="flex flex-wrap items-center gap-3">
                <PremiumButton
                  variant="gold"
                  size="lg"
                  onClick={onLaunchCitizen}
                  icon={isAr ? <ArrowLeft className="w-4 h-4" /> : <ArrowRight className="w-4 h-4" />}
                >
                  {isAuthenticated
                    ? isAr
                      ? 'فتح محفظة المواطن'
                      : 'Open Citizen Wallet'
                    : isAr
                    ? 'ابدأ وافتح محفظتك الآن'
                    : 'Start & Open Wallet'}
                </PremiumButton>
                {isAdmin && (
                  <PremiumButton variant="outline" size="lg" className="text-white border-white/25 hover:bg-white/10" onClick={onLaunchAdmin}>
                    {isAr ? 'بوابة الإدارة والمدير العام' : 'Admin Portal'}
                  </PremiumButton>
                )}
              </div>

              <div className="grid grid-cols-3 gap-4 pt-6 border-t border-white/10 text-xs">
                <div>
                  <div className="font-extrabold text-lg font-mono-tabular text-[#D8BD82]">0.00 ₪</div>
                  <div className="text-white/70">{isAr ? 'رسوم السحب النقدي للمواطن' : 'Citizen Cashout Fee'}</div>
                </div>
                <div>
                  <div className="font-extrabold text-lg font-mono-tabular text-white">ILS · USD · JOD</div>
                  <div className="text-white/70">{isAr ? 'فصل دقيق بكل عملة' : 'Isolated Currency Ledgers'}</div>
                </div>
                <div>
                  <div className="font-extrabold text-lg font-mono-tabular text-white">AES-256</div>
                  <div className="text-white/70">{isAr ? 'حماية خزنة الأسرار والهوية' : 'Secret Vault & KYC'}</div>
                </div>
              </div>
            </div>
          </PremiumCard>

          <div className="lg:col-span-5 rounded-3xl overflow-hidden border border-[#C6A66B]/25 bg-[#0F1E32] min-h-[320px] shadow-xl">
            <img
              src="/src/assets/images/rukn_hero_vault_1796218108015.jpg"
              alt="التصميم المعماري الفاخر لمنظومة الركن المالية"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
        </div>
      </section>

      {/* CORE CAPABILITIES */}
      <section id="services" className="max-w-7xl mx-auto px-4 md:px-6 space-y-8">
        <div className="max-w-2xl">
          <h2 className="text-2xl md:text-3xl font-extrabold text-[#172C46] dark:text-[#F8F7F3] mb-2.5 font-tajawal">
            {isAr ? 'منظومة متكاملة من الصفر حتى التسوية النهائية' : 'End-to-End Financial Ecosystem'}
          </h2>
          <p className="text-sm text-[#718096] dark:text-[#CBD5E1] leading-relaxed">
            {isAr
              ? 'تربط RUKN WALLET تطبيق المواطن، لوحة الإدارة، حساب الشركة، وشبكة التجار والوكلاء وواجهة الشركاء API بمحرك مالي وقاعدة بيانات مركزية واحدة.'
              : 'Connecting Citizen Wallet, Executive Admin Portal, Merchant Network, and Partner APIs over one auditable double-entry ledger.'}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {[
            {
              num: '01',
              title: isAr ? 'محافظ متعددة العملات' : 'Multi-Currency Wallets',
              desc: isAr
                ? 'أرصدة منفصلة للشيكل والدولار والدينار مع فصل المتاح والمحجوز والمقيد والمعلق.'
                : 'Separate ILS, USD & JOD wallets with strict available, pending & reserved isolation.',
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
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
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
          <div className="lg:col-span-5 rounded-3xl overflow-hidden border border-[#C6A66B]/25 bg-[#0F1E32] shadow-lg">
            <img
              src="/src/assets/images/rukn_card_showcase_1796218108163.jpg"
              alt="بطاقة الركن الرقمية"
              referrerPolicy="no-referrer"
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
      <footer className="max-w-7xl mx-auto px-4 md:px-6 pt-8 border-t border-[#E2DFD5] dark:border-[#C6A66B]/15 flex flex-wrap items-center justify-between gap-4 text-xs text-[#718096] dark:text-[#94A3B8]">
        <div>جميع الحقوق محفوظة © AL RUKN WALLET 2026 – الركن</div>
        <div className="flex items-center gap-5">
          <button type="button" onClick={() => setLegalModal('privacy')} className="hover:text-[#172C46] dark:hover:text-white">
            سياسة الخصوصية
          </button>
          <button type="button" onClick={() => setLegalModal('terms')} className="hover:text-[#172C46] dark:hover:text-white">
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
          <p className="text-xs leading-relaxed text-[#718096] dark:text-[#CBD5E1]">
            {legalModal === 'privacy'
              ? 'تعزل منظومة RUKN WALLET 2026 بيانات الهوية الشخصية الحساسة (PII) في مجموعات معزولة ومقيدة الصلاحية، ولا تخزن كلمات المرور أو رموز OTP بصيغة صريحة أبداً، وتمنع تسرب أي مفاتيح API إلى المتصفح.'
              : 'تخضع كافة العمليات المالية والتسويات لقيود دفتر الأستاذ المحاسبي المزدوج وضوابط التوثيق KYC والتراخيص التشغيلية المعتمدة. لا يسمح بتنفيذ التحويلات أو السحوبات قبل اكتمال التوثيق.'}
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
