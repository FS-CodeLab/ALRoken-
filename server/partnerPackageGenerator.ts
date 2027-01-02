import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { CURRENCY_METADATA, SUPPORTED_CURRENCIES } from '../src/lib/ledgerEngine.ts';
import { listFxPairs } from './fxEngine.ts';
import { generateInstitutionalBilingualPdf, type PdfSectionBlock } from './pdfArabicShaper.ts';
import { listProvidersDirectory } from './providersDirectory.ts';

const ROOT_DIR = path.resolve(process.cwd());
const DOCS_DIR = path.join(ROOT_DIR, 'docs');
const PARTNER_DIR = path.join(ROOT_DIR, 'RUKN_PARTNER_INTEGRATION');
const PUBLIC_DOWNLOADS_DIR = path.join(ROOT_DIR, 'public', 'downloads');

const EFFECTIVE_DATE = '2027-01-15';
const PLATFORM_VERSION = 'RUKN WALLET v2027.1.0';

function buildOpenApiObject() {
  return {
    openapi: '3.1.0',
    info: {
      title: 'RUKN WALLET Enterprise Partner & Financial Platform API',
      version: '2027.1.0',
      description:
        'Multi-currency double-entry digital wallet, 12-pair FX engine, PS/EG provider directory, WebAuthn biometrics, deposits, and IPS APIs.',
      contact: {
        name: 'RUKN WALLET Partner Engineering',
        url: 'https://developers.ruknwallet.com',
        email: 'partners@ruknwallet.com',
      },
    },
    servers: [
      { url: 'https://sandbox-api.ruknwallet.com', description: 'Sandbox Environment' },
      { url: 'https://api.ruknwallet.com', description: 'Production Environment' },
      { url: 'http://localhost:3000', description: 'Local Development Server' },
    ],
    components: {
      securitySchemes: {
        OAuth2Bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT/Opaque' },
        FirebaseBearer: { type: 'http', scheme: 'bearer', bearerFormat: 'Firebase ID Token' },
      },
    },
    paths: {
      '/api/v1/health': {
        get: {
          summary: 'Partner API Health Check',
          responses: { '200': { description: 'Healthy status with supported currencies' } },
        },
      },
      '/api/v1/oauth/token': {
        post: {
          summary: 'Issue OAuth 2.0 Client Credentials Bearer Token',
          responses: { '200': { description: 'Bearer access token issued' } },
        },
      },
      '/api/v1/currencies': {
        get: {
          summary: 'List all 4 official wallet currencies (ILS, USD, JOD, EGP)',
          responses: { '200': { description: 'Currency catalog with minor scale precision' } },
        },
      },
      '/api/v1/fx/rates': {
        get: {
          summary: 'List all 12 dynamic FX pairs across ILS, USD, JOD, EGP',
          responses: { '200': { description: 'Current FX pairs with buy/sell/market reference' } },
        },
      },
      '/api/v1/fx/quote': {
        post: {
          summary: 'Create time-locked (90s) FX conversion quote',
          security: [{ FirebaseBearer: [] }],
          responses: { '200': { description: 'Time-locked quote created' } },
        },
      },
      '/api/v1/fx/execute': {
        post: {
          summary: 'Mark time-locked FX quote executed & return ledger execution ID',
          security: [{ FirebaseBearer: [] }],
          responses: { '200': { description: 'FX execution confirmed' } },
        },
      },
      '/api/v1/providers': {
        get: {
          summary: 'List registered PS, EG & INTL providers with honest readiness states',
          responses: { '200': { description: 'Provider directory (secrets omitted)' } },
        },
      },
      '/api/v1/accounts/validate-phone': {
        post: {
          summary: 'Validate Palestine (+970/+972) or Egypt (+20) mobile number & carrier',
          responses: { '200': { description: 'Validation result & telecom detection' } },
        },
      },
      '/api/v1/fees/calculate': {
        get: {
          summary: 'Calculate authoritative server fee rule for operation & currency',
          responses: { '200': { description: 'Fee calculation breakdown in minor units' } },
        },
      },
      '/api/v1/deposits': {
        get: {
          summary: 'List citizen deposit orders',
          security: [{ FirebaseBearer: [] }],
          responses: { '200': { description: 'Deposit list' } },
        },
        post: {
          summary: 'Submit official multi-currency deposit request (ILS/USD/JOD/EGP)',
          security: [{ FirebaseBearer: [] }],
          responses: { '201': { description: 'Deposit request recorded for verification' } },
        },
      },
      '/api/v1/digital-cards': {
        get: {
          summary: 'List experimental masked virtual wallet card references (non-PAN)',
          security: [{ FirebaseBearer: [] }],
          responses: { '200': { description: 'Virtual masked card list' } },
        },
        post: {
          summary: 'Issue experimental masked digital card linked to currency wallet',
          security: [{ FirebaseBearer: [] }],
          responses: { '201': { description: 'Masked virtual reference issued' } },
        },
      },
      '/api/v1/partner/balance': {
        get: {
          summary: 'Get partner treasury balances across ILS, USD, JOD, EGP',
          security: [{ OAuth2Bearer: [] }],
          responses: { '200': { description: 'Balances in minor units' } },
        },
      },
      '/api/v1/transfers': {
        post: {
          summary: 'Execute idempotent partner-to-citizen transfer',
          security: [{ OAuth2Bearer: [] }],
          responses: { '200': { description: 'Transfer posted' } },
        },
      },
      '/api/v1/payment-requests': {
        post: {
          summary: 'Create merchant QR/checkout payment request',
          security: [{ OAuth2Bearer: [] }],
          responses: { '201': { description: 'Payment request created' } },
        },
      },
      '/api/biometric/register/challenge': {
        post: {
          summary: 'Start WebAuthn FIDO2 biometric credential enrollment',
          security: [{ FirebaseBearer: [] }],
          responses: { '200': { description: 'WebAuthn challenge returned' } },
        },
      },
      '/api/biometric/auth/verify': {
        post: {
          summary: 'Verify ECDSA P-256 WebAuthn biometric assertion',
          security: [{ FirebaseBearer: [] }],
          responses: { '200': { description: 'Signed biometric token issued' } },
        },
      },
    },
  };
}

function buildPostmanCollection() {
  const baseItems = [
    { name: 'Health Check', method: 'GET', path: '/api/v1/health' },
    { name: 'OAuth 2.0 Token', method: 'POST', path: '/api/v1/oauth/token' },
    { name: 'List 4 Currencies', method: 'GET', path: '/api/v1/currencies' },
    { name: 'List 12 FX Pairs', method: 'GET', path: '/api/v1/fx/rates' },
    {
      name: 'Create FX Quote (90s lock)',
      method: 'POST',
      path: '/api/v1/fx/quote',
      body: { fromCurrency: 'USD', toCurrency: 'EGP', amountMinor: 10000 },
    },
    { name: 'Providers Directory (Egypt)', method: 'GET', path: '/api/v1/providers?country=EG' },
    {
      name: 'Validate Palestine/Egypt Mobile',
      method: 'POST',
      path: '/api/v1/accounts/validate-phone',
      body: { phone: '01012345678', countryCode: 'EG' },
    },
    { name: 'Calculate Fee', method: 'GET', path: '/api/v1/fees/calculate?operation=P2P_TRANSFER&currency=EGP&amountMinor=10000' },
    { name: 'Partner Balance (4 Currencies)', method: 'GET', path: '/api/v1/partner/balance' },
    {
      name: 'Execute Partner Transfer',
      method: 'POST',
      path: '/api/v1/transfers',
      body: {
        recipientAccount: 'RKN-100001',
        currency: 'EGP',
        amountMinor: 5000,
        reference: 'ORDER-2027-001',
      },
    },
  ];

  return {
    info: {
      _postman_id: '7d1f6f9d-2027-4e00-9f1a-ruknwallet2027',
      name: 'RUKN WALLET Enterprise API v2027.1',
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    item: baseItems.map((it) => ({
      name: it.name,
      request: {
        method: it.method,
        header: [
          { key: 'Content-Type', value: 'application/json' },
          { key: 'Authorization', value: 'Bearer {{access_token}}' },
          { key: 'Idempotency-Key', value: '{{$guid}}' },
        ],
        url: {
          raw: `{{base_url}}${it.path}`,
          host: ['{{base_url}}'],
          path: it.path.split('?')[0].replace(/^\//, '').split('/'),
        },
        ...(it.body
          ? { body: { mode: 'raw', raw: JSON.stringify(it.body, null, 2) } }
          : {}),
      },
    })),
  };
}

async function generate24DocsMarkdown(openApiYaml: string, postmanJson: string): Promise<void> {
  await fs.promises.mkdir(DOCS_DIR, { recursive: true });

  const docsSpec: Array<{ filename: string; content: string }> = [
    {
      filename: '01_PROJECT_OVERVIEW_AR.md',
      content: `# 01 — نظرة عامة على منصة RUKN WALLET 2027\n\nمنظومة **RUKN WALLET – محفظة الركن المالية** هي منصة تكنولوجيا مالية رقمية متكاملة تدعم السوقين الفلسطيني والمصري عبر 4 عملات رسمية (**ILS, USD, JOD, EGP**)، مع دفتر أستاذ مزدوج القيد (Double-Entry Ledger)، محرك صرف 12 زوجاً، مصادقة بيومترية WebAuthn FIDO2، ومسح وتوليد رموز QR بمعيار ISO-18004.\n\n## المرتكزات التشغيلية\n- فصل كامل بين حساب المواطن، حساب الشركة، وأرصدة المساعدات.\n- تعدد العملات بدقة وحدات صغرى (Minor Units): خانتان لـ ILS/USD/EGP و3 خانات لـ JOD.\n- التوثيق الكامل لواجهات الشركاء في \`RUKN_PARTNER_INTEGRATION/\`.\n`,
    },
    {
      filename: '02_ARCHITECTURE_AR.md',
      content: `# 02 — المعمارية الهندسية للمنصة (System Architecture)\n\n## الطبقات الأساسية\n1. **واجهة الويب والتطبيق الهجين**: React 19 + TypeScript + Tailwind CSS + Capacitor Android.\n2. **الطبقة الخادمة (Node.js / Express)**: \`server.ts\` يدمج \`enterpriseRouter\`, \`ipsRouter\`, \`ruknPartnerApi\`, \`fxEngine\`, \`providersDirectory\`, \`biometricAuth\`, \`digitalCardsDeposits\`.\n3. **قاعدة البيانات والمصادقة**: Firebase Auth + Firestore مع قواعد أمان صارمة في \`firestore.rules\`.\n4. **خزنة الأسرار المشفرة**: تشفير AES-256-GCM في \`server/securityEngine.ts\` دون إرجاع أي أسرار للواجهة.\n`,
    },
    {
      filename: '03_DATABASE_SCHEMA_AR.md',
      content: `# 03 — هيكل قاعدة البيانات (Firestore & Blueprint Schema)\n\nراجع ملف \`firebase-blueprint.json\` للاطلاع على المخطط المعتمد:\n- \`users/{uid}\` و \`users/{uid}/private/profile\` (عزل بيانات PII)\n- \`wallets/{walletId}\` بصيغة \`{uid}_ILS\`, \`{uid}_USD\`, \`{uid}_JOD\`, \`{uid}_EGP\`\n- \`transactions/{txId}\` و \`ledger_entries/{entryId}\`\n- \`fx_rates/{pairId}\` و \`fx_quotes/{quoteId}\`\n- \`biometric_devices/{credentialId}\`, \`digital_cards/{cardId}\`, \`deposits/{depositId}\`, \`fee_rules/{ruleId}\`\n`,
    },
    {
      filename: '04_LEDGER_AND_DOUBLE_ENTRY_AR.md',
      content: `# 04 — دفتر الأستاذ المزدوج القيد (Double-Entry Ledger)\n\nتُنفذ كافة الحركات المالية عبر \`src/lib/ledgerEngine.ts\` داخل معاملات Firestore الذرية (\`runTransaction\`):\n- كل حركة تُسجل بقيدين متوازنين (\`DEBIT\` و \`CREDIT\`) بنفس العملة وبوحدات صغرى صحيحة.\n- يتحقق \`verifyLedgerDoubleEntryBalance()\` من تساوي مجموع المدين والدائن لكل عملة من العملات الأربع (\`ILS\`, \`USD\`, \`JOD\`, \`EGP\`).\n`,
    },
    {
      filename: '05_CURRENCIES_AND_FX_ENGINE_AR.md',
      content: `# 05 — العملات الأربع ومحرك الصرف 12 زوجاً (FX Engine)\n\n| العملة | الرمز | الخانات العشرية | الوحدة الصغرى |\n|---|---|---|---|\n| ILS | ₪ | 2 | أغورة (x100) |\n| USD | $ | 2 | سنت (x100) |\n| JOD | د.أ | 3 | فلس (x1000) |\n| EGP | ج.م | 2 | قرش (x100) |\n\n## مسارات الخادم (\`server/fxEngine.ts\`)\n- \`GET /api/v1/currencies\`\n- \`GET /api/v1/fx/rates\`\n- \`POST /api/v1/fx/quote\` (تثبيت وقتي 90 ثانية)\n- \`POST /api/v1/fx/execute\` + \`executeFxConversion()\` في Firestore\n- \`GET /api/admin/fx/pairs\` و \`PUT /api/admin/fx/pairs/:pairId\`\n`,
    },
    {
      filename: '06_WALLETS_AND_TRANSFERS_AR.md',
      content: `# 06 — المحافظ والتحويلات الفورية P2P & IPS\n\n- إنشاء تلقائي لمحافظ \`ILS, USD, JOD, EGP\` عبر \`ensureCitizenFourCurrencyWallets()\`.\n- شرائح رسوم \`EXTRA\` تُضاف فوق المبلغ ليصل الصافي كاملاً للمستفيد.\n- التحويل الفوري الخارجي عبر \`/api/ips/*\` و \`IpsTransferPage.tsx\` مع مسح QR بالكاميرا.\n`,
    },
    {
      filename: '07_QR_AND_MERCHANT_PAYMENTS_AR.md',
      content: `# 07 — الدفع عبر QR بالكاميرا وشبكة التجار\n\n- توليد مصفوفة QR مطابقة لمعيار ISO-18004 عبر مكتبة \`qrcode\` في \`src/components/QrMatrix.tsx\`.\n- مسح حي بالكاميرا الخلفية/الأمامية أو من صورة عبر \`jsQR\` في \`src/components/QrCameraScannerModal.tsx\`.\n- محلل الحمولات \`parseScannedQrPayload()\` يدعم: \`RUKN:<acc>:<wlt>\`، \`RUKN:MERCHANT:...\`, \`RUKN:PAY:...\`, \`RUKN:IPS:...\`, JSON.\n`,
    },
    {
      filename: '08_DEPOSITS_AND_WITHDRAWALS_AR.md',
      content: `# 08 — طلبات الإيداع والسحب النقدي المجاني\n\n- طلبات الإيداع متعددة العملات: \`GET/POST /api/v1/deposits\` والمراجعة الإدارية \`POST /api/admin/deposits/:depositId/review\`.\n- السحب النقدي عبر الوكلاء المعتمدين برسوم \`0.00\` على المواطن مع كود سحب مؤقت.\n`,
    },
    {
      filename: '09_PROVIDERS_AND_VAULT_AR.md',
      content: `# 09 — دليل المزودين وخزنة الأسرار المشفرة AES-256-GCM\n\n- قائمة المزودين العامة: \`GET /api/v1/providers\` (تدعم التصفية حسب الدولة \`PS\` / \`EG\` / \`INTL\` والعملة).\n- خزنة الأسرار ذات 15 حقلاً (\`BASE_URL\`, \`API_KEY\`, \`ACCESS_TOKEN\`, \`SECRET_KEY\`, \`CLIENT_ID\`, \`CLIENT_SECRET\`, \`CHANNEL_SOURCE\`, \`DEVICE_UDID\`, \`MERCHANT_ID\`, \`WEBHOOK_SECRET\`, \`HMAC_SECRET\`, \`CERTIFICATE\`, \`PUBLIC_KEY\`, \`PRIVATE_KEY\`).\n- مسارات الإدارة: \`GET /api/admin/providers\`, \`POST /api/admin/providers\`, \`PUT /api/admin/providers/:id/secrets\`.\n`,
    },
    {
      filename: '10_VODAFONE_CASH_EGYPT_AR.md',
      content: `# 10 — جاهزية فودافون كاش مصر (Vodafone Cash Egypt Connect)\n\n**الحالة الحالية الموثقة:** \`PENDING_APPROVAL\`\n\n- تم تجهيز البنية الهيكلية وحقول الخزنة المطلوبة (\`VODAFONE_CASH_EG_MERCHANT_ID\`, \`VODAFONE_CASH_EG_API_KEY\`, \`VODAFONE_CASH_EG_WEBHOOK_SECRET\`) وحسابات الجنيه المصري \`EGP\`.\n- **ضبط الصدق التشغيلي:** لا توجد بيانات اعتماد أو مسارات إنتاجية مفتوحة بعد، ولا يُسمح بأي تفعيل وهمي قبل توقيع الاتفاقية الرسمية واستلام وثائق الإنتاج.\n`,
    },
    {
      filename: '11_MAALCHAT_IPS_INTEGRATION_AR.md',
      content: `# 11 — تكامل Maalchat IPS v1.1\n\n- منفذ عبر \`src/modules/maalchat-ips/\` و \`src/modules/ips/\`.\n- يستخدم RSA encryption عند ضبط المفتاح العام الرسمي، ويلتزم بحالة \`MISSING_CREDENTIALS\` عند غياب \`API_KEY\` أو مسارات الإنتاج.\n`,
    },
    {
      filename: '12_PALPAY_INTEGRATION_AR.md',
      content: `# 12 — تكامل بوابة PalPay Wallet\n\n- منفذ عبر \`server/palpayEngine.ts\` ومسارات \`/api/palpay/verify-beneficiary\`, \`/api/palpay/pre-transfer\`, \`/api/palpay/confirm-transfer\`, \`/api/palpay/check-status\`.\n- يدعم عمليتي \`PAY_TO_FRIEND\` و \`DIRECT_TRANSFER\` وفق سياسات المصادقة المحمية على الخادم.\n`,
    },
    {
      filename: '13_JAWWAL_PAY_INTEGRATION_AR.md',
      content: `# 13 — تكامل بوابة Jawwal Pay MPAY\n\n- يدعم التحقق من المستفيد، الدفع عبر Acceptance iFrame، وحفظ مفاتيح التكامل في خزنة AES-256-GCM عبر لوحة الإدارة.\n`,
    },
    {
      filename: '14_SMS_AND_OTP_AR.md',
      content: `# 14 — رسائل SMS والتحقق OTP (فلسطين ومصر)\n\n- تطبيع وتحقق E.164 لأرقام فلسطين (\`+970\` / \`+972\`) ومصر (\`+20\`) عبر \`src/lib/onboardingValidation.ts\` و \`POST /api/v1/accounts/validate-phone\`.\n- إرسال عبر مزود TweetSMS الرسمي المربوط بـ \`/api/admin/sms/*\` ومركز قوالب الرسائل.\n`,
    },
    {
      filename: '15_BIOMETRICS_AND_SECURITY_AR.md',
      content: `# 15 — المصادقة البيومترية WebAuthn FIDO2 والأمان السيبراني\n\n- تسجيل وتوثيق الأجهزة عبر \`server/biometricAuth.ts\` باستخدام تشفير ECDSA P-256 SPKI (\`node:crypto\`).\n- مسارات API: \`/api/biometric/register/challenge\`, \`/api/biometric/register/verify\`, \`/api/biometric/auth/challenge\`, \`/api/biometric/auth/verify\`, \`/api/biometric/devices\`.\n- حماية من CSRF/SSRFs/Injection وعزل بيانات PII عن العام.\n`,
    },
    {
      filename: '16_ADMIN_OPERATIONS_GUIDE_AR.md',
      content: `# 16 — دليل العمليات الإدارية والحوكمة\n\nتشمل لوحة المدير العام (\`AdminPortal.tsx\`):\n- مراجعة KYC وتفعيل الحسابات.\n- إدارة أسعار الصرف 12 زوجاً (\`FxAdminConsole.tsx\`).\n- دليل المزودين وخزنة الأسرار والرسوم ومراجعة الإيداعات (\`ProvidersHubPanel.tsx\`).\n- مركز التقارير والتسويات والرقابة المزدوجة على الإيقاف والتعديل.\n`,
    },
    {
      filename: '17_PARTNER_API_GUIDE_AR.md',
      content: `# 17 — دليل ربط الشركاء (RUKN Partner API)\n\n- المصادقة عبر \`POST /api/v1/oauth/token\` باستخدام \`client_id\` و \`client_secret\`.\n- استعلام الرصيد عبر \`GET /api/v1/partner/balance\` بجميع العملات (\`ILS, USD, JOD, EGP\`).\n- تنفيذ التحويلات عبر \`POST /api/v1/transfers\` مع إلزامية \`Idempotency-Key\`، وتوقيع إشعارات Webhook بـ \`HMAC-SHA256\`.\n`,
    },
    {
      filename: '18_OPENAPI_SPECIFICATION.yaml',
      content: openApiYaml,
    },
    {
      filename: '19_POSTMAN_COLLECTION.json',
      content: postmanJson,
    },
    {
      filename: '20_ENVIRONMENT_SETUP_AR.md',
      content: `# 20 — إعداد متغيرات البيئة (.env.example)\n\nراجع \`.env.example\` لضبط:\n- \`PORT=3000\` و \`APP_URL\`\n- \`FX_EGP_TO_ILS_DEFAULT=0.072\` و \`VITE_DEVELOPER_PORTAL_URL=https://developers.ruknwallet.com\`\n- متغيرات المزودين الرسمية تُترك فارغة لحين الاستلام الرسمي (\`VODAFONE_CASH_EG_APPROVAL_STATUS=PENDING_APPROVAL\`).\n`,
    },
    {
      filename: '21_TESTING_AND_QA_AR.md',
      content: `# 21 — الاختبارات وضمان الجودة (QA & Test Suite)\n\n- اختبارات المنظومة الكاملة عبر \`npm test\` تشمل: المحاسبة المزدوجة، العملات الأربع، محرك FX، التحقق من أرقام فلسطين ومصر، QR، WebAuthn P-256، خزنة الأسرار، والتحقق من حزمة الشركاء.\n`,
    },
    {
      filename: '22_DEPLOYMENT_GUIDE_AR.md',
      content: `# 22 — دليل النشر والإطلاق الإنتاجي\n\n- البناء عبر \`npm run build\` ثم التشغيل عبر \`npm start\` (\`node server.ts\`).\n- نشر قواعد Firestore via \`firestore.rules\` والتحقق من عدم وجود أخطاء في \`npx eslint firestore.rules\`.\n`,
    },
    {
      filename: '23_APK_RELEASE_GUIDE_AR.md',
      content: `# 23 — دليل إصدار تطبيق أندرويد APK وتحديثات OTA\n\n- بناء حزمة المواطن عبر Capacitor Android وتوقيع Keystore.\n- ضبط التحكم بالإصدارات (\`AppUpdateGate\` و \`SWUpdatePrompt\`) لإبلاغ المواطنين بتوفر تحديث جديد.\n`,
    },
    {
      filename: '24_PROVIDER_ONBOARDING_AR.md',
      content: `# 24 — إجراءات اعتماد مزودي الدفع الجدد (Provider Onboarding)\n\n1. إنشاء سجل المزود في \`ProvidersHubPanel\`.\n2. توقيع الاتفاقية وإدخال بيانات الاعتماد في خزنة AES-256-GCM.\n3. اختبار الاتصال الحي والتحقق من Webhooks قبل التحويل إلى \`ACTIVE\`.\n`,
    },
  ];

  for (const d of docsSpec) {
    await fs.promises.writeFile(path.join(DOCS_DIR, d.filename), d.content, 'utf8');
  }
}

async function generateAll18PartnerPdfs(): Promise<void> {
  const providerRows = listProvidersDirectory().map((p) => [
    p.code,
    p.country,
    p.supportedCurrencies.join('/'),
    p.connectionStatus,
    p.agreementStatus,
  ]);

  const fxRows = listFxPairs().map((p) => [
    p.pairId,
    p.buyRate.toFixed(4),
    p.sellRate.toFixed(4),
    p.marketRefRate.toFixed(4),
    `${p.spreadBps} bps`,
  ]);

  const pdfCatalog: Array<{
    folder: string;
    file: string;
    docCode: string;
    classification: 'PUBLIC' | 'PARTNER CONFIDENTIAL';
    titleAr: string;
    titleEn: string;
    subtitleAr: string;
    subtitleEn: string;
    readinessNotice?: string;
    sections: PdfSectionBlock[];
  }> = [
    // 01_GENERAL_DOCUMENTATION
    {
      folder: '01_GENERAL_DOCUMENTATION',
      file: '01_RUKN_EXECUTIVE_OVERVIEW_AR_EN.pdf',
      docCode: 'RKN-GEN-001',
      classification: 'PUBLIC',
      titleAr: 'النظرة التنفيذية لمنظومة محفظة الركن المالية',
      titleEn: 'RUKN WALLET 2027 Executive Overview',
      subtitleAr: 'منصة التكنولوجيا المالية متعددة العملات والربط المؤسسي في فلسطين ومصر.',
      subtitleEn: 'Enterprise multi-currency digital wallet platform serving Palestine & Egypt.',
      sections: [
        {
          headingAr: 'ملخص المنظومة والرؤية التنفيذية',
          headingEn: 'Platform Vision & Scope',
          paragraphsAr: [
            'تقدم منظومة RUKN WALLET 2027 بنية مصرفية رقمية تعتمد دفتر الأستاذ المزدوج القيد بأربع عملات مستقلة: الشيكل (ILS)، الدولار الأمريكي (USD)، الدينار الأردني (JOD)، والجنيه المصري (EGP).',
            'تم تصميم النظام لدعم حسابات المواطنين، برامج المساعدات الممولة، شبكة الوكلاء والتجار، وبوابة مطورين متكاملة.',
          ],
          paragraphsEn: [
            'RUKN WALLET 2027 delivers an enterprise double-entry digital wallet engine across four isolated currencies (ILS, USD, JOD, EGP) with full auditability and cryptographic security.',
          ],
          table: {
            headers: ['Currency', 'Symbol', 'Decimals', 'Minor Unit'],
            rows: SUPPORTED_CURRENCIES.map((c) => {
              const m = CURRENCY_METADATA[c];
              return [m.code, m.symbol, String(m.decimals), m.minorUnitEn];
            }),
          },
        },
      ],
    },
    {
      folder: '01_GENERAL_DOCUMENTATION',
      file: '02_SYSTEM_ARCHITECTURE_AR_EN.pdf',
      docCode: 'RKN-GEN-002',
      classification: 'PUBLIC',
      titleAr: 'المعمارية الهندسية والأمنية للمنصة',
      titleEn: 'System & Security Architecture',
      subtitleAr: 'فصل الصلاحيات، بوابات الخادم، وطبقة Firestore المعزولة.',
      subtitleEn: 'Server gateways, encrypted secret vault, and strict Firestore rules isolation.',
      sections: [
        {
          headingAr: 'طبقات التكامل والخادم',
          headingEn: 'Service Tiers & Runtime Architecture',
          bulletsAr: [
            'واجهة تفاعلية React 19 + TypeScript مع دعم RTL/LTR الكامل.',
            'خادم Express API موحد يضم محرك FX وواجهة الشركاء OAuth2 والمصادقة البيومترية.',
            'عزل بيانات الهوية PII في مستندات خاصة محمية بقواعد Firestore.',
          ],
          bulletsEn: [
            'Express API gateway enforcing strict rate limits, RBAC, and AES-256-GCM secret vault.',
            'Atomic double-entry transaction engine ensuring zero debit/credit discrepancy.',
          ],
        },
      ],
    },
    {
      folder: '01_GENERAL_DOCUMENTATION',
      file: '03_INTEGRATION_GOVERNANCE_AR_EN.pdf',
      docCode: 'RKN-GEN-003',
      classification: 'PUBLIC',
      titleAr: 'حوكمة التكامل وسياسات الاعتماد',
      titleEn: 'Integration Governance & Onboarding Policy',
      subtitleAr: 'معايير الصدق التشغيلي وعدم تفعيل أي مزود بدون اعتمادات حقيقية.',
      subtitleEn: 'Strict operational honesty and credential verification standards.',
      sections: [
        {
          headingAr: 'قواعد الاعتماد والمصادقة',
          headingEn: 'Operational Honesty & Readiness Lifecycle',
          paragraphsAr: [
            'تلتزم محفظة الركن بسياسة الصدق التقني التام؛ حيث لا يتم تفعيل أي بوابة دفع خارجية إلا بعد استيفاء الاتفاقية التجارية ومفاتيح الإنتاج الرسمية.',
          ],
          paragraphsEn: [
            'Every external rail reports an honest state: CONNECTED, PENDING_APPROVAL, or MISSING_CREDENTIALS. No mock tokens or dummy endpoints are permitted.',
          ],
        },
      ],
    },

    // 02_AUTHENTICATION_AND_SECURITY
    {
      folder: '02_AUTHENTICATION_AND_SECURITY',
      file: '04_OAUTH2_AUTHENTICATION_GUIDE_AR_EN.pdf',
      docCode: 'RKN-SEC-004',
      classification: 'PARTNER CONFIDENTIAL',
      titleAr: 'دليل المصادقة عبر OAuth 2.0 للشركاء',
      titleEn: 'OAuth 2.0 Partner Authentication Guide',
      subtitleAr: 'توليد رموز الوصول Bearer Tokens ونطاقات الصلاحية Scopes.',
      subtitleEn: 'Client credentials token issuance, token expiration, and scope enforcement.',
      sections: [
        {
          headingAr: 'طلب رمز الوصول Bearer Token',
          headingEn: 'Token Issuance Request',
          codeBlock: {
            title: 'POST /api/v1/oauth/token',
            content: `POST /api/v1/oauth/token HTTP/1.1\nContent-Type: application/json\n\n{\n  "grant_type": "client_credentials",\n  "client_id": "rkn_live_xxxxxxxx",\n  "client_secret": "<PARTNER_SECRET>",\n  "scope": "wallet:balance transfers:write fx:read"\n}`,
          },
        },
      ],
    },
    {
      folder: '02_AUTHENTICATION_AND_SECURITY',
      file: '05_SECURITY_AND_SIGNATURES_AR_EN.pdf',
      docCode: 'RKN-SEC-005',
      classification: 'PARTNER CONFIDENTIAL',
      titleAr: 'معايير الأمان والتوقيع الرقمي وخزنة الأسرار',
      titleEn: 'Cryptographic Signatures & Secret Vault Standards',
      subtitleAr: 'تشفير AES-256-GCM وتوقيع HMAC-SHA256 ومفاتيح منع التكرار.',
      subtitleEn: 'AES-256-GCM vault protection, HMAC-SHA256 payloads, and idempotency keys.',
      sections: [
        {
          headingAr: 'توقيع الطلبات والويب هوك',
          headingEn: 'HMAC-SHA256 Signature Verification',
          paragraphsAr: [
            'تُحفظ كافة مفاتيح الشركاء ومزودي الدفع الـ 15 حقلاً داخل خزنة مشفرة على الخادم باستخدام خوارزمية AES-256-GCM.',
          ],
          codeBlock: {
            title: 'Signature Header Computation',
            content: `X-RUKN-Signature: sha256=HMAC_SHA256(webhook_secret, timestamp + "." + raw_body)\nX-RUKN-Timestamp: 1796218100\nIdempotency-Key: 9b2c1a40-2027-4e00-9000-000000000001`,
          },
        },
      ],
    },
    {
      folder: '02_AUTHENTICATION_AND_SECURITY',
      file: '06_BIOMETRIC_AND_OTP_FLOWS_AR_EN.pdf',
      docCode: 'RKN-SEC-006',
      classification: 'PUBLIC',
      titleAr: 'المصادقة البيومترية FIDO2 وتدفقات OTP',
      titleEn: 'WebAuthn FIDO2 Biometrics & PS/EG Phone OTP',
      subtitleAr: 'البصمة ومعرف الوجه والتحقق الهاتفي لأرقام فلسطين (+970/+972) ومصر (+20).',
      subtitleEn: 'Hardware-backed ECDSA P-256 biometrics and E.164 SMS OTP verification.',
      sections: [
        {
          headingAr: 'مسارات التحدي والتحقق البيومتري',
          headingEn: 'Biometric Endpoints & PIN Fallback',
          bulletsAr: [
            'POST /api/biometric/register/challenge — بدء تسجيل بصمة أو FaceID',
            'POST /api/biometric/register/verify — حفظ المفتاح العام SPKI P-256',
            'POST /api/biometric/auth/challenge — توليد تحدي الدخول أو توقيع حوالة',
            'POST /api/biometric/auth/verify — التحقق التشفيري وإصدار Biometric Token',
          ],
          bulletsEn: [
            'ECDSA P-256 assertions verified server-side via Node crypto SPKI public key verification.',
            'Dedicated 4-digit/6-digit financial PIN remains active as guaranteed fallback.',
          ],
        },
      ],
    },

    // 03_WALLET_AND_TRANSFERS_API
    {
      folder: '03_WALLET_AND_TRANSFERS_API',
      file: '07_WALLETS_AND_CURRENCIES_API_AR_EN.pdf',
      docCode: 'RKN-API-007',
      classification: 'PUBLIC',
      titleAr: 'واجهات المحافظ والعملات الأربع',
      titleEn: '4-Currency Wallets & Balance API',
      subtitleAr: 'إدارة الأرصدة بالوحدات الصغرى (ILS, USD, JOD, EGP).',
      subtitleEn: 'Wallet balance inquiries across ILS, USD, JOD, and EGP in minor units.',
      sections: [
        {
          headingAr: 'مواصفات العملات الأربع',
          headingEn: 'Multi-Currency Balance Structure',
          codeBlock: {
            title: 'GET /api/v1/partner/balance',
            content: `{\n  "ok": true,\n  "balancesMinor": {\n    "ILS": 150000,\n    "USD": 50000,\n    "JOD": 120000,\n    "EGP": 850000\n  }\n}`,
          },
        },
      ],
    },
    {
      folder: '03_WALLET_AND_TRANSFERS_API',
      file: '08_TRANSFERS_AND_BENEFICIARY_VERIFICATION_API_AR_EN.pdf',
      docCode: 'RKN-API-008',
      classification: 'PARTNER CONFIDENTIAL',
      titleAr: 'واجهات التحقق من المستفيد والتحويل الفوري',
      titleEn: 'Beneficiary Verification & Transfer Execution API',
      subtitleAr: 'منع تكرار الحوالات وحجز الأرصدة والتسوية الفورية.',
      subtitleEn: 'Idempotent partner transfers and pre-execution beneficiary checks.',
      sections: [
        {
          headingAr: 'تنفيذ حوالة شريك عبر API',
          headingEn: 'Idempotent Transfer Request',
          codeBlock: {
            title: 'POST /api/v1/transfers',
            content: `{\n  "recipientAccount": "RKN-100001",\n  "currency": "EGP",\n  "amountMinor": 25000,\n  "reference": "INV-2027-8841"\n}`,
          },
        },
      ],
    },
    {
      folder: '03_WALLET_AND_TRANSFERS_API',
      file: '09_QR_MERCHANT_PAYMENTS_API_AR_EN.pdf',
      docCode: 'RKN-API-009',
      classification: 'PUBLIC',
      titleAr: 'الدفع عبر رموز QR وشبكة التجار',
      titleEn: 'QR Code Schema & Merchant Payment Requests',
      subtitleAr: 'رموز QR مطابقة لمعيار ISO-18004 ومسح الكاميرا المباشر.',
      subtitleEn: 'ISO-18004 QR payloads for P2P, Merchant Checkout, Payment Requests, and IPS.',
      sections: [
        {
          headingAr: 'صيغ حمولات QR المدعومة',
          headingEn: 'Supported QR Payload Grammars',
          bulletsAr: [
            'حوالة نظير لنظير: RUKN:<accountNumber>:<walletNumber>',
            'دفع لدى تاجر: RUKN:MERCHANT:<merchantCode>[:<amount>:<currency>]',
            'سداد طلب دفع: RUKN:PAY:<paymentRequestRef>',
            'تحويل فوري IPS: RUKN:IPS:<ibanOrAlias>',
          ],
          bulletsEn: [
            'Supports live WebRTC camera scanning via jsQR, image upload decoding, and JSON payloads.',
          ],
        },
      ],
    },

    // 04_FX_AND_PROVIDERS
    {
      folder: '04_FX_AND_PROVIDERS',
      file: '10_FX_CURRENCY_EXCHANGE_API_AR_EN.pdf',
      docCode: 'RKN-FX-010',
      classification: 'PUBLIC',
      titleAr: 'محرك صرف العملات 12 زوجاً',
      titleEn: '12-Pair Dynamic FX Engine API',
      subtitleAr: 'عروض أسعار مثبتة لمدة 90 ثانية وتنفيذ ذري مزدوج القيد.',
      subtitleEn: '90-second locked server quotes and atomic cross-currency ledger posting.',
      sections: [
        {
          headingAr: 'جدول أزواج الصرف الـ 12',
          headingEn: 'Active 12-Pair FX Rate Matrix',
          table: {
            headers: ['Pair', 'Buy Rate', 'Sell Rate', 'Market Ref', 'Spread'],
            rows: fxRows,
          },
        },
      ],
    },
    {
      folder: '04_FX_AND_PROVIDERS',
      file: '11_PROVIDERS_INTEGRATION_GUIDE_AR_EN.pdf',
      docCode: 'RKN-PRV-011',
      classification: 'PARTNER CONFIDENTIAL',
      titleAr: 'دليل مزودي الدفع في فلسطين ومصر',
      titleEn: 'Palestine & Egypt Payment Providers Directory',
      subtitleAr: 'تصنيف البوابات المحلية والإقليمية وحالات جاهزيتها الحقيقية.',
      subtitleEn: 'Central provider registry across PS, EG, and INTL rails.',
      sections: [
        {
          headingAr: 'سجل المزودين المعتمد',
          headingEn: 'Registered Providers Snapshot',
          table: {
            headers: ['Code', 'Country', 'Currencies', 'Connection', 'Agreement'],
            rows: providerRows,
          },
        },
      ],
    },
    {
      folder: '04_FX_AND_PROVIDERS',
      file: '12_VODAFONE_CASH_EGYPT_READINESS_AR_EN.pdf',
      docCode: 'RKN-PRV-012',
      classification: 'PARTNER CONFIDENTIAL',
      titleAr: 'وثيقة جاهزية فودافون كاش مصر (Vodafone Cash EG)',
      titleEn: 'Vodafone Cash Egypt Connect — Integration Readiness',
      subtitleAr: 'التجهيز الفني لاستقبال وتسوية الجنيه المصري بانتظار الاعتماد الرسمي.',
      subtitleEn: 'Technical readiness specification pending commercial agreement and live credentials.',
      readinessNotice:
        'TRUTH & COMPLIANCE: Current status is PENDING_APPROVAL. Official production base URLs, merchant credentials, and signing keys must NOT be fabricated and will only be configured in the AES-256-GCM Secret Vault after commercial sign-off.',
      sections: [
        {
          headingAr: 'حالة الجاهزية والمتطلبات الناقصة',
          headingEn: 'Current Readiness State & Required Production Artifacts',
          bulletsAr: [
            'الحالة الحالية: PENDING_APPROVAL (محافظ الجنيه المصري EGP والتحقق من أرقام +20 جاهزة بالكامل).',
            'المتطلبات المنتظرة: توقيع الاتفاقية التجارية، استلام Base URL الإنتاجي، Merchant ID، API Key، و Webhook Secret.',
            'بمجرد الاستلام يتم إدخال الأسرار عبر لوحة الإدارة > دليل المزودين وخزنة الأسرار دون تعديل الشيفرة.',
          ],
          bulletsEn: [
            'Required Vault Fields: BASE_URL, MERCHANT_ID, API_KEY, WEBHOOK_SECRET, HMAC_SECRET.',
            'Egyptian mobile validation (+20 010/011/012/015) and 14-digit National ID checks are already live.',
          ],
        },
      ],
    },

    // 05_WEBHOOKS_AND_LEDGER
    {
      folder: '05_WEBHOOKS_AND_LEDGER',
      file: '13_WEBHOOKS_EVENTS_GUIDE_AR_EN.pdf',
      docCode: 'RKN-WHK-013',
      classification: 'PARTNER CONFIDENTIAL',
      titleAr: 'دليل أحداث الويب هوك وإعادة المحاولة',
      titleEn: 'Signed Webhooks & Event Delivery Guide',
      subtitleAr: 'التحقق من توقيع HMAC-SHA256 ومعالجة الأحداث غير المتزامنة.',
      subtitleEn: 'Webhook payload schemas, signature verification, and exponential backoff.',
      sections: [
        {
          headingAr: 'نموذج إشعار تحويل مؤكد',
          headingEn: 'Sample Webhook Event Payload',
          codeBlock: {
            title: 'payment.settled Event',
            content: `{\n  "eventId": "evt_2027_00192",\n  "event": "transfer.settled",\n  "currency": "EGP",\n  "amountMinor": 25000,\n  "reference": "ORDER-2027-001",\n  "timestampIso": "2027-01-15T10:30:00.000Z"\n}`,
          },
        },
      ],
    },
    {
      folder: '05_WEBHOOKS_AND_LEDGER',
      file: '14_DOUBLE_ENTRY_LEDGER_AND_FEES_AR_EN.pdf',
      docCode: 'RKN-LDG-014',
      classification: 'PUBLIC',
      titleAr: 'قواعد دفتر الأستاذ المزدوج وجدول الرسوم',
      titleEn: 'Double-Entry Accounting & Dynamic Fee Engine',
      subtitleAr: 'توازن المدين والدائن ومحرك حساب الرسوم الديناميكي.',
      subtitleEn: 'Invariant DEBIT=CREDIT validation and server-side fee schedule calculation.',
      sections: [
        {
          headingAr: 'قواعد الرسوم الديناميكية',
          headingEn: 'Server Fee Calculation Endpoint',
          paragraphsAr: [
            'يتاح للعملاء والشركاء الاستعلام المسبق عن الرسوم عبر GET /api/v1/fees/calculate، بينما يظل حساب السحب النقدي via الوكلاء مجانياً (0.00).',
          ],
          paragraphsEn: [
            'All ledger entries record equal debit and credit totals within the same currency bucket.',
          ],
        },
      ],
    },
    {
      folder: '05_WEBHOOKS_AND_LEDGER',
      file: '15_ERROR_CODES_AND_TROUBLESHOOTING_AR_EN.pdf',
      docCode: 'RKN-ERR-015',
      classification: 'PUBLIC',
      titleAr: 'أكواد الأخطاء ومعالجة الأعطال',
      titleEn: 'Canonical Error Codes & Troubleshooting',
      subtitleAr: 'دليل رموز الاستجابة ومعالجة حالات UNKNOWN في التحويل الفوري.',
      subtitleEn: 'Standard error dictionary and idempotent recovery rules.',
      sections: [
        {
          headingAr: 'جدول أكواد الأخطاء الرئيسية',
          headingEn: 'Canonical API Error Codes',
          table: {
            headers: ['Code', 'HTTP', 'Category', 'Remediation'],
            rows: [
              ['MISSING_CREDENTIALS', '424', 'PROVIDER', 'Configure secrets in Admin Vault'],
              ['PENDING_APPROVAL', '503', 'PROVIDER', 'Await commercial provider sign-off'],
              ['IPS_AMBIGUOUS_STATUS', '504', 'LEDGER', 'Run inquiry; never auto-retry'],
              ['FX_QUOTE_EXPIRED', '410', 'FX', 'Request fresh 90s quote'],
              ['INSUFFICIENT_FUNDS', '400', 'LEDGER', 'Top up wallet bucket'],
            ],
          },
        },
      ],
    },

    // 06_SANDBOX_AND_PRODUCTION
    {
      folder: '06_SANDBOX_AND_PRODUCTION',
      file: '16_SANDBOX_TESTING_GUIDE_AR_EN.pdf',
      docCode: 'RKN-OPS-016',
      classification: 'PUBLIC',
      titleAr: 'دليل الاختبار في بيئة Sandbox',
      titleEn: 'Sandbox Integration & QA Testing Guide',
      subtitleAr: 'خطوات التحقق من OAuth2، الصرف، الإيداعات، واختبارات الحماية.',
      subtitleEn: 'End-to-end validation steps using Postman & OpenAPI.',
      sections: [
        {
          headingAr: 'تجهيز بيئة الاختبار',
          headingEn: 'Sandbox Verification Flow',
          bulletsEn: [
            'Import RUKN_POSTMAN_COLLECTION.json and RUKN_SANDBOX_ENV.postman_environment.json.',
            'Call GET /api/v1/currencies and GET /api/v1/fx/rates to verify 4 currencies & 12 pairs.',
            'Validate PS/EG mobile parsing via POST /api/v1/accounts/validate-phone.',
          ],
        },
      ],
    },
    {
      folder: '06_SANDBOX_AND_PRODUCTION',
      file: '17_PRODUCTION_GO_LIVE_CHECKLIST_AR_EN.pdf',
      docCode: 'RKN-OPS-017',
      classification: 'PARTNER CONFIDENTIAL',
      titleAr: 'قائمة التحقق للإطلاق الإنتاجي (Go-Live Checklist)',
      titleEn: 'Production Readiness & Go-Live Checklist',
      subtitleAr: 'ضوابط التشفير، حدود المخاطر، تدوير المفاتيح، وقواعد Firestore.',
      subtitleEn: 'Mandatory security, compliance, and reconciliation gates before Go-Live.',
      sections: [
        {
          headingAr: 'بوابات القبول قبل الإطلاق',
          headingEn: 'Mandatory Production Gates',
          bulletsAr: [
            'التحقق من توازن دفتر الأستاذ المزدوج بنسبة 100% لجميع العملات الأربع.',
            'فحص خزنة AES-256-GCM والتأكد من عدم ظهور أي أسرار في السجلات.',
            'التحقق من توقيعات Webhooks وتمرير اختبارات npm test بالكامل.',
          ],
          bulletsEn: [
            'Verify firestore.rules linting passes with 0 errors and secrets never leave server.',
          ],
        },
      ],
    },
    {
      folder: '06_SANDBOX_AND_PRODUCTION',
      file: '18_SLA_SUPPORT_AND_ESCALATION_AR_EN.pdf',
      docCode: 'RKN-OPS-018',
      classification: 'PUBLIC',
      titleAr: 'اتفاقية مستوى الخدمة SLA والدعم والتصعيد',
      titleEn: 'SLA, Support Matrix & Incident Escalation',
      subtitleAr: 'أوقات الاستجابة لحالات الطوارئ وقنوات التواصل التقنية الرسمية.',
      subtitleEn: 'Support tiers, incident severity definitions, and partner escalation contacts.',
      sections: [
        {
          headingAr: 'مصفوفة التصعيد ومستويات الأولوية',
          headingEn: 'Support SLA Tiers',
          table: {
            headers: ['Severity', 'Definition', 'Response SLA', 'Channel'],
            rows: [
              ['SEV-1', 'Production API / Ledger outage', '15 mins', 'partners@ruknwallet.com'],
              ['SEV-2', 'Provider gateway degraded', '1 hour', 'Admin Ticket + WhatsApp'],
              ['SEV-3', 'Sandbox / Documentation query', '1 business day', 'developers.ruknwallet.com'],
            ],
          },
        },
      ],
    },
  ];

  for (const spec of pdfCatalog) {
    const outputPath = path.join(PARTNER_DIR, spec.folder, spec.file);
    await generateInstitutionalBilingualPdf({
      outputPath,
      docCode: spec.docCode,
      classification: spec.classification,
      titleAr: spec.titleAr,
      titleEn: spec.titleEn,
      subtitleAr: spec.subtitleAr,
      subtitleEn: spec.subtitleEn,
      version: PLATFORM_VERSION,
      effectiveDate: EFFECTIVE_DATE,
      readinessNotice: spec.readinessNotice,
      sections: spec.sections,
    });
  }
}

export async function generateDocsAndPartnerPackage(): Promise<{
  docsCount: number;
  pdfsCount: number;
  zipPaths: string[];
}> {
  const openApiObj = buildOpenApiObject();
  const openApiYaml = yaml.dump(openApiObj, { lineWidth: 110, noRefs: true });
  const postmanObj = buildPostmanCollection();
  const postmanJson = JSON.stringify(postmanObj, null, 2);

  // 1. Generate 24 /docs markdown/spec files
  await generate24DocsMarkdown(openApiYaml, postmanJson);

  // 2. Generate 18 bilingual AR/EN institutional PDFs
  await generateAll18PartnerPdfs();

  // 3. Generate 07_OPENAPI_AND_POSTMAN
  const folder07 = path.join(PARTNER_DIR, '07_OPENAPI_AND_POSTMAN');
  await fs.promises.mkdir(folder07, { recursive: true });
  await fs.promises.writeFile(path.join(folder07, 'RUKN_OPENAPI.yaml'), openApiYaml, 'utf8');
  await fs.promises.writeFile(path.join(folder07, 'RUKN_POSTMAN_COLLECTION.json'), postmanJson, 'utf8');
  await fs.promises.writeFile(
    path.join(folder07, 'RUKN_SANDBOX_ENV.postman_environment.json'),
    JSON.stringify(
      {
        id: 'rukn-sandbox-2027',
        name: 'RUKN WALLET Sandbox Environment (2027)',
        values: [
          { key: 'base_url', value: 'https://sandbox-api.ruknwallet.com', enabled: true },
          { key: 'client_id', value: '', enabled: true },
          { key: 'client_secret', value: '', type: 'secret', enabled: true },
          { key: 'access_token', value: '', type: 'secret', enabled: true },
          { key: 'webhook_secret', value: '', type: 'secret', enabled: true },
        ],
      },
      null,
      2
    ),
    'utf8'
  );
  await fs.promises.writeFile(
    path.join(folder07, 'RUKN_PRODUCTION_ENV.postman_environment.json'),
    JSON.stringify(
      {
        id: 'rukn-production-2027',
        name: 'RUKN WALLET Production Environment (2027)',
        values: [
          { key: 'base_url', value: 'https://api.ruknwallet.com', enabled: true },
          { key: 'client_id', value: '', enabled: true },
          { key: 'client_secret', value: '', type: 'secret', enabled: true },
          { key: 'access_token', value: '', type: 'secret', enabled: true },
          { key: 'webhook_secret', value: '', type: 'secret', enabled: true },
        ],
      },
      null,
      2
    ),
    'utf8'
  );
  await fs.promises.writeFile(
    path.join(folder07, 'RUKN_WEBHOOK_EXAMPLES.json'),
    JSON.stringify(
      {
        signingAlgorithm: 'HMAC-SHA256',
        headerName: 'X-RUKN-Signature',
        examples: [
          {
            event: 'transfer.settled',
            currency: 'EGP',
            amountMinor: 25000,
            reference: 'RKN-TX-20270115-001',
            status: 'SETTLED',
          },
          {
            event: 'deposit.approved',
            currency: 'ILS',
            amountMinor: 50000,
            reference: 'RKN-DEP-20270115-002',
            status: 'APPROVED',
          },
        ],
      },
      null,
      2
    ),
    'utf8'
  );
  await fs.promises.writeFile(
    path.join(folder07, 'RUKN_API_ENVIRONMENT.json'),
    JSON.stringify(
      {
        platform: 'RUKN WALLET 2027',
        developerPortal: 'https://developers.ruknwallet.com',
        sandboxBaseUrl: 'https://sandbox-api.ruknwallet.com',
        productionBaseUrl: 'https://api.ruknwallet.com',
        currencies: SUPPORTED_CURRENCIES,
      },
      null,
      2
    ),
    'utf8'
  );

  // 4. Generate 08_TECHNICAL_RESOURCES
  const folder08 = path.join(PARTNER_DIR, '08_TECHNICAL_RESOURCES');
  await fs.promises.mkdir(folder08, { recursive: true });
  await fs.promises.writeFile(
    path.join(folder08, 'RUKN_ERROR_CODES.json'),
    JSON.stringify(
      [
        { code: 'MISSING_CREDENTIALS', httpStatus: 424, retryable: false, description: 'External gateway credentials not provisioned in Admin Vault.' },
        { code: 'PENDING_APPROVAL', httpStatus: 503, retryable: false, description: 'Commercial agreement and live credentials pending official sign-off.' },
        { code: 'IPS_AMBIGUOUS_STATUS', httpStatus: 504, retryable: false, description: 'Provider timed out; run status inquiry instead of retrying transfer.' },
        { code: 'FX_QUOTE_EXPIRED', httpStatus: 410, retryable: true, description: 'Time-locked 90s FX quote expired; request a new quote.' },
        { code: 'BIOMETRIC_CHALLENGE_EXPIRED', httpStatus: 401, retryable: true, description: 'WebAuthn challenge expired; request new challenge or fall back to PIN.' },
      ],
      null,
      2
    ),
    'utf8'
  );
  await fs.promises.writeFile(
    path.join(folder08, 'RUKN_CURRENCY_CODES.json'),
    JSON.stringify(CURRENCY_METADATA, null, 2),
    'utf8'
  );
  await fs.promises.writeFile(
    path.join(folder08, 'RUKN_PROVIDER_DIRECTORY.json'),
    JSON.stringify(
      listProvidersDirectory().map(({ secretFieldsMeta: _meta, ...rest }) => rest),
      null,
      2
    ),
    'utf8'
  );
  await fs.promises.writeFile(
    path.join(folder08, 'RUKN_INTEGRATION_CHECKLIST.md'),
    `# RUKN WALLET Partner Integration Checklist (2027)\n\n- [ ] Obtain Sandbox \`client_id\` & \`client_secret\` from Admin Partner API Console\n- [ ] Import \`RUKN_OPENAPI.yaml\` & \`RUKN_POSTMAN_COLLECTION.json\`\n- [ ] Verify \`GET /api/v1/currencies\` (ILS, USD, JOD, EGP)\n- [ ] Verify \`GET /api/v1/fx/rates\` (12 pairs)\n- [ ] Verify \`HMAC-SHA256\` webhook signature verification\n- [ ] Confirm idempotency key behavior on \`POST /api/v1/transfers\`\n`,
    'utf8'
  );
  await fs.promises.writeFile(
    path.join(folder08, 'RUKN_TECHNICAL_SUPPORT.md'),
    `# RUKN WALLET Partner Technical Support\n\n- **Developer Portal:** https://developers.ruknwallet.com\n- **Partner Engineering Email:** partners@ruknwallet.com\n- **Official Support WhatsApp:** +970594344675\n`,
    'utf8'
  );

  // 5. Partner Package Root README
  await fs.promises.writeFile(
    path.join(PARTNER_DIR, 'README.md'),
    `# RUKN WALLET — Enterprise Partner Integration Package (v2027.1)\n\nContains:\n- **18 Bilingual AR/EN Institutional PDFs** across folders \`01_\` through \`06_\`\n- **OpenAPI 3.1 YAML & Postman Collection + Environments** in \`07_OPENAPI_AND_POSTMAN/\`\n- **Canonical Error Codes, Currencies, Provider Directory & Checklists** in \`08_TECHNICAL_RESOURCES/\`\n`,
    'utf8'
  );

  // 6. Create ZIP archives deterministically via python3 zipfile
  await fs.promises.mkdir(PUBLIC_DOWNLOADS_DIR, { recursive: true });
  const publicZip = path.join(PUBLIC_DOWNLOADS_DIR, 'RUKN_WALLET_PARTNER_INTEGRATION_PACKAGE.zip');
  const localZip = path.join(PARTNER_DIR, 'RUKN_WALLET_PARTNER_INTEGRATION_PACKAGE.zip');
  if (fs.existsSync(publicZip)) await fs.promises.unlink(publicZip);
  if (fs.existsSync(localZip)) await fs.promises.unlink(localZip);

  const pyScript = [
    'import os, zipfile, sys',
    'src = sys.argv[1]',
    'out_zip = sys.argv[2]',
    'with zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED) as zf:',
    '    for root, dirs, files in os.walk(src):',
    '        for f in sorted(files):',
    '            if f.endswith(".zip"): continue',
    '            full = os.path.join(root, f)',
    '            rel = os.path.relpath(full, src)',
    '            zf.write(full, os.path.join("RUKN_PARTNER_INTEGRATION", rel))',
  ].join('\n');

  execFileSync('python3', ['-c', pyScript, PARTNER_DIR, publicZip], { stdio: 'inherit' });
  await fs.promises.copyFile(publicZip, localZip);

  return {
    docsCount: 24,
    pdfsCount: 18,
    zipPaths: [publicZip, localZip],
  };
}

// Allow running directly via: npx tsx server/partnerPackageGenerator.ts
if (process.argv[1]?.endsWith('partnerPackageGenerator.ts')) {
  generateDocsAndPartnerPackage()
    .then((res) => {
      console.log('Generated Partner Package:', JSON.stringify(res, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error('Partner Package generation failed:', err);
      process.exit(1);
    });
}
