export type SmsTemplateOperationType =
  | 'BENEFICIARY_APPROVED'
  | 'AID_ALLOCATION_ADDED'
  | 'AID_ENTITLEMENT_NOTICE'
  | 'TRANSFER_SENT'
  | 'TRANSFER_RECEIVED'
  | 'PROFILE_UPDATED'
  | 'TRANSACTION_CANCELLED'
  | 'REQUEST_STATUS_CHANGED'
  | 'ADMIN_CUSTOM_NOTICE';

export type SmsDeliveryLifecycleStatus =
  | 'NONE'
  | 'QUEUED'
  | 'SENDING'
  | 'SENT'
  | 'FAILED'
  | 'RETRYING'
  | 'SKIPPED';

export interface SmsTemplateVariableSpec {
  token: string;
  key: keyof SmsTemplateVariables;
  labelAr: string;
  sampleValue: string;
}

export interface SmsTemplateVariables {
  beneficiaryName?: string;
  familyNumber?: string;
  nationalId?: string;
  amount?: string;
  currentBalance?: string;
  senderName?: string;
  date?: string;
  movementNumber?: string;
  transactionNumber?: string;
}

export interface DefaultSmsTemplateSeed {
  templateId: string;
  operationType: SmsTemplateOperationType;
  name: string;
  description: string;
  body: string;
  isSystem: boolean;
  isDefault: boolean;
  enabled: boolean;
}

export const SMS_OPERATION_META: Record<
  SmsTemplateOperationType,
  { labelAr: string; shortLabelAr: string; description: string; recipientSide: 'BENEFICIARY' | 'SENDER' | 'BOTH' }
> = {
  BENEFICIARY_APPROVED: {
    labelAr: 'رسالة اعتماد مستفيد',
    shortLabelAr: 'اعتماد مستفيد',
    description: 'تُرسل تلقائياً عند اعتماد وتوثيق حساب المستفيد (KYC VERIFIED).',
    recipientSide: 'BENEFICIARY',
  },
  AID_ALLOCATION_ADDED: {
    labelAr: 'رسالة إضافة مساعدة',
    shortLabelAr: 'إضافة مساعدة',
    description: 'تُرسل تلقائياً عند إيداع أو تخصيص مبلغ مساعدة مالية في محفظة المستفيد.',
    recipientSide: 'BENEFICIARY',
  },
  AID_ENTITLEMENT_NOTICE: {
    labelAr: 'رسالة إشعار باستحقاق مساعدة',
    shortLabelAr: 'استحقاق مساعدة',
    description: 'تُرسل للمستفيد عند إقرار استحقاق مساعدة جديدة قبل الصرف أو عند الإشعار.',
    recipientSide: 'BENEFICIARY',
  },
  TRANSFER_SENT: {
    labelAr: 'رسالة تحويل مبلغ مالي',
    shortLabelAr: 'تحويل مبلغ (للمرسل)',
    description: 'تُرسل لطرف المرسل فور تنفيذ الحوالة المالية بنجاح مع رصيده بعد الخصم.',
    recipientSide: 'SENDER',
  },
  TRANSFER_RECEIVED: {
    labelAr: 'رسالة استلام مبلغ مالي',
    shortLabelAr: 'استلام مبلغ (للمستفيد)',
    description: 'تُرسل لطرف المستفيد فور إضافة المبلغ لحسابه مع رصيده الحالي.',
    recipientSide: 'BENEFICIARY',
  },
  PROFILE_UPDATED: {
    labelAr: 'رسالة تحديث بيانات',
    shortLabelAr: 'تحديث بيانات',
    description: 'تُرسل عند تحديث البيانات الشخصية أو إعدادات الأمان في حساب العميل.',
    recipientSide: 'BENEFICIARY',
  },
  TRANSACTION_CANCELLED: {
    labelAr: 'رسالة إلغاء معاملة',
    shortLabelAr: 'إلغاء معاملة',
    description: 'تُرسل عند إلغاء طلب أو عكس حركة مالية (Reversal / Cancellation).',
    recipientSide: 'BOTH',
  },
  REQUEST_STATUS_CHANGED: {
    labelAr: 'رسالة إشعار بتغيير حالة الطلب',
    shortLabelAr: 'تغيير حالة الطلب',
    description: 'تُرسل عند تحديث حالة طلب التوثيق أو السحب أو الدعم أو الفاتورة.',
    recipientSide: 'BENEFICIARY',
  },
  ADMIN_CUSTOM_NOTICE: {
    labelAr: 'رسالة إشعار إدارية مخصصة',
    shortLabelAr: 'إشعار إداري مخصص',
    description: 'رسالة إدارية مرنة قابلة للتخصيص والإرسال المباشر للمستفيدين.',
    recipientSide: 'BENEFICIARY',
  },
};

export const SMS_TEMPLATE_VARIABLES: SmsTemplateVariableSpec[] = [
  { token: '{اسم_المستفيد}', key: 'beneficiaryName', labelAr: 'اسم المستفيد', sampleValue: 'أحمد محمود الخالدي' },
  { token: '{رقم_الأسرة}', key: 'familyNumber', labelAr: 'رقم الأسرة', sampleValue: 'FAM-2026-418' },
  { token: '{رقم_الهوية}', key: 'nationalId', labelAr: 'رقم الهوية', sampleValue: '402198475' },
  { token: '{المبلغ}', key: 'amount', labelAr: 'المبلغ', sampleValue: '250.00 ₪' },
  { token: '{الرصيد_الحالي}', key: 'currentBalance', labelAr: 'الرصيد الحالي', sampleValue: '1,450.00 ₪' },
  { token: '{اسم_المرسل}', key: 'senderName', labelAr: 'اسم المرسل', sampleValue: 'شركة الركن للخدمات المالية' },
  { token: '{التاريخ}', key: 'date', labelAr: 'التاريخ', sampleValue: '2026-12-04 14:30' },
  { token: '{رقم_الحركة}', key: 'movementNumber', labelAr: 'رقم الحركة', sampleValue: 'RKN-20261204-8941' },
  { token: '{رقم_المعاملة}', key: 'transactionNumber', labelAr: 'رقم المعاملة', sampleValue: 'TX-904821' },
];

export const DEFAULT_SMS_TEMPLATES: DefaultSmsTemplateSeed[] = [
  {
    templateId: 'tpl_beneficiary_approved',
    operationType: 'BENEFICIARY_APPROVED',
    name: 'رسالة اعتماد مستفيد – الافتراضية',
    description: 'إشعار اعتماد وتوثيق حساب المستفيد رسمياً.',
    body: 'عميلنا {اسم_المستفيد}، تم اعتماد حسابك وتوثيق بياناتك بنجاح في محفظة الركن بتاريخ {التاريخ}. رقم الهوية: {رقم_الهوية}.',
    isSystem: true,
    isDefault: true,
    enabled: true,
  },
  {
    templateId: 'tpl_aid_allocation_added',
    operationType: 'AID_ALLOCATION_ADDED',
    name: 'رسالة إضافة مساعدة – الافتراضية',
    description: 'إشعار المستفيد بإضافة مخصص مساعدة مالية إلى محفظته.',
    body: 'المستفيد {اسم_المستفيد} (رقم الأسرة: {رقم_الأسرة})، تم إضافة مساعدة بمبلغ {المبلغ} إلى محفظتك. رصيدك الحالي هو {الرصيد_الحالي}. رقم الحركة: {رقم_الحركة}.',
    isSystem: true,
    isDefault: true,
    enabled: true,
  },
  {
    templateId: 'tpl_aid_entitlement_notice',
    operationType: 'AID_ENTITLEMENT_NOTICE',
    name: 'رسالة إشعار باستحقاق مساعدة – الافتراضية',
    description: 'إشعار المستفيد باستحقاق مساعدة مالية معتمدة.',
    body: 'إشعار استحقاق: المستفيد {اسم_المستفيد} (رقم الأسرة: {رقم_الأسرة})، نعلمكم باستحقاق مساعدة بقيمة {المبلغ} بتاريخ {التاريخ}. رقم المعاملة: {رقم_المعاملة}.',
    isSystem: true,
    isDefault: true,
    enabled: true,
  },
  {
    templateId: 'tpl_transfer_sent',
    operationType: 'TRANSFER_SENT',
    name: 'رسالة تحويل مبلغ مالي (للمرسل) – الافتراضية',
    description: 'تُرسل للمرسل بعد خصم مبلغ الحوالة المالية وتحديث رصيده.',
    body: 'تم تحويل مبلغ {المبلغ} إلى المستفيد {اسم_المستفيد}. رصيدك الحالي هو {الرصيد_الحالي}. رقم الحركة: {رقم_الحركة}.',
    isSystem: true,
    isDefault: true,
    enabled: true,
  },
  {
    templateId: 'tpl_transfer_received',
    operationType: 'TRANSFER_RECEIVED',
    name: 'رسالة استلام مبلغ مالي (للمستفيد) – الافتراضية',
    description: 'تُرسل للمستفيد عند استلام حوالة مالية وتحديث رصيده.',
    body: 'تم استلام مبلغ {المبلغ} من {اسم_المرسل}. رصيدك الحالي هو {الرصيد_الحالي}. رقم الحركة: {رقم_الحركة}.',
    isSystem: true,
    isDefault: true,
    enabled: true,
  },
  {
    templateId: 'tpl_profile_updated',
    operationType: 'PROFILE_UPDATED',
    name: 'رسالة تحديث بيانات – الافتراضية',
    description: 'تُرسل عند تحديث البيانات الأساسية أو إعدادات الحماية في المحفظة.',
    body: 'عميلنا {اسم_المستفيد}، تم تحديث بيانات حسابك في محفظة الركن بنجاح بتاريخ {التاريخ}. رقم المعاملة: {رقم_المعاملة}.',
    isSystem: true,
    isDefault: true,
    enabled: true,
  },
  {
    templateId: 'tpl_transaction_cancelled',
    operationType: 'TRANSACTION_CANCELLED',
    name: 'رسالة إلغاء معاملة – الافتراضية',
    description: 'تُرسل عند إلغاء طلب أو تنفيذ قيد عكسي لمعاملة مالية.',
    body: 'تم إلغاء المعاملة رقم {رقم_المعاملة} بمبلغ {المبلغ} بتاريخ {التاريخ}. رصيدك الحالي هو {الرصيد_الحالي}. رقم الحركة: {رقم_الحركة}.',
    isSystem: true,
    isDefault: true,
    enabled: true,
  },
  {
    templateId: 'tpl_request_status_changed',
    operationType: 'REQUEST_STATUS_CHANGED',
    name: 'رسالة إشعار بتغيير حالة الطلب – الافتراضية',
    description: 'تُرسل عند تحديث حالة طلب العميل في النظام.',
    body: 'عميلنا {اسم_المستفيد}، تم تحديث حالة الطلب رقم {رقم_المعاملة} بتاريخ {التاريخ}. المبلغ: {المبلغ}. رصيدك الحالي: {الرصيد_الحالي}.',
    isSystem: true,
    isDefault: true,
    enabled: true,
  },
  {
    templateId: 'tpl_admin_custom_notice',
    operationType: 'ADMIN_CUSTOM_NOTICE',
    name: 'رسالة إشعار إدارية مخصصة – الافتراضية',
    description: 'قالب إشعار إداري عام مرن قابل للتخصيص.',
    body: 'محفظة الركن: إشعار للمستفيد {اسم_المستفيد} بتاريخ {التاريخ} بخصوص الحركة {رقم_الحركة} بمبلغ {المبلغ}.',
    isSystem: true,
    isDefault: true,
    enabled: true,
  },
];

const TOKEN_TO_VAR_MAP: Record<string, keyof SmsTemplateVariables> = {
  '{اسم_المستفيد}': 'beneficiaryName',
  '{رقم_الأسرة}': 'familyNumber',
  '{رقم_الهوية}': 'nationalId',
  '{المبلغ}': 'amount',
  '{الرصيد_الحالي}': 'currentBalance',
  '{اسم_المرسل}': 'senderName',
  '{التاريخ}': 'date',
  '{رقم_الحركة}': 'movementNumber',
  '{رقم_المعاملة}': 'transactionNumber',
};

const VARIABLE_TOKEN_REGEX =
  /\{(اسم_المستفيد|رقم_الأسرة|رقم_الهوية|المبلغ|الرصيد_الحالي|اسم_المرسل|التاريخ|رقم_الحركة|رقم_المعاملة)\}/g;

export function extractTemplateVariables(body: string): string[] {
  const found = new Set<string>();
  const matches = body.match(VARIABLE_TOKEN_REGEX) || [];
  for (const m of matches) {
    found.add(m);
    if (found.size >= 15) break;
  }
  return Array.from(found);
}

/**
 * Single-pass template variable interpolation.
 * Guarantees replaced runtime values are never re-parsed for placeholders.
 */
export function renderSmsTemplate(body: string, vars: SmsTemplateVariables): string {
  const rendered = body.replace(VARIABLE_TOKEN_REGEX, (fullToken) => {
    const key = TOKEN_TO_VAR_MAP[fullToken];
    const rawVal = key ? vars[key] : undefined;
    const clean = typeof rawVal === 'string' ? rawVal.trim() : '';
    return clean || '—';
  });
  return rendered.replace(/\s{2,}/g, ' ').trim();
}

export function buildSampleTemplateVariables(): SmsTemplateVariables {
  return {
    beneficiaryName: 'أحمد محمود الخالدي',
    familyNumber: 'FAM-2026-418',
    nationalId: '402198475',
    amount: '250.00 ₪',
    currentBalance: '1,450.00 ₪',
    senderName: 'خالد سعيد عودة',
    date: formatArabicSmsDate(new Date()),
    movementNumber: 'RKN-20261204-8941',
    transactionNumber: 'TX-904821',
  };
}

export function formatArabicSmsDate(date: Date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export function countSmsSegments(text: string): {
  charCount: number;
  isUnicode: boolean;
  segments: number;
  maxPerSegment: number;
} {
  const charCount = text.length;
  // Standard GSM-7 basic ASCII check; Arabic triggers UCS-2 Unicode SMS
  const isUnicode = /[^\x20-\x7E\r\n]/.test(text);
  const singleLimit = isUnicode ? 70 : 160;
  const multiLimit = isUnicode ? 67 : 153;
  if (charCount === 0) {
    return { charCount: 0, isUnicode, segments: 0, maxPerSegment: singleLimit };
  }
  const segments = charCount <= singleLimit ? 1 : Math.ceil(charCount / multiLimit);
  return {
    charCount,
    isUnicode,
    segments,
    maxPerSegment: segments <= 1 ? singleLimit : multiLimit,
  };
}

export function resolveTemplateForOperation<
  T extends {
    templateId: string;
    operationType: SmsTemplateOperationType;
    name: string;
    body: string;
    enabled: boolean;
    isDefault: boolean;
  },
>(templates: T[], operationType: SmsTemplateOperationType): T | DefaultSmsTemplateSeed {
  const enabledCandidates = templates.filter(
    (t) => t.operationType === operationType && t.enabled
  );
  const defaultActive = enabledCandidates.find((t) => t.isDefault);
  if (defaultActive) return defaultActive;
  if (enabledCandidates.length > 0) return enabledCandidates[0];
  const seed = DEFAULT_SMS_TEMPLATES.find((d) => d.operationType === operationType);
  return seed || DEFAULT_SMS_TEMPLATES[0];
}

export function getSmsDeliveryStatusMeta(status?: string): {
  labelAr: string;
  tone: 'success' | 'warning' | 'danger' | 'neutral';
} {
  switch (status) {
    case 'SENT':
      return { labelAr: 'تم إرسال الرسالة', tone: 'success' };
    case 'QUEUED':
    case 'SENDING':
      return { labelAr: 'الرسالة قيد الإرسال', tone: 'warning' };
    case 'RETRYING':
      return { labelAr: 'إعادة محاولة الإرسال', tone: 'warning' };
    case 'FAILED':
      return { labelAr: 'فشل إرسال الرسالة', tone: 'danger' };
    case 'SKIPPED':
      return { labelAr: 'تم التخطي (غير مفعّل)', tone: 'neutral' };
    default:
      return { labelAr: 'بدون إشعار', tone: 'neutral' };
  }
}

export function getFinancialStatusMeta(status?: string): {
  labelAr: string;
  tone: 'success' | 'warning' | 'danger' | 'neutral';
} {
  switch (status) {
    case 'POSTED':
    case 'SETTLED':
    case 'CASH_PAID':
      return { labelAr: 'العملية المالية ناجحة', tone: 'success' };
    case 'PENDING':
    case 'RESERVED':
    case 'CREATED':
    case 'APPROVED':
      return { labelAr: 'قيد التنفيذ', tone: 'warning' };
    case 'CANCELLED':
    case 'REVERSED':
    case 'EXPIRED':
    case 'DISPUTED':
      return { labelAr: 'ملغاة / معكوسة', tone: 'danger' };
    default:
      return { labelAr: status || 'غير محدد', tone: 'neutral' };
  }
}

export function canDeleteSmsTemplate(template: {
  isSystem: boolean;
  isDefault: boolean;
  usageCount: number;
}): { allowed: boolean; reason?: string } {
  if (template.isSystem) {
    return { allowed: false, reason: 'لا يمكن حذف القوالب الأساسية للنظام — يمكنك تعديل النص أو تعطيله.' };
  }
  if (template.isDefault) {
    return { allowed: false, reason: 'القالب معيّن كقالب افتراضي للعملية — اختر قالباً آخر للعملية أولاً.' };
  }
  if (template.usageCount > 0) {
    return { allowed: false, reason: `القالب مستخدم في ${template.usageCount} إشعار مرسل مسبقاً ولا يمكن حذفه.` };
  }
  return { allowed: true };
}
