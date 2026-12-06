import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Edit3,
  Eye,
  History,
  MessageSquare,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AdminRole } from '../lib/ledgerEngine';
import {
  DEFAULT_SMS_TEMPLATES,
  SMS_OPERATION_META,
  SMS_TEMPLATE_VARIABLES,
  SmsTemplateAuditLogDoc,
  SmsTemplateDoc,
  SmsTemplateOperationType,
  canDeleteSmsTemplate,
  createSmsTemplate,
  ensureDefaultSmsTemplatesSeeded,
  renderSmsTemplate,
  resolveTemplateForOperation,
  setDefaultSmsTemplateForOperation,
  toggleSmsTemplateEnabled,
  updateSmsTemplate,
  deleteUnusedSmsTemplate,
} from '../lib/ruknService';
import { buildSampleTemplateVariables, countSmsSegments } from '../lib/smsTemplateEngine';

interface AdminSmsTemplatesPanelProps {
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
  templates: SmsTemplateDoc[];
  templateAuditLogs: SmsTemplateAuditLogDoc[];
  onNotice: (n: { ok: boolean; msg: string }) => void;
}

const ALL_OPERATIONS = Object.keys(SMS_OPERATION_META) as SmsTemplateOperationType[];

function formatAuditDate(ts?: { toDate?: () => Date }): string {
  if (!ts?.toDate) return 'الآن';
  const d = ts.toDate();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(
    d.getHours()
  ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const AUDIT_ACTION_LABELS: Record<SmsTemplateAuditLogDoc['action'], { label: string; cls: string }> = {
  CREATE: { label: 'إنشاء قالب', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25' },
  UPDATE: { label: 'تعديل النص', cls: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/25' },
  ENABLE: { label: 'تفعيل', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25' },
  DISABLE: { label: 'تعطيل', cls: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/25' },
  SET_DEFAULT: { label: 'تعيين افتراضي', cls: 'bg-[#C6A66B]/20 text-[#172C46] dark:text-[#C6A66B] border-[#C6A66B]/40' },
  DELETE: { label: 'حذف قالب', cls: 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/25' },
};

export const AdminSmsTemplatesPanel: React.FC<AdminSmsTemplatesPanelProps> = ({
  adminUid,
  adminEmail,
  adminRole,
  templates,
  templateAuditLogs,
  onNotice,
}) => {
  const [busy, setBusy] = useState(false);
  const [filterOp, setFilterOp] = useState<'ALL' | SmsTemplateOperationType>('ALL');
  const [filterState, setFilterState] = useState<'ALL' | 'ENABLED' | 'DISABLED'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Rich Editor Drawer State
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<SmsTemplateDoc | null>(null);
  const [edOperation, setEdOperation] = useState<SmsTemplateOperationType>('ADMIN_CUSTOM_NOTICE');
  const [edName, setEdName] = useState('');
  const [edDesc, setEdDesc] = useState('');
  const [edBody, setEdBody] = useState('');
  const [edEnabled, setEdEnabled] = useState(true);
  const [edDefault, setEdDefault] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const sampleVars = useMemo(() => buildSampleTemplateVariables(), []);

  const previewRendered = useMemo(() => renderSmsTemplate(edBody || '', sampleVars), [edBody, sampleVars]);
  const rawSegments = useMemo(() => countSmsSegments(edBody || ''), [edBody]);
  const renderedSegments = useMemo(() => countSmsSegments(previewRendered || ''), [previewRendered]);

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return templates.filter((t) => {
      if (filterOp !== 'ALL' && t.operationType !== filterOp) return false;
      if (filterState === 'ENABLED' && !t.enabled) return false;
      if (filterState === 'DISABLED' && t.enabled) return false;
      if (
        q &&
        !t.name.toLowerCase().includes(q) &&
        !t.body.toLowerCase().includes(q) &&
        !SMS_OPERATION_META[t.operationType]?.labelAr.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [templates, filterOp, filterState, searchQuery]);

  const openCreateEditor = (preselectedOp?: SmsTemplateOperationType) => {
    const op = preselectedOp || 'ADMIN_CUSTOM_NOTICE';
    const seed = DEFAULT_SMS_TEMPLATES.find((d) => d.operationType === op);
    setEditingTemplate(null);
    setEdOperation(op);
    setEdName('');
    setEdDesc('');
    setEdBody(seed?.body || '');
    setEdEnabled(true);
    setEdDefault(false);
    setEditorOpen(true);
  };

  const openEditEditor = (t: SmsTemplateDoc) => {
    setEditingTemplate(t);
    setEdOperation(t.operationType);
    setEdName(t.name);
    setEdDesc(t.description || '');
    setEdBody(t.body);
    setEdEnabled(t.enabled);
    setEdDefault(t.isDefault);
    setEditorOpen(true);
  };

  const insertVariableAtCursor = (token: string) => {
    const el = textareaRef.current;
    if (!el) {
      setEdBody((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${token}`.slice(0, 480));
      return;
    }
    const start = el.selectionStart ?? edBody.length;
    const end = el.selectionEnd ?? edBody.length;
    const before = edBody.slice(0, start);
    const after = edBody.slice(end);
    const needsLeadingSpace = before.length > 0 && !before.endsWith(' ') && !before.endsWith('\n');
    const insertion = `${needsLeadingSpace ? ' ' : ''}${token}`;
    const updated = `${before}${insertion}${after}`.slice(0, 480);
    setEdBody(updated);

    requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      const nextPos = Math.min(updated.length, start + insertion.length);
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (editingTemplate) {
        await updateSmsTemplate({
          template: editingTemplate,
          operationType: edOperation,
          name: edName,
          description: edDesc,
          body: edBody,
          enabled: edEnabled,
          isDefault: edDefault,
          adminUid,
          adminEmail,
          adminRole,
        });
        onNotice({ ok: true, msg: `تم حفظ تعديلات القالب «${edName}» واعتمادها في قاعدة البيانات` });
      } else {
        await createSmsTemplate({
          operationType: edOperation,
          name: edName,
          description: edDesc,
          body: edBody,
          enabled: edEnabled,
          setAsDefault: edDefault,
          adminUid,
          adminEmail,
          adminRole,
        });
        onNotice({ ok: true, msg: `تم إنشاء القالب الجديد «${edName}» وحفظه بنجاح` });
      }
      setEditorOpen(false);
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر حفظ القالب' });
    } finally {
      setBusy(false);
    }
  };

  const handleSeedDefaults = async () => {
    setBusy(true);
    try {
      const added = await ensureDefaultSmsTemplatesSeeded(adminUid, adminEmail);
      onNotice({
        ok: true,
        msg:
          added > 0
            ? `تم إنشاء ${added} قالب افتراضي جديد في قاعدة البيانات`
            : 'جميع القوالب الافتراضية التسعة موجودة ومحدّثة بالفعل',
      });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر مزامنة القوالب الافتراضية' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 animate-rukn-enter">
      {/* Header Bar */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-bold text-[#172C46] dark:text-white flex items-center gap-2">
            <MessageSquare className="w-5 h-5 text-[#C6A66B]" />
            إدارة قوالب الرسائل النصية (SMS Templates)
          </h2>
          <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
            تحكم كامل بنصوص الإشعارات المرسلة عبر بوابة TweetSMS، واختيار القالب المعتمد لكل عملية، واستبدال المتغيرات تلقائياً.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={handleSeedDefaults}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-xs font-semibold text-[#172C46] dark:text-slate-200 hover:bg-[#F8F7F3] dark:hover:bg-white/5 disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            التحقق من القوالب الافتراضية
          </button>
          <button
            type="button"
            onClick={() => openCreateEditor()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] border border-[#C6A66B]/30"
          >
            <Plus className="w-4 h-4 text-[#C6A66B]" />
            إنشاء قالب جديد
          </button>
        </div>
      </div>

      {/* Rich Template Editor Drawer / Card */}
      {editorOpen && (
        <form
          onSubmit={handleSaveTemplate}
          className="bg-white dark:bg-[#122238] border-2 border-[#C6A66B]/60 rounded-2xl p-6 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-[#172C46]/10 dark:border-white/10 pb-3">
            <div>
              <h3 className="text-base font-bold text-[#172C46] dark:text-white">
                {editingTemplate ? `تعديل القالب: ${editingTemplate.name}` : 'إنشاء قالب رسالة نصية جديد'}
              </h3>
              <p className="text-xs text-[#172C46]/60 dark:text-slate-400">
                استخدم أزرار المتغيرات لإدراج القيم الحقيقية تلقائياً عند إرسال الرسالة، وراجع المعاينة الحية قبل الاعتماد.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="px-3 py-1.5 rounded-lg border border-[#172C46]/15 dark:border-white/15 text-xs font-semibold"
            >
              إلغاء
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1 text-[#172C46]/80 dark:text-slate-300">
                نوع العملية / الغرض
              </label>
              <select
                value={edOperation}
                disabled={Boolean(editingTemplate?.isSystem)}
                onChange={(e) => setEdOperation(e.target.value as SmsTemplateOperationType)}
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-semibold disabled:opacity-65"
              >
                {ALL_OPERATIONS.map((op) => (
                  <option key={op} value={op}>
                    {SMS_OPERATION_META[op].labelAr}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-[#172C46]/80 dark:text-slate-300">
                اسم القالب
              </label>
              <input
                value={edName}
                onChange={(e) => setEdName(e.target.value)}
                required
                placeholder="مثال: رسالة استلام حوالة – صيغة مختصرة"
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-[#172C46]/80 dark:text-slate-300">
                وصف الغرض (اختياري)
              </label>
              <input
                value={edDesc}
                onChange={(e) => setEdDesc(e.target.value)}
                placeholder="توضيح موجز لموعد استخدام القالب"
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
              />
            </div>
          </div>

          {/* Dynamic Variable Insertion Toolbar */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#172C46] dark:text-white">
                إدراج متغير ديناميكي عند موضع المؤشر:
              </span>
              <span className="text-[11px] text-[#172C46]/60 dark:text-slate-400">
                اضغط على أي متغير لإضافته داخل نص الرسالة
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {SMS_TEMPLATE_VARIABLES.map((v) => (
                <button
                  key={v.token}
                  type="button"
                  onClick={() => insertVariableAtCursor(v.token)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] hover:border-[#C6A66B] text-[11px] font-semibold text-[#172C46] dark:text-slate-100 transition-colors"
                  title={`مثال: ${v.sampleValue}`}
                >
                  <span className="font-mono-tabular text-[#9A7A40] dark:text-[#C6A66B]">{v.token}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Body Textarea + Character / Segment Counters */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label className="font-bold text-[#172C46] dark:text-white">نص الرسالة (Template Body)</label>
                <div className="flex items-center gap-3 font-mono-tabular text-[11px]" dir="ltr">
                  <span className="text-[#172C46]/70 dark:text-slate-300">
                    Raw: {rawSegments.charCount} / 480 chars
                  </span>
                  <span className="px-2 py-0.5 rounded border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]">
                    {rawSegments.segments} SMS ({rawSegments.isUnicode ? 'UCS-2 70/67' : 'GSM-7 160/153'})
                  </span>
                </div>
              </div>
              <textarea
                ref={textareaRef}
                rows={4}
                maxLength={480}
                required
                value={edBody}
                onChange={(e) => setEdBody(e.target.value)}
                placeholder="اكتب نص رسالة SMS هنا مع المتغيرات..."
                className="w-full p-3.5 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm leading-relaxed focus:outline-none focus:border-[#C6A66B]"
              />
              <div className="flex flex-wrap items-center gap-6 pt-1 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer font-semibold">
                  <input
                    type="checkbox"
                    checked={edEnabled}
                    onChange={(e) => setEdEnabled(e.target.checked)}
                  />
                  <span>القالب مفعّل وجاهز للإرسال</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer font-semibold">
                  <input
                    type="checkbox"
                    checked={edDefault}
                    onChange={(e) => setEdDefault(e.target.checked)}
                  />
                  <span>تعيين كقالب افتراضي لعملية «{SMS_OPERATION_META[edOperation].shortLabelAr}»</span>
                </label>
              </div>
            </div>

            {/* Live Preview Card */}
            <div className="lg:col-span-5 bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/12 dark:border-white/10 rounded-xl p-4 flex flex-col justify-between space-y-3">
              <div className="flex items-center justify-between border-b border-[#172C46]/10 dark:border-white/10 pb-2">
                <span className="text-xs font-bold text-[#172C46] dark:text-white flex items-center gap-1.5">
                  <Eye className="w-4 h-4 text-[#C6A66B]" />
                  معاينة الرسالة بعد استبدال المتغيرات
                </span>
                <span className="text-[11px] font-mono-tabular text-[#172C46]/65 dark:text-slate-400" dir="ltr">
                  {renderedSegments.charCount} ch · {renderedSegments.segments} SMS
                </span>
              </div>
              <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-xl p-3.5 text-sm leading-relaxed text-[#172C46] dark:text-slate-100 min-h-[84px]">
                {previewRendered || 'ستظهر المعاينة الحية للرسالة هنا فور كتابة النص...'}
              </div>
              <div className="text-[11px] text-[#172C46]/60 dark:text-slate-400">
                يتم تعويض كل متغير بقيمته الحقيقية وقت الإرسال الفعلي (أو رمز «—» عند عدم توفر قيمة).
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#172C46]/10 dark:border-white/10">
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="px-4 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-xs font-semibold"
            >
              إغلاق المحرر
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] disabled:opacity-50"
            >
              <Check className="w-4 h-4 text-[#C6A66B]" />
              {editingTemplate ? 'اعتماد التعديل وحفظه' : 'إنشاء القالب وحفظه'}
            </button>
          </div>
        </form>
      )}

      {/* Default Operation Mapping Grid */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#172C46] dark:text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#C6A66B]" />
              ربط القوالب المفعّلة بأنواع العمليات (الافتراضي لكل عملية)
            </h3>
            <p className="text-xs text-[#172C46]/60 dark:text-slate-400">
              اختر القالب المستخدم تلقائياً عند تنفيذ كل نوع عملية في المحفظة.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {ALL_OPERATIONS.map((op) => {
            const meta = SMS_OPERATION_META[op];
            const opTemplates = templates.filter((t) => t.operationType === op);
            const activeDefault = opTemplates.find((t) => t.isDefault);
            const resolved = resolveTemplateForOperation(templates, op);
            const allDisabled = opTemplates.length > 0 && opTemplates.every((t) => !t.enabled);

            return (
              <div
                key={op}
                className="p-3.5 rounded-xl border border-[#172C46]/10 dark:border-white/10 bg-[#F8F7F3] dark:bg-[#0B1523] space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#172C46] dark:text-white">{meta.labelAr}</span>
                  <span
                    className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                      allDisabled
                        ? 'bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/25'
                        : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                    }`}
                  >
                    {allDisabled ? 'معطّل لهذا النوع' : 'مفعّل'}
                  </span>
                </div>
                <select
                  value={activeDefault?.templateId || resolved.templateId}
                  disabled={busy || opTemplates.length === 0}
                  onChange={async (e) => {
                    const target = opTemplates.find((t) => t.templateId === e.target.value);
                    if (!target) return;
                    setBusy(true);
                    try {
                      await setDefaultSmsTemplateForOperation({
                        template: target,
                        adminUid,
                        adminEmail,
                        adminRole,
                      });
                      onNotice({
                        ok: true,
                        msg: `تم اعتماد القالب «${target.name}» للعملية «${meta.shortLabelAr}»`,
                      });
                    } catch (err) {
                      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر تغيير القالب الافتراضي' });
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-xs font-semibold"
                >
                  {opTemplates.length === 0 && (
                    <option value={resolved.templateId}>{resolved.name} (افتراضي النظام)</option>
                  )}
                  {opTemplates.map((t) => (
                    <option key={t.templateId} value={t.templateId}>
                      {t.name} {!t.enabled ? '(معطّل — سيتم تفعيله)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      </div>

      {/* Templates Library + Filters */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-[#172C46] dark:text-white">
            مكتبة القوالب المحفوظة ({filteredTemplates.length} من {templates.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث في الاسم أو النص..."
              className="px-3 py-1.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs w-48"
            />
            <select
              value={filterOp}
              onChange={(e) => setFilterOp(e.target.value as 'ALL' | SmsTemplateOperationType)}
              className="px-3 py-1.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
            >
              <option value="ALL">جميع أنواع العمليات</option>
              {ALL_OPERATIONS.map((op) => (
                <option key={op} value={op}>
                  {SMS_OPERATION_META[op].shortLabelAr}
                </option>
              ))}
            </select>
            <select
              value={filterState}
              onChange={(e) => setFilterState(e.target.value as 'ALL' | 'ENABLED' | 'DISABLED')}
              className="px-3 py-1.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
            >
              <option value="ALL">كل الحالات</option>
              <option value="ENABLED">المفعّلة فقط</option>
              <option value="DISABLED">المعطّلة فقط</option>
            </select>
          </div>
        </div>

        <div className="space-y-3">
          {filteredTemplates.map((t) => {
            const delGuard = canDeleteSmsTemplate(t);
            const seg = countSmsSegments(t.body);
            const opMeta = SMS_OPERATION_META[t.operationType];

            return (
              <div
                key={t.templateId}
                className={`p-4 rounded-xl border transition-colors space-y-2.5 ${
                  t.enabled
                    ? 'border-[#172C46]/12 dark:border-white/12 bg-[#F8F7F3] dark:bg-[#0B1523]'
                    : 'border-[#172C46]/10 dark:border-white/10 bg-[#F8F7F3]/50 dark:bg-[#0B1523]/50 opacity-80'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#172C46] dark:text-white">{t.name}</span>
                      <span className="px-2 py-0.5 rounded border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-[10px] font-bold">
                        {opMeta?.labelAr || t.operationType}
                      </span>
                      {t.isDefault && (
                        <span className="px-2 py-0.5 rounded border border-[#C6A66B]/50 bg-[#C6A66B]/15 text-[#172C46] dark:text-[#C6A66B] text-[10px] font-bold">
                          افتراضي العملية
                        </span>
                      )}
                      {t.isSystem && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#172C46]/20 dark:border-white/20 text-[10px] font-semibold text-[#172C46]/70 dark:text-slate-300">
                          <ShieldCheck className="w-3 h-3 text-[#C6A66B]" />
                          قالب نظام
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                          t.enabled
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                            : 'bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/25'
                        }`}
                      >
                        {t.enabled ? 'مفعّل' : 'معطّل'}
                      </span>
                    </div>
                    {t.description && (
                      <p className="text-xs text-[#172C46]/65 dark:text-slate-400">{t.description}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await toggleSmsTemplateEnabled({
                            template: t,
                            enabled: !t.enabled,
                            adminUid,
                            adminEmail,
                            adminRole,
                          });
                          onNotice({
                            ok: true,
                            msg: `${t.enabled ? 'تم تعطيل' : 'تم تفعيل'} القالب «${t.name}»`,
                          });
                        } catch (err) {
                          onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر تغيير الحالة' });
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-[11px] font-semibold hover:border-[#C6A66B]"
                    >
                      {t.enabled ? 'تعطيل' : 'تفعيل'}
                    </button>

                    {!t.isDefault && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await setDefaultSmsTemplateForOperation({
                              template: t,
                              adminUid,
                              adminEmail,
                              adminRole,
                            });
                            onNotice({
                              ok: true,
                              msg: `تم تعيين «${t.name}» كقالب افتراضي لعملية ${opMeta?.shortLabelAr}`,
                            });
                          } catch (err) {
                            onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر تعيين الافتراضي' });
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-[#C6A66B]/40 bg-[#C6A66B]/10 text-[#172C46] dark:text-[#C6A66B] text-[11px] font-bold"
                      >
                        تعيين كافتراضي
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openEditEditor(t)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#172C46] text-white text-[11px] font-semibold hover:bg-[#1f3b5c]"
                    >
                      <Edit3 className="w-3 h-3 text-[#C6A66B]" />
                      تعديل ومعاينة
                    </button>

                    {delGuard.allowed ? (
                      confirmDeleteId === t.templateId ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await deleteUnusedSmsTemplate({
                                  template: t,
                                  adminUid,
                                  adminEmail,
                                  adminRole,
                                });
                                setConfirmDeleteId(null);
                                onNotice({ ok: true, msg: `تم حذف القالب غير المستخدم «${t.name}»` });
                              } catch (err) {
                                onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر الحذف' });
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-[11px] font-bold"
                          >
                            تأكيد الحذف
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1.5 rounded-lg border border-[#172C46]/15 text-[11px]"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(t.templateId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-500/30 text-red-700 dark:text-red-300 text-[11px] font-semibold hover:bg-red-500/10"
                        >
                          <Trash2 className="w-3 h-3" />
                          حذف
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        disabled
                        title={delGuard.reason}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#172C46]/10 dark:border-white/10 text-[#172C46]/40 dark:text-slate-500 text-[11px] cursor-not-allowed"
                      >
                        <Trash2 className="w-3 h-3" />
                        محمي
                      </button>
                    )}
                  </div>
                </div>

                <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-lg p-3 text-xs leading-relaxed text-[#172C46] dark:text-slate-100">
                  {t.body}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#172C46]/65 dark:text-slate-400">
                  <div className="flex flex-wrap items-center gap-2">
                    <span>المتغيرات:</span>
                    {(t.variablesUsed || []).length > 0 ? (
                      t.variablesUsed.map((v) => (
                        <span
                          key={v}
                          className="px-1.5 py-0.5 rounded bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 font-mono-tabular text-[10px]"
                        >
                          {v}
                        </span>
                      ))
                    ) : (
                      <span>نص ثابت بدون متغيرات</span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 font-mono-tabular" dir="ltr">
                    <span>v{t.version || 1}</span>
                    <span>Used: {t.usageCount || 0}</span>
                    <span>
                      {seg.charCount}ch / {seg.segments} SMS
                    </span>
                  </div>
                </div>

                {!delGuard.allowed && delGuard.reason && (
                  <div className="flex items-center gap-1.5 text-[11px] text-[#172C46]/55 dark:text-slate-400">
                    <AlertCircle className="w-3.5 h-3.5 text-[#C6A66B] shrink-0" />
                    <span>{delGuard.reason}</span>
                  </div>
                )}
              </div>
            );
          })}

          {filteredTemplates.length === 0 && (
            <div className="py-10 text-center text-xs text-[#172C46]/55 dark:text-slate-400">
              لا توجد قوالب مطابقة لمعايير التصفية الحالية.
            </div>
          )}
        </div>
      </div>

      {/* Immutable Template Audit Log */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#172C46] dark:text-white flex items-center gap-2">
            <History className="w-4 h-4 text-[#C6A66B]" />
            سجل تعديلات القوالب غير القابل للتغيير ({templateAuditLogs.length})
          </h3>
        </div>
        <div className="max-h-72 overflow-y-auto divide-y divide-[#172C46]/10 dark:divide-white/10 text-xs">
          {templateAuditLogs.map((log) => {
            const act = AUDIT_ACTION_LABELS[log.action] || { label: log.action, cls: 'border-slate-300' };
            return (
              <div key={log.logId} className="py-2.5 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${act.cls}`}>
                      {act.label}
                    </span>
                    <span className="font-bold text-[#172C46] dark:text-white">{log.templateName}</span>
                    <span className="text-[#172C46]/60 dark:text-slate-400">
                      ({SMS_OPERATION_META[log.operationType as SmsTemplateOperationType]?.shortLabelAr || log.operationType})
                    </span>
                  </div>
                  <div className="font-mono-tabular text-[11px] text-[#172C46]/60 dark:text-slate-400" dir="ltr">
                    {log.actorEmail} · {formatAuditDate(log.createdAt)}
                  </div>
                </div>
                {(log.previousBody || log.newBody) && (
                  <div className="text-[11px] text-[#172C46]/70 dark:text-slate-300 bg-[#F8F7F3] dark:bg-[#0B1523] rounded-lg px-2.5 py-1.5">
                    {log.previousBody && log.newBody && log.previousBody !== log.newBody ? (
                      <span>
                        <strong>السابق:</strong> {log.previousBody} <strong>← الجديد:</strong> {log.newBody}
                      </span>
                    ) : (
                      <span>{log.newBody || log.previousBody}</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {templateAuditLogs.length === 0 && (
            <p className="py-6 text-center text-[#172C46]/55 dark:text-slate-400">
              لا توجد تغييرات مسجلة على قوالب الرسائل بعد.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
