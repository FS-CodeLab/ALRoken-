import React, { useState } from 'react';
import {
  BookOpen,
  Code2,
  Coins,
  Download,
  FileCode2,
  Globe,
  KeyRound,
  Lock,
  Plug,
  Server,
  ShieldCheck,
  Terminal,
  Webhook,
} from 'lucide-react';
import { CURRENCY_METADATA, SUPPORTED_CURRENCIES } from '../lib/ledgerEngine';
import { PremiumButton, PremiumCard, StatusBadge } from './ui/RuknDesignSystem';

type DevTab =
  | 'overview'
  | 'quickstart'
  | 'auth'
  | 'endpoints'
  | 'fx_currencies'
  | 'providers'
  | 'webhooks'
  | 'errors'
  | 'resources';

interface DeveloperPortalViewProps {
  lang: 'ar' | 'en';
  isAdmin?: boolean;
  onBack?: () => void;
  onBackToSite?: () => void;
}

const PORTAL_HOST = import.meta.env.VITE_DEVELOPER_PORTAL_URL || 'https://developers.ruknwallet.com';

export const DeveloperPortalView: React.FC<DeveloperPortalViewProps> = ({
  lang,
  isAdmin = false,
  onBack,
  onBackToSite,
}) => {
  const handleBack = onBack || onBackToSite;
  const [tab, setTab] = useState<DevTab>('overview');
  const [envMode, setEnvMode] = useState<'SANDBOX' | 'PRODUCTION'>('SANDBOX');
  const isAr = lang === 'ar';

  const apiBase =
    envMode === 'SANDBOX'
      ? 'https://sandbox-api.ruknwallet.com/api/v1'
      : 'https://api.ruknwallet.com/api/v1';

  const navItems: Array<{ id: DevTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: isAr ? 'نظرة عامة' : 'Overview', icon: BookOpen },
    { id: 'quickstart', label: isAr ? 'البدء السريع' : 'Quick Start', icon: Terminal },
    { id: 'auth', label: isAr ? 'المصادقة OAuth2 و HMAC' : 'Auth & HMAC', icon: KeyRound },
    { id: 'endpoints', label: isAr ? 'نقاط النهاية API' : 'API Endpoints', icon: Code2 },
    { id: 'fx_currencies', label: isAr ? 'العملات الأربع و FX' : 'Currencies & FX', icon: Coins },
    { id: 'providers', label: isAr ? 'دليل المزودين' : 'Providers Directory', icon: Plug },
    { id: 'webhooks', label: isAr ? 'الويب هوك والأحداث' : 'Webhooks & Events', icon: Webhook },
    { id: 'errors', label: isAr ? 'أكواد الأخطاء' : 'Error Codes', icon: ShieldCheck },
    { id: 'resources', label: isAr ? 'حزمة التكامل والملفات' : 'SDK & Downloads', icon: Download },
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 md:px-6 py-8 space-y-6 animate-rukn-enter">
      {/* Hero Banner */}
      <PremiumCard tone="navy" padding="lg">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="space-y-2 max-w-2xl">
            <div className="flex items-center gap-2 text-xs text-[#C6A66B] font-bold font-mono-tabular" dir="ltr">
              <Globe className="w-4 h-4" />
              <span>{PORTAL_HOST}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white font-tajawal">
              {isAr ? 'بوابة مطوري وشركاء محفظة الركن المالية' : 'RUKN WALLET Developer & Partner Portal'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              {isAr
                ? 'مرجع تقني حي لواجهات برمجة التطبيقات المفتوحة (OpenAPI 3.1)، دليل العملات الأربع (ILS, USD, JOD, EGP)، محرك الصرف 12 زوجاً، توقيعات Webhooks، وبيئات الربط الموثقة للشركاء.'
                : 'Live technical documentation for RUKN OpenAPI 3.1, 4-currency wallets (ILS, USD, JOD, EGP), 12-pair FX engine, signed webhooks, and partner integration guidelines.'}
            </p>
          </div>

          <div className="flex flex-col items-end gap-2.5">
            <div className="inline-flex rounded-xl bg-white/10 p-1 text-xs font-mono-tabular">
              <button
                type="button"
                onClick={() => setEnvMode('SANDBOX')}
                className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                  envMode === 'SANDBOX' ? 'bg-[#C6A66B] text-[#0F1E32]' : 'text-white/80'
                }`}
              >
                SANDBOX
              </button>
              <button
                type="button"
                onClick={() => setEnvMode('PRODUCTION')}
                className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                  envMode === 'PRODUCTION' ? 'bg-emerald-500 text-white' : 'text-white/80'
                }`}
              >
                PRODUCTION
              </button>
            </div>
            <div className="text-[11px] font-mono-tabular text-[#DFC690]" dir="ltr">
              Base URL: {apiBase}
            </div>
            {handleBack && (
              <PremiumButton
                variant="outline"
                size="sm"
                className="!text-white !border-white/25 hover:!bg-white/10"
                onClick={handleBack}
              >
                {isAr ? 'العودة إلى الموقع الرئيسي' : 'Back to Main Site'}
              </PremiumButton>
            )}
          </div>
        </div>
      </PremiumCard>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Sidebar Navigation */}
        <aside className="lg:col-span-3 space-y-2">
          <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-2.5 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-bold transition-colors ${
                    active
                      ? 'bg-[#172C46] text-white'
                      : 'text-[#172C46]/80 dark:text-slate-300 hover:bg-[#F8F7F3] dark:hover:bg-white/5'
                  }`}
                >
                  <Icon className="w-4 h-4 text-[#C6A66B] shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="bg-white dark:bg-[#122238] border border-[#C6A66B]/30 rounded-2xl p-4 space-y-2 text-xs">
            <div className="flex items-center gap-2 font-bold text-[#172C46] dark:text-[#DFC690]">
              <Lock className="w-4 h-4 text-[#C6A66B]" />
              <span>تصنيف الوثائق والصلاحيات</span>
            </div>
            <p className="text-[11px] text-[#172C46]/70 dark:text-slate-300 leading-relaxed">
              توثيق API المفتوح متاح للعامة. أما مفاتيح الإنتاج الفعلي (`Client Secret` / `Webhook Secret` / موافقات الشبكات الشريكة) فتصدر حصرياً عبر لوحة الإدارة للشركاء المعتمدين.
            </p>
            <StatusBadge
              tone={isAdmin ? 'success' : 'warning'}
              label={isAdmin ? 'صلاحية شريك / مدير مفعلة' : 'وثائق عامة (Public Docs)'}
            />
          </div>
        </aside>

        {/* Content Viewport */}
        <main className="lg:col-span-9 space-y-5">
          {tab === 'overview' && (
            <PremiumCard padding="lg" className="space-y-4">
              <h2 className="text-lg font-extrabold">نظرة عامة على معمارية التكامل – RUKN WALLET 2027</h2>
              <p className="text-xs leading-relaxed text-[#172C46]/75 dark:text-slate-300">
                تعمل واجهة RUKN Partner API على دفتر أستاذ مزدوج القيد (Double-Entry Ledger) بوحدات مالية صغرى صحيحة (Minor Units) لضمان عدم وجود أي أخطاء تقريب عشري. تدعم المنصة 4 عملات رسمية (ILS, USD, JOD, EGP)، مفاتيح منع التكرار (`Idempotency-Key`)، وتوثيقاً إلكترونياً متعدد القنوات.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 text-xs">
                <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 space-y-1">
                  <div className="font-mono-tabular font-bold text-[#C6A66B]">4 CURRENCIES</div>
                  <div className="font-bold">ILS · USD · JOD · EGP</div>
                  <div className="text-[#172C46]/65 dark:text-slate-400">مع 12 زوج صرف مركزياً</div>
                </div>
                <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 space-y-1">
                  <div className="font-mono-tabular font-bold text-[#C6A66B]">HMAC-SHA256</div>
                  <div className="font-bold">Signed Webhooks & API</div>
                  <div className="text-[#172C46]/65 dark:text-slate-400">حماية Replay Attack + TLS</div>
                </div>
                <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 space-y-1">
                  <div className="font-mono-tabular font-bold text-[#C6A66B]">IDEMPOTENT</div>
                  <div className="font-bold">Idempotency-Key</div>
                  <div className="text-[#172C46]/65 dark:text-slate-400">منع الازدواجية المحاسبية 100%</div>
                </div>
              </div>
            </PremiumCard>
          )}

          {tab === 'quickstart' && (
            <PremiumCard padding="lg" className="space-y-4">
              <h2 className="text-lg font-extrabold">دليل البدء السريع (5 دقائق)</h2>
              <ol className="list-decimal list-inside space-y-2 text-xs text-[#172C46]/80 dark:text-slate-300">
                <li>الحصول على `partnerId` و `API Key` / `HMAC Secret` من مدير النظام في لوحة الإدارة.</li>
                <li>فحص اتصال الشبكة وقائمة العملات via `GET /api/v1/currencies` و `GET /api/v1/fx/rates`.</li>
                <li>الحصول على رمز وصول OAuth2 أو تمرير ترويسة `X-API-Key` الموقعة.</li>
                <li>طلب تثبيت سعر صرف أو تنفيذ تحويل باستخدام `Idempotency-Key` فريد لكل عملية.</li>
              </ol>
              <pre
                dir="ltr"
                className="p-4 rounded-xl bg-[#091321] text-emerald-300 text-xs font-mono-tabular overflow-x-auto leading-relaxed"
              >{`curl -X GET "${apiBase}/currencies"
curl -X GET "${apiBase}/fx/rates?from=USD&to=EGP"
curl -X POST "${apiBase}/fx/quote" \\
  -H "Content-Type: application/json" \\
  -d '{"fromCurrency":"ILS","toCurrency":"EGP","amountMinor":10000}'`}</pre>
            </PremiumCard>
          )}

          {tab === 'auth' && (
            <PremiumCard padding="lg" className="space-y-4">
              <h2 className="text-lg font-extrabold">المصادقة وتوقيع الطلبات (OAuth2 + HMAC-SHA256)</h2>
              <p className="text-xs text-[#172C46]/75 dark:text-slate-300 leading-relaxed">
                تستخدم بوابة الشركاء (`/api/v1/oauth/token` و `/api/v1/*`) رموز JWT/Bearer قصيرة العمر أو مفاتيح X-API-Key مع توقيع HMAC-SHA256 على نص الطلب وختم زمني `X-Timestamp`.
              </p>
              <pre
                dir="ltr"
                className="p-4 rounded-xl bg-[#091321] text-sky-300 text-xs font-mono-tabular overflow-x-auto leading-relaxed"
              >{`POST /api/v1/oauth/token
Content-Type: application/json

{
  "grant_type": "client_credentials",
  "client_id": "YOUR_PARTNER_CLIENT_ID",
  "client_secret": "YOUR_PARTNER_CLIENT_SECRET"
}`}</pre>
            </PremiumCard>
          )}

          {tab === 'endpoints' && (
            <PremiumCard padding="lg" className="space-y-4">
              <h2 className="text-lg font-extrabold">نقاط النهاية الرسمية الحقيقية (Live Implemented Endpoints)</h2>
              <div className="space-y-2 text-xs font-mono-tabular" dir="ltr">
                {[
                  { m: 'GET', p: '/api/v1/currencies', d: 'List 4 supported currencies (ILS, USD, JOD, EGP) & decimals' },
                  { m: 'GET', p: '/api/v1/fx/rates', d: 'Live 12-pair buy/sell/marketRef rates & spreads' },
                  { m: 'POST', p: '/api/v1/fx/quote', d: 'Create time-locked FX quote (90s TTL)' },
                  { m: 'POST', p: '/api/v1/fx/convert', d: 'Consume locked FX quote (Auth Bearer required)' },
                  { m: 'GET', p: '/api/v1/providers', d: 'Searchable multi-country providers directory' },
                  { m: 'POST', p: '/api/v1/accounts/validate-phone', d: 'Validate PS (+970/+972) or EG (+20) mobile & carrier' },
                  { m: 'POST', p: '/api/v1/fees/calculate', d: 'Authoritative server-side fee calculation' },
                  { m: 'POST', p: '/api/v1/deposits', d: 'Submit multi-currency wallet deposit order' },
                  { m: 'GET', p: '/api/v1/partner/balance', d: 'Partner treasury balances across ILS, USD, JOD, EGP' },
                  { m: 'POST', p: '/api/v1/transfers', d: 'Partner server-to-server transfer with Idempotency-Key' },
                  { m: 'POST', p: '/api/v1/payment-requests', d: 'Create QR payment request / merchant invoice' },
                ].map((ep) => (
                  <div
                    key={ep.p}
                    className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                          ep.m === 'GET' ? 'bg-emerald-600 text-white' : 'bg-[#172C46] text-[#DFC690]'
                        }`}
                      >
                        {ep.m}
                      </span>
                      <span className="font-bold text-[#172C46] dark:text-white">{ep.p}</span>
                    </div>
                    <span className="font-sans text-[11px] text-[#172C46]/70 dark:text-slate-300">{ep.d}</span>
                  </div>
                ))}
              </div>
            </PremiumCard>
          )}

          {tab === 'fx_currencies' && (
            <PremiumCard padding="lg" className="space-y-4">
              <h2 className="text-lg font-extrabold">العملات المعتمدة ومواصفات الوحدات الصغرى</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                {SUPPORTED_CURRENCIES.map((code) => {
                  const m = CURRENCY_METADATA[code];
                  return (
                    <div
                      key={code}
                      className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 space-y-1"
                    >
                      <div className="flex items-center justify-between font-mono-tabular font-bold">
                        <span className="text-[#C6A66B]">{code}</span>
                        <span>{m.symbol}</span>
                      </div>
                      <div className="font-bold">{m.nameAr} / {m.nameEn}</div>
                      <div className="text-[#172C46]/65 dark:text-slate-400 font-mono-tabular">
                        Minor unit: {m.minorUnitEn} · Precision: {m.decimals} decimals (x{Math.pow(10, m.decimals)})
                      </div>
                    </div>
                  );
                })}
              </div>
            </PremiumCard>
          )}

          {tab === 'providers' && (
            <PremiumCard padding="lg" className="space-y-4">
              <h2 className="text-lg font-extrabold">دليل مزودي الدفع والشبكات (Palestine & Egypt)</h2>
              <p className="text-xs text-[#172C46]/75 dark:text-slate-300 leading-relaxed">
                يدعم الدليل المركزي (`/api/v1/providers`) مزودي فلسطين (RUKN, PalPay, Jawwal Pay, Maalchat IPS, TweetSMS, البنوك المحلية) وبوابات مصر بما فيها جاهزية **Vodafone Cash Egypt Connect** بالحالة الصادقة `PENDING_APPROVAL` لحين توقيع الاتفاقية التجارية واستلام وثائق الإنتاج الرسمية.
              </p>
              <pre
                dir="ltr"
                className="p-4 rounded-xl bg-[#091321] text-amber-200 text-xs font-mono-tabular overflow-x-auto"
              >{`GET /api/v1/providers?country=EG&currency=EGP
-> Returns Vodafone Cash Egypt (PENDING_APPROVAL), Orange Cash, Etisalat Cash, WE Pay`}</pre>
            </PremiumCard>
          )}

          {tab === 'webhooks' && (
            <PremiumCard padding="lg" className="space-y-4">
              <h2 className="text-lg font-extrabold">الويب هوك وإشعارات الأحداث (Webhooks & Signatures)</h2>
              <p className="text-xs text-[#172C46]/75 dark:text-slate-300 leading-relaxed">
                تُرسل إشعارات `transfer.settled`, `fx.converted`, `deposit.approved`, و `ips.status_changed` مع ترويسة `X-RUKN-Signature` المحسوبة بـ HMAC-SHA256.
              </p>
              <pre
                dir="ltr"
                className="p-4 rounded-xl bg-[#091321] text-emerald-300 text-xs font-mono-tabular overflow-x-auto"
              >{`{
  "eventId": "evt_2026_9941",
  "eventType": "fx.converted",
  "referenceNumber": "FX-849201",
  "currency": "EGP",
  "amountMinor": 13819,
  "status": "COMPLETED",
  "timestampIso": "2026-12-12T10:30:00.000Z"
}`}</pre>
            </PremiumCard>
          )}

          {tab === 'errors' && (
            <PremiumCard padding="lg" className="space-y-3">
              <h2 className="text-lg font-extrabold">مرجع أكواد الأخطاء الموحدة</h2>
              <div className="space-y-2 text-xs font-mono-tabular" dir="ltr">
                {[
                  ['MISSING_CREDENTIALS', '400/503', 'Provider API keys or endpoints are not configured yet'],
                  ['PENDING_APPROVAL', '403', 'Partner commercial onboarding & certification pending (e.g. Vodafone Cash EG)'],
                  ['INSUFFICIENT_FUNDS', '422', 'Available personal or aid balance cannot cover amount + fee'],
                  ['QUOTE_EXPIRED', '410', 'Time-locked FX quote exceeded its TTL and must be refreshed'],
                  ['DUPLICATE_IDEMPOTENCY', '409', 'Request matches an already processed idempotency key'],
                  ['BIOMETRIC_INVALID', '401', 'WebAuthn challenge expired or ECDSA/RS256 assertion invalid'],
                ].map(([code, status, msg]) => (
                  <div
                    key={code}
                    className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] flex flex-wrap justify-between gap-2"
                  >
                    <span className="font-bold text-red-600 dark:text-red-400">{code} (HTTP {status})</span>
                    <span className="font-sans text-[#172C46]/75 dark:text-slate-300">{msg}</span>
                  </div>
                ))}
              </div>
            </PremiumCard>
          )}

          {tab === 'resources' && (
            <PremiumCard padding="lg" className="space-y-4">
              <h2 className="text-lg font-extrabold flex items-center gap-2">
                <FileCode2 className="w-5 h-5 text-[#C6A66B]" />
                ملفات OpenAPI و Postman وحزمة التكامل الشاملة
              </h2>
              <p className="text-xs text-[#172C46]/75 dark:text-slate-300 leading-relaxed">
                يمكن للشركاء تحميل الحزمة المؤسسية الكاملة التي تضم 18 ملف PDF ثنائي اللغة (AR/EN)، مواصفة OpenAPI 3.1، مجموعة Postman، وملفات البيئة غير الحساسة.
              </p>
              <div className="flex flex-wrap gap-3">
                <a
                  href="/downloads/RUKN_WALLET_PARTNER_INTEGRATION_PACKAGE.zip"
                  download
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c]"
                >
                  <Download className="w-4 h-4 text-[#C6A66B]" />
                  تحميل حزمة الشركاء الكاملة (.ZIP — 18 PDFs + OpenAPI + Postman)
                </a>
                <span className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/15 dark:border-white/15 text-xs font-mono-tabular">
                  <Server className="w-4 h-4 text-[#C6A66B]" />
                  OpenAPI 3.1 · 24 Docs · Bilingual AR/EN
                </span>
              </div>
            </PremiumCard>
          )}
        </main>
      </div>
    </div>
  );
};
