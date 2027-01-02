import React, { useState } from 'react';
import {
  BookOpen,
  Download,
  ExternalLink,
  FileArchive,
  FileCode2,
  FileText,
  FolderOpen,
  ShieldCheck,
} from 'lucide-react';

interface PartnerDocsDownloadHubProps {
  onOpenDeveloperPortal?: () => void;
}

const DOC_FILES_24 = [
  '01_PROJECT_OVERVIEW_AR.md',
  '02_ARCHITECTURE_AR.md',
  '03_DATABASE_SCHEMA_AR.md',
  '04_LEDGER_AND_DOUBLE_ENTRY_AR.md',
  '05_CURRENCIES_AND_FX_ENGINE_AR.md',
  '06_WALLETS_AND_TRANSFERS_AR.md',
  '07_QR_AND_MERCHANT_PAYMENTS_AR.md',
  '08_DEPOSITS_AND_WITHDRAWALS_AR.md',
  '09_PROVIDERS_AND_VAULT_AR.md',
  '10_VODAFONE_CASH_EGYPT_AR.md',
  '11_MAALCHAT_IPS_INTEGRATION_AR.md',
  '12_PALPAY_INTEGRATION_AR.md',
  '13_JAWWAL_PAY_INTEGRATION_AR.md',
  '14_SMS_AND_OTP_AR.md',
  '15_BIOMETRICS_AND_SECURITY_AR.md',
  '16_ADMIN_OPERATIONS_GUIDE_AR.md',
  '17_PARTNER_API_GUIDE_AR.md',
  '18_OPENAPI_SPECIFICATION.yaml',
  '19_POSTMAN_COLLECTION.json',
  '20_ENVIRONMENT_SETUP_AR.md',
  '21_TESTING_AND_QA_AR.md',
  '22_DEPLOYMENT_GUIDE_AR.md',
  '23_APK_RELEASE_GUIDE_AR.md',
  '24_PROVIDER_ONBOARDING_AR.md',
];

const PARTNER_PDF_GROUPS: Array<{ folder: string; titleAr: string; files: string[] }> = [
  {
    folder: '01_GENERAL_DOCUMENTATION',
    titleAr: 'التوثيق العام والمعمارية',
    files: [
      '01_RUKN_EXECUTIVE_OVERVIEW_AR_EN.pdf',
      '02_SYSTEM_ARCHITECTURE_AR_EN.pdf',
      '03_INTEGRATION_GOVERNANCE_AR_EN.pdf',
    ],
  },
  {
    folder: '02_AUTHENTICATION_AND_SECURITY',
    titleAr: 'المصادقة والأمان والبيومتري',
    files: [
      '04_OAUTH2_AUTHENTICATION_GUIDE_AR_EN.pdf',
      '05_SECURITY_AND_SIGNATURES_AR_EN.pdf',
      '06_BIOMETRIC_AND_OTP_FLOWS_AR_EN.pdf',
    ],
  },
  {
    folder: '03_WALLET_AND_TRANSFERS_API',
    titleAr: 'واجهات المحافظ والتحويلات و QR',
    files: [
      '07_WALLETS_AND_CURRENCIES_API_AR_EN.pdf',
      '08_TRANSFERS_AND_BENEFICIARY_VERIFICATION_API_AR_EN.pdf',
      '09_QR_MERCHANT_PAYMENTS_API_AR_EN.pdf',
    ],
  },
  {
    folder: '04_FX_AND_PROVIDERS',
    titleAr: 'صرف العملات ودليل المزودين',
    files: [
      '10_FX_CURRENCY_EXCHANGE_API_AR_EN.pdf',
      '11_PROVIDERS_INTEGRATION_GUIDE_AR_EN.pdf',
      '12_VODAFONE_CASH_EGYPT_READINESS_AR_EN.pdf',
    ],
  },
  {
    folder: '05_WEBHOOKS_AND_LEDGER',
    titleAr: 'الويب هوك والدفتر المحاسبي والأخطاء',
    files: [
      '13_WEBHOOKS_EVENTS_GUIDE_AR_EN.pdf',
      '14_DOUBLE_ENTRY_LEDGER_AND_FEES_AR_EN.pdf',
      '15_ERROR_CODES_AND_TROUBLESHOOTING_AR_EN.pdf',
    ],
  },
  {
    folder: '06_SANDBOX_AND_PRODUCTION',
    titleAr: 'الاختبار Sandbox والإطلاق Production',
    files: [
      '16_SANDBOX_TESTING_GUIDE_AR_EN.pdf',
      '17_PRODUCTION_GO_LIVE_CHECKLIST_AR_EN.pdf',
      '18_SLA_SUPPORT_AND_ESCALATION_AR_EN.pdf',
    ],
  },
];

export const PartnerDocsDownloadHub: React.FC<PartnerDocsDownloadHubProps> = ({
  onOpenDeveloperPortal,
}) => {
  const [filterText, setFilterText] = useState('');

  const filteredDocs = DOC_FILES_24.filter((d) =>
    d.toLowerCase().includes(filterText.trim().toLowerCase())
  );

  return (
    <div className="space-y-6 animate-rukn-enter">
      {/* Hero Banner */}
      <div className="bg-gradient-to-br from-[#172C46] via-[#13253c] to-[#0F1E32] text-white rounded-2xl p-6 border border-[#C6A66B]/30 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="text-xs font-bold text-[#C6A66B] flex items-center gap-1.5">
              <BookOpen className="w-4 h-4" />
              <span>DEVELOPER & PARTNER DOCUMENTATION CENTER</span>
            </div>
            <h2 className="text-xl font-extrabold">مركز وثائق الشركاء وحزمة التكامل المؤسسية (18 PDFs + OpenAPI)</h2>
            <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
              حزمة تكامل متكاملة جاهزة للتسليم للمصارف وشركات الدفع والمطورين الشركاء: 18 ملف PDF ثنائي اللغة (عربي / إنجليزي)، 24 وثيقة تقنية داخل <code>/docs</code>، مواصفة <code>RUKN_OPENAPI.yaml</code>، ومجموعات Postman.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href="/downloads/RUKN_WALLET_PARTNER_INTEGRATION_PACKAGE.zip"
              download
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#C6A66B] text-[#091321] text-xs font-extrabold hover:bg-[#d5b97f]"
            >
              <FileArchive className="w-4 h-4" />
              تحميل الحزمة الكاملة (.ZIP)
            </a>
            {onOpenDeveloperPortal && (
              <button
                type="button"
                onClick={onOpenDeveloperPortal}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-white/25 text-white text-xs font-bold hover:bg-white/10"
              >
                <ExternalLink className="w-3.5 h-3.5 text-[#C6A66B]" />
                فتح بوابة المطورين الحية
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-white/10 text-xs font-mono-tabular">
          <div className="p-3 rounded-xl bg-white/8">
            <div className="text-[#DFC690] font-bold">18 Bilingual PDFs</div>
            <div className="text-white/75 font-sans">AR/EN منسقة بخط Noto Arabic</div>
          </div>
          <div className="p-3 rounded-xl bg-white/8">
            <div className="text-[#DFC690] font-bold">24 Docs</div>
            <div className="text-white/75 font-sans">في مجلد /docs/</div>
          </div>
          <div className="p-3 rounded-xl bg-white/8">
            <div className="text-[#DFC690] font-bold">OpenAPI 3.1</div>
            <div className="text-white/75 font-sans">RUKN_OPENAPI.yaml</div>
          </div>
          <div className="p-3 rounded-xl bg-white/8">
            <div className="text-[#DFC690] font-bold">Postman + Envs</div>
            <div className="text-white/75 font-sans">Sandbox & Production</div>
          </div>
        </div>
      </div>

      {/* 18 Bilingual Partner PDFs Grouped by Directory */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-extrabold flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#C6A66B]" />
            وثائق حزمة الشركاء الرسمية (18 Bilingual PDFs)
          </h3>
          <a
            href="/downloads/RUKN_WALLET_PARTNER_INTEGRATION_PACKAGE.zip"
            download
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#C6A66B] hover:underline"
          >
            <Download className="w-3.5 h-3.5" />
            RUKN_WALLET_PARTNER_INTEGRATION_PACKAGE.zip
          </a>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
          {PARTNER_PDF_GROUPS.map((grp) => (
            <div
              key={grp.folder}
              className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 space-y-2.5"
            >
              <div className="flex items-center gap-2 font-bold text-[#172C46] dark:text-[#DFC690]">
                <FolderOpen className="w-4 h-4 text-[#C6A66B] shrink-0" />
                <span>{grp.titleAr}</span>
              </div>
              <div className="text-[10px] font-mono-tabular text-[#172C46]/55 dark:text-slate-400" dir="ltr">
                /RUKN_PARTNER_INTEGRATION/{grp.folder}/
              </div>
              <ul className="space-y-1.5 font-mono-tabular text-[11px]" dir="ltr">
                {grp.files.map((f) => (
                  <li key={f} className="flex items-center gap-1.5 text-[#172C46] dark:text-slate-200 truncate">
                    <ShieldCheck className="w-3 h-3 text-emerald-600 shrink-0" />
                    <span className="truncate">{f}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>

      {/* 24 Internal Repository Docs Index */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-extrabold flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-[#C6A66B]" />
            فهرس الوثائق المعمارية والهندسية ({filteredDocs.length} / 24 ملفاً في /docs)
          </h3>
          <input
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="تصفية الوثائق..."
            className="px-3 py-1.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs font-mono-tabular" dir="ltr">
          {filteredDocs.map((filename) => (
            <div
              key={filename}
              className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 flex items-center justify-between gap-2"
            >
              <span className="truncate font-semibold">{filename}</span>
              <span className="text-[10px] text-[#C6A66B] font-bold shrink-0">INCLUDED</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
