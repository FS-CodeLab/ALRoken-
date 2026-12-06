import React, { useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  Lock,
  MessageCircle,
  ShieldCheck,
  Store,
  Wallet,
} from 'lucide-react';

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

  return (
    <div className="space-y-20 pb-16">
      {/* HERO SECTION */}
      <section className="max-w-7xl mx-auto px-4 md:px-6 pt-8 md:pt-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-7 bg-[#172C46] text-white rounded-3xl p-8 md:p-12 flex flex-col justify-between border border-[#C6A66B]/25">
            <div>
              <div className="text-xs font-semibold text-[#C6A66B] mb-4 tracking-wide">
                RUKN WALLET 2026 · المنظومة المالية الرقمية المتكاملة
              </div>
              <h1
                className="text-3xl md:text-5xl font-bold leading-tight text-white mb-5"
                style={{ textWrap: 'balance' }}
              >
                {lang === 'ar'
                  ? 'بنية مالية رقمية موثوقة للأفراد والمؤسسات وبرامج المساعدات'
                  : 'Trusted Digital Financial Infrastructure for Citizens, Enterprises & Aid'}
              </h1>
              <p className="text-sm md:text-base text-slate-200 leading-relaxed max-w-2xl mb-8">
                محفظة الركن تجمع بين حسابات المواطنين متعددة العملات (ILS, USD, JOD)، ومحرك التحويلات والرسوم الشفاف، ونظام التوثيق KYC، ودفتر الأستاذ المحاسبي المزدوج في منصة مركزية واحدة.
              </p>
            </div>

            <div className="space-y-6">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  onClick={onLaunchCitizen}
                  className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-sm font-bold hover:bg-[#b59457] transition-colors whitespace-nowrap"
                >
                  {isAuthenticated ? 'فتح محفظة المواطن' : 'ابدأ وافتح محفظتك الآن'}
                  <ArrowLeft className="w-4 h-4" />
                </button>
                {isAdmin && (
                  <button
                    onClick={onLaunchAdmin}
                    className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-white/10 text-white text-sm font-semibold hover:bg-white/15 transition-colors whitespace-nowrap"
                  >
                    بوابة الإدارة والمدير العام
                  </button>
                )}
              </div>

              <div className="grid grid-cols-3 gap-4 pt-6 border-t border-white/10 text-xs">
                <div>
                  <div className="font-bold text-lg font-mono-tabular text-[#C6A66B]">0.00 ₪</div>
                  <div className="text-slate-300">رسوم السحب النقدي للمواطن</div>
                </div>
                <div>
                  <div className="font-bold text-lg font-mono-tabular text-white">ILS · USD · JOD</div>
                  <div className="text-slate-300">محافظ مستقلة بكل عملة</div>
                </div>
                <div>
                  <div className="font-bold text-lg font-mono-tabular text-white">Double-Entry</div>
                  <div className="text-slate-300">دفتر أستاذ محاسبي متوازن</div>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-3xl overflow-hidden border border-[#172C46]/10 dark:border-white/10 bg-[#172C46] min-h-[320px]">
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
      <section id="services" className="max-w-7xl mx-auto px-4 md:px-6 space-y-10">
        <div className="max-w-2xl">
          <h2 className="text-2xl md:text-3xl font-bold text-[#172C46] dark:text-white mb-3">
            منظومة متكاملة من الصفر حتى التسوية النهائية
          </h2>
          <p className="text-sm text-[#172C46]/70 dark:text-slate-300 leading-relaxed">
            تربط RUKN WALLET تطبيق المواطن، لوحة الإدارة، حساب الشركة، وشبكة التجار والوكلاء بمحرك مالي وقاعدة بيانات مركزية واحدة.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {[
            {
              num: '01',
              title: 'محافظ متعددة العملات',
              desc: 'أرصدة منفصلة للشيكل والدولار والدينار مع فصل المتاح والمحجوز والمقيد والمعلق.',
              icon: Wallet,
            },
            {
              num: '02',
              title: 'توثيق KYC واستعادة الدخول',
              desc: 'مراجعة مستندات الهوية، OTP عبر SMS بصيغة E.164، ومركز استعادة محمي بالتدقيق.',
              icon: ShieldCheck,
            },
            {
              num: '03',
              title: 'محرك المساعدات والتمويل',
              desc: 'فصل كامل بين أموال الشركة والمساعدات مع سياسات صرف حرة ومقيدة وسلسلة تتبع أصلية.',
              icon: Lock,
            },
            {
              num: '04',
              title: 'شبكة التجار والوكلاء',
              desc: 'سحب نقدي مجاني (0.00 ₪) عبر الوكلاء المعتمدين مع فحص السيولة والتسوية الفورية.',
              icon: Store,
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.num}
                className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold font-mono-tabular text-[#C6A66B]">{item.num}.</span>
                  <Icon className="w-5 h-5 text-[#172C46] dark:text-[#C6A66B]" />
                </div>
                <h3 className="text-base font-bold text-[#172C46] dark:text-white">{item.title}</h3>
                <p className="text-xs text-[#172C46]/70 dark:text-slate-300 leading-relaxed">{item.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* FEE SCHEDULE & CARD SHOWCASE */}
      <section id="fees" className="max-w-7xl mx-auto px-4 md:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-5 rounded-3xl overflow-hidden border border-[#172C46]/10 dark:border-white/10 bg-[#F8F7F3] dark:bg-[#122238]">
            <img
              src="/src/assets/images/rukn_card_showcase_1796218108163.jpg"
              alt="بطاقة الركن الرقمية"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover min-h-[280px]"
            />
          </div>

          <div className="lg:col-span-7 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-3xl p-6 md:p-8 flex flex-col justify-between">
            <div>
              <h2 className="text-xl md:text-2xl font-bold text-[#172C46] dark:text-white mb-2">
                تعرفة التحويل المعتمدة (نمط EXTRA)
              </h2>
              <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mb-5">
                تضاف العمولة فوق مبلغ التحويل ليصل المبلغ كاملاً إلى المستفيد دون أي اقتطاع. المبالغ الأقل من 1 ₪ غير مفعلة.
              </p>

              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-[#172C46]/15 dark:border-white/15 text-xs text-[#172C46]/60 dark:text-slate-400 text-right">
                    <th className="py-2.5">شريحة مبلغ التحويل (ILS)</th>
                    <th className="py-2.5 text-left">العمولة المضافة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#172C46]/10 dark:divide-white/10 font-mono-tabular">
                  {feeTiers.map((row, i) => (
                    <tr key={i}>
                      <td className="py-2.5 font-medium">{row.range}</td>
                      <td className="py-2.5 text-left font-bold text-[#172C46] dark:text-[#C6A66B]">{row.fee}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-5 pt-4 border-t border-[#172C46]/10 dark:border-white/10 text-xs text-[#172C46]/70 dark:text-slate-300 flex flex-wrap justify-between gap-2">
              <span>اشتراك خدمة رسائل SMS الشهري: 5.00 ₪ (بموافقة العميل)</span>
              <span className="font-bold text-emerald-700 dark:text-emerald-400">السحب النقدي عبر الوكلاء: 0.00 ₪</span>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ & WHATSAPP SUPPORT */}
      <section id="support" className="max-w-7xl mx-auto px-4 md:px-6 grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 space-y-3">
          <h2 className="text-2xl font-bold text-[#172C46] dark:text-white mb-4">الأسئلة الشائعة</h2>
          {faqs.map((item, idx) => (
            <div
              key={idx}
              className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl overflow-hidden"
            >
              <button
                onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                className="w-full px-5 py-4 flex items-center justify-between text-right text-sm font-bold text-[#172C46] dark:text-white"
              >
                <span>{item.q}</span>
                <ChevronDown
                  className={`w-4 h-4 text-[#C6A66B] transition-transform ${openFaq === idx ? 'rotate-180' : ''}`}
                />
              </button>
              {openFaq === idx && (
                <div className="px-5 pb-4 text-xs text-[#172C46]/75 dark:text-slate-300 leading-relaxed border-t border-[#172C46]/5 dark:border-white/5 pt-3">
                  {item.a}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="lg:col-span-5 bg-[#172C46] text-white rounded-3xl p-8 flex flex-col justify-between border border-[#C6A66B]/30">
          <div className="space-y-4">
            <h3 className="text-xl font-bold">مركز التواصل والدعم الرسمي</h3>
            <p className="text-sm text-slate-300 leading-relaxed">
              فريق الدعم الفني واستعادة الوصول متاح لمساعدة المواطنين والتجار والوكلاء على مدار الأسبوع.
            </p>
            <div className="p-4 rounded-2xl bg-white/5 border border-white/10 font-mono-tabular">
              <div className="text-xs text-[#C6A66B] mb-1">رقم الواتساب الرسمي المعتمد</div>
              <div className="text-2xl font-bold tracking-wider" dir="ltr">
                0594344675
              </div>
            </div>
          </div>

          <a
            href="https://wa.me/970594344675"
            target="_blank"
            rel="noreferrer"
            className="mt-6 inline-flex items-center justify-center gap-2 w-full py-3.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-sm font-bold hover:bg-[#b59457] transition-colors"
          >
            <MessageCircle className="w-4 h-4" />
            تواصل مباشرة عبر واتساب
          </a>
        </div>
      </section>

      {/* QUIET FOOTER */}
      <footer className="max-w-7xl mx-auto px-4 md:px-6 pt-8 border-t border-[#172C46]/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-4 text-xs text-[#172C46]/65 dark:text-slate-400">
        <div>جميع الحقوق محفوظة © RUKN WALLET 2026 – الركن</div>
        <div className="flex items-center gap-5">
          <button onClick={() => setLegalModal('privacy')} className="hover:text-[#172C46] dark:hover:text-white">
            سياسة الخصوصية
          </button>
          <button onClick={() => setLegalModal('terms')} className="hover:text-[#172C46] dark:hover:text-white">
            الشروط والأحكام
          </button>
          <a href="https://wa.me/970594344675" target="_blank" rel="noreferrer" className="font-mono-tabular">
            WhatsApp: 0594344675
          </a>
        </div>
      </footer>

      {legalModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-lg w-full bg-white dark:bg-[#122238] rounded-2xl p-6 space-y-4 border border-[#172C46]/15 dark:border-white/15">
            <h3 className="text-lg font-bold">
              {legalModal === 'privacy' ? 'سياسة الخصوصية وحماية البيانات' : 'الشروط والأحكام وضوابط الامتثال'}
            </h3>
            <p className="text-xs leading-relaxed text-[#172C46]/80 dark:text-slate-300">
              {legalModal === 'privacy'
                ? 'تعزل منظومة RUKN WALLET 2026 بيانات الهوية الشخصية الحساسة (PII) في مجموعات معزولة ومقيدة الصلاحية، ولا تخزن كلمات المرور أو رموز OTP بصيغة صريحة أبداً.'
                : 'تخضع كافة العمليات المالية والتسويات لقيود دفتر الأستاذ المحاسبي المزدوج وضوابط التوثيق KYC والتراخيص التشغيلية المعتمدة. لا يسمح بتنفيذ التحويلات أو السحوبات قبل اكتمال التوثيق.'}
            </p>
            <button
              onClick={() => setLegalModal(null)}
              className="px-5 py-2 rounded-xl bg-[#172C46] text-white text-xs font-semibold"
            >
              إغلاق
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
