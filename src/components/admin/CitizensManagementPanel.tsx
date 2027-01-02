import React, { useMemo, useState } from 'react';
import {
  Briefcase,
  Eye,
  Lock,
  Phone,
  Search,
  ShieldCheck,
  Smartphone,
  Unlock,
  UserCheck,
  Wallet as WalletIcon,
} from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { AdminRole, Currency, formatMinorUnits } from '../../lib/ledgerEngine';
import {
  adminToggleWalletStatus,
  revokeAllUserDevices,
  type CashWithdrawalDoc,
  type CustomerAccountDoc,
  type CustomerPrivateProfileDoc,
  type KycCaseDoc,
  type LedgerTransactionDoc,
  type UserSessionDoc,
  type WalletDoc,
} from '../../lib/ruknService';
import {
  PremiumButton,
  PremiumCard,
  PremiumModal,
  StatusBadge,
} from '../ui/RuknDesignSystem';

interface CitizensManagementPanelProps {
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
  canControlOperations: boolean;
  customers: CustomerAccountDoc[];
  wallets: WalletDoc[];
  kycCases: KycCaseDoc[];
  transactions: LedgerTransactionDoc[];
  withdrawals: CashWithdrawalDoc[];
  userSessions: UserSessionDoc[];
  onInspectLimitsDrawer: (cust: CustomerAccountDoc) => void;
  onOpenKycCase: (kycCase: KycCaseDoc) => void;
  onNotice: (notice: { ok: boolean; msg: string }) => void;
}

export const CitizensManagementPanel: React.FC<CitizensManagementPanelProps> = ({
  adminUid,
  adminEmail,
  adminRole,
  canControlOperations,
  customers,
  wallets,
  kycCases,
  transactions,
  withdrawals,
  userSessions,
  onInspectLimitsDrawer,
  onOpenKycCase,
  onNotice,
}) => {
  const [search, setSearch] = useState('');
  const [kycFilter, setKycFilter] = useState<string>('ALL');
  const [busy, setBusy] = useState(false);

  // Detailed Citizen Profile Modal state
  const [profileCustomer, setProfileCustomer] = useState<CustomerAccountDoc | null>(null);
  const [privateProfile, setPrivateProfile] = useState<CustomerPrivateProfileDoc | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [profileTab, setProfileTab] = useState<'PERSONAL' | 'WALLETS' | 'ACTIVITY' | 'SESSIONS'>('PERSONAL');

  const kpis = useMemo(() => {
    const verified = customers.filter((c) => c.kycStatus === 'VERIFIED').length;
    const pendingReview = customers.filter((c) =>
      ['PENDING', 'PHONE_VERIFIED', 'UNDER_REVIEW'].includes(c.kycStatus)
    ).length;
    const suspended = customers.filter((c) =>
      ['SUSPENDED', 'RESTRICTED', 'REJECTED'].includes(c.kycStatus)
    ).length;
    return { total: customers.length, verified, pendingReview, suspended };
  }, [customers]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (kycFilter !== 'ALL' && c.kycStatus !== kycFilter) return false;
      if (!q) return true;
      return (
        c.displayName.toLowerCase().includes(q) ||
        c.accountNumber.toLowerCase().includes(q) ||
        c.walletNumber.toLowerCase().includes(q) ||
        c.username.toLowerCase().includes(q) ||
        c.uid.toLowerCase().includes(q)
      );
    });
  }, [customers, kycFilter, search]);

  const openDetailedProfile = async (cust: CustomerAccountDoc) => {
    setProfileCustomer(cust);
    setProfileTab('PERSONAL');
    setPrivateProfile(null);
    setLoadingProfile(true);
    try {
      const snap = await getDoc(doc(db, 'users', cust.uid, 'private', 'profile'));
      if (snap.exists()) {
        setPrivateProfile(snap.data() as CustomerPrivateProfileDoc);
      }
    } catch {
      // Keep UI safe if private profile cannot be read under restricted staff role
    } finally {
      setLoadingProfile(false);
    }
  };

  const renderKycBadge = (status: string) => {
    if (status === 'VERIFIED') return <StatusBadge tone="success" label="موثق VERIFIED" />;
    if (status === 'UNDER_REVIEW' || status === 'PHONE_VERIFIED') {
      return <StatusBadge tone="warning" label={status === 'UNDER_REVIEW' ? 'قيد المراجعة' : 'الهاتف موثق'} />;
    }
    if (status === 'SUSPENDED' || status === 'REJECTED' || status === 'RESTRICTED') {
      return <StatusBadge tone="danger" label={status} />;
    }
    return <StatusBadge tone="neutral" label={status} />;
  };

  const selectedCustomerWallets = useMemo(
    () => (profileCustomer ? wallets.filter((w) => w.uid === profileCustomer.uid) : []),
    [profileCustomer, wallets]
  );

  const selectedCustomerTxs = useMemo(() => {
    if (!profileCustomer) return [];
    return transactions
      .filter((t) => t.senderUid === profileCustomer.uid || t.recipientUid === profileCustomer.uid)
      .slice(0, 15);
  }, [profileCustomer, transactions]);

  const selectedCustomerWithdrawals = useMemo(() => {
    if (!profileCustomer) return [];
    return withdrawals.filter((w) => w.uid === profileCustomer.uid).slice(0, 10);
  }, [profileCustomer, withdrawals]);

  const selectedCustomerSessions = useMemo(() => {
    if (!profileCustomer) return [];
    return userSessions.filter((s) => s.uid === profileCustomer.uid);
  }, [profileCustomer, userSessions]);

  return (
    <div className="space-y-5 animate-rukn-enter">
      {/* Header & KPIs */}
      <PremiumCard padding="md" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-extrabold text-[#172C46] dark:text-white flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-[#C6A66B]" />
              <span>دليل المواطنين والمحافظ متعددة العملات ({customers.length})</span>
            </h2>
            <p className="text-xs text-[#172C46]/65 dark:text-slate-400 mt-0.5">
              فصل صارم للأرصدة حسب العملة (ILS / USD / JOD) بدون تعديل رصيد مباشر — كافة الحركات تمر عبر دفتر الأستاذ المزدوج.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            <select
              value={kycFilter}
              onChange={(e) => setKycFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321] text-xs font-semibold"
            >
              <option value="ALL">كل حالات KYC</option>
              <option value="VERIFIED">موثق (VERIFIED)</option>
              <option value="UNDER_REVIEW">قيد المراجعة (UNDER_REVIEW)</option>
              <option value="PENDING">بانتظار الإكمال (PENDING)</option>
              <option value="SUSPENDED">موقوف / مجمد (SUSPENDED)</option>
              <option value="REJECTED">مرفوض (REJECTED)</option>
            </select>
            <div className="relative flex-1 md:w-72">
              <Search className="w-3.5 h-3.5 text-[#172C46]/45 dark:text-slate-400 absolute top-1/2 -translate-y-1/2 right-3" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث بالاسم، رقم الحساب، المحفظة..."
                className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321] text-xs"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl bg-[#F8F7F3] dark:bg-[#091321]/70 p-3 border border-[#E2DFD5] dark:border-white/10">
            <div className="text-[#172C46]/60 dark:text-slate-400">إجمالي حسابات المواطنين</div>
            <div className="text-lg font-extrabold font-mono-tabular mt-0.5">{kpis.total}</div>
          </div>
          <div className="rounded-xl bg-[#16865D]/10 p-3 border border-[#16865D]/25">
            <div className="text-[#116948] dark:text-[#4ED29F]">حسابات موثقة VERIFIED</div>
            <div className="text-lg font-extrabold font-mono-tabular mt-0.5">{kpis.verified}</div>
          </div>
          <div className="rounded-xl bg-[#D69A35]/10 p-3 border border-[#D69A35]/25">
            <div className="text-[#8F6012] dark:text-[#F2C36B]">بانتظار المراجعة</div>
            <div className="text-lg font-extrabold font-mono-tabular mt-0.5">{kpis.pendingReview}</div>
          </div>
          <div className="rounded-xl bg-[#D64C55]/10 p-3 border border-[#D64C55]/25">
            <div className="text-[#A62B34] dark:text-[#F58B92]">مقيدة / موقوفة</div>
            <div className="text-lg font-extrabold font-mono-tabular mt-0.5">{kpis.suspended}</div>
          </div>
        </div>
      </PremiumCard>

      {/* Directory List */}
      <div className="space-y-3">
        {filteredCustomers.map((cust) => {
          const custWallets = wallets.filter((w) => w.uid === cust.uid);
          const relatedKyc = kycCases.find((k) => k.uid === cust.uid);

          return (
            <PremiumCard key={cust.uid} padding="md" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-extrabold text-sm text-[#172C46] dark:text-white">
                      {cust.displayName}
                    </span>
                    {renderKycBadge(cust.kycStatus)}
                  </div>
                  <div className="text-xs font-mono-tabular text-[#172C46]/65 dark:text-slate-400 mt-0.5" dir="ltr">
                    {cust.accountNumber} · {cust.walletNumber} · @{cust.username}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <PremiumButton
                    variant="gold"
                    size="sm"
                    onClick={() => openDetailedProfile(cust)}
                    icon={<Eye className="w-3.5 h-3.5" />}
                  >
                    ملف المواطن التفصيلي
                  </PremiumButton>
                  <PremiumButton
                    variant="primary"
                    size="sm"
                    onClick={() => onInspectLimitsDrawer(cust)}
                  >
                    إدارة الحدود والتجميد
                  </PremiumButton>
                  {relatedKyc && (
                    <PremiumButton
                      variant="outline"
                      size="sm"
                      onClick={() => onOpenKycCase(relatedKyc)}
                    >
                      مراجعة KYC
                    </PremiumButton>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {(['ILS', 'USD', 'JOD'] as Currency[]).map((cur) => {
                  const w = custWallets.find((x) => x.currency === cur);
                  if (!w) return null;
                  const isFrozen = w.status !== 'ACTIVE';
                  return (
                    <div
                      key={w.walletId}
                      className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#091321]/75 border border-[#E2DFD5] dark:border-white/10 text-xs flex items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-mono-tabular font-bold text-[#C6A66B]">
                          {cur} · {w.status}
                        </div>
                        <div className="font-mono-tabular font-extrabold text-sm mt-0.5 text-[#172C46] dark:text-white">
                          {formatMinorUnits(w.personalAvailableMinor + w.aidAvailableMinor, cur)}
                        </div>
                        <div className="text-[10px] text-[#172C46]/60 dark:text-slate-400">
                          شخصي: {formatMinorUnits(w.personalAvailableMinor, cur)} · مساعدات: {formatMinorUnits(w.aidAvailableMinor, cur)}
                        </div>
                      </div>
                      {canControlOperations && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await adminToggleWalletStatus({
                                walletId: w.walletId,
                                targetUid: cust.uid,
                                newStatus: isFrozen ? 'ACTIVE' : 'FROZEN',
                                adminUid,
                                adminEmail,
                                adminRole,
                                reason: isFrozen
                                  ? 'إعادة تفعيل المحفظة من الإدارة'
                                  : 'تجميد احترازي من الإدارة',
                              });
                              onNotice({
                                ok: true,
                                msg: `تم ${isFrozen ? 'تفعيل' : 'تجميد'} محفظة ${cur} للعميل ${cust.displayName}`,
                              });
                            } catch (err) {
                              onNotice({
                                ok: false,
                                msg: err instanceof Error ? err.message : 'تعذر تعديل حالة المحفظة',
                              });
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold ${
                            isFrozen
                              ? 'bg-[#16865D] text-white'
                              : 'border border-[#D64C55]/35 text-[#D64C55] hover:bg-[#D64C55]/10'
                          }`}
                        >
                          {isFrozen ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                          {isFrozen ? 'تفعيل' : 'تجميد'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </PremiumCard>
          );
        })}

        {filteredCustomers.length === 0 && (
          <PremiumCard padding="lg" className="text-center text-sm text-[#172C46]/60 dark:text-slate-400">
            لا توجد حسابات مطابقة لمعايير البحث أو التصفية.
          </PremiumCard>
        )}
      </div>

      {/* Detailed Citizen Profile Modal */}
      <PremiumModal
        open={Boolean(profileCustomer)}
        onClose={() => setProfileCustomer(null)}
        title={`ملف المواطن الكامل — ${profileCustomer?.displayName || ''}`}
        size="xl"
      >
        {profileCustomer && (
          <div className="space-y-5 text-xs">
            {/* Sub-header & Modal Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E2DFD5] dark:border-white/10">
              <div className="flex flex-wrap items-center gap-2">
                {renderKycBadge(profileCustomer.kycStatus)}
                <span className="font-mono-tabular text-[#172C46]/70 dark:text-slate-300" dir="ltr">
                  {profileCustomer.accountNumber} · {profileCustomer.walletNumber}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'PERSONAL', label: 'البيانات الشخصية والاسم الرباعي EN' },
                  { id: 'WALLETS', label: 'المحافظ متعددة العملات' },
                  { id: 'ACTIVITY', label: 'الحركات والسحوبات' },
                  { id: 'SESSIONS', label: 'الجلسات والأجهزة' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setProfileTab(tab.id as typeof profileTab)}
                    className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                      profileTab === tab.id
                        ? 'bg-[#172C46] text-[#D8BD82]'
                        : 'bg-[#F8F7F3] dark:bg-[#091321] text-[#172C46] dark:text-slate-300'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Tab 1: Personal + 4-part English Name */}
            {profileTab === 'PERSONAL' && (
              <div className="space-y-4">
                {loadingProfile ? (
                  <div className="py-6 text-center text-[#172C46]/65 dark:text-slate-400">
                    جارٍ جلب الملف الشخصي المعزول (PII Vault)...
                  </div>
                ) : privateProfile ? (
                  <>
                    {/* 4-Part English Name Banner */}
                    <div className="rounded-xl bg-[#172C46] text-white p-4 border border-[#C6A66B]/35 space-y-2">
                      <div className="text-[11px] font-bold text-[#D8BD82]">
                        الاسم الرباعي الكامل بالإنجليزية (Full Name in English — Four Parts)
                      </div>
                      <div className="text-base font-extrabold tracking-wide" dir="ltr">
                        {privateProfile.fullNameEn ||
                          [
                            privateProfile.firstNameEn,
                            privateProfile.fatherNameEn,
                            privateProfile.grandfatherNameEn,
                            privateProfile.familyNameEn,
                          ]
                            .filter(Boolean)
                            .join(' ') ||
                          'غير مدخل بعد'}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px]" dir="ltr">
                        <div className="bg-white/10 rounded-lg px-2.5 py-1.5">
                          <span className="text-white/60 block">First Name</span>
                          <strong>{privateProfile.firstNameEn || '—'}</strong>
                        </div>
                        <div className="bg-white/10 rounded-lg px-2.5 py-1.5">
                          <span className="text-white/60 block">Father's Name</span>
                          <strong>{privateProfile.fatherNameEn || '—'}</strong>
                        </div>
                        <div className="bg-white/10 rounded-lg px-2.5 py-1.5">
                          <span className="text-white/60 block">Grandfather's Name</span>
                          <strong>{privateProfile.grandfatherNameEn || '—'}</strong>
                        </div>
                        <div className="bg-white/10 rounded-lg px-2.5 py-1.5">
                          <span className="text-white/60 block">Family Name</span>
                          <strong>{privateProfile.familyNameEn || '—'}</strong>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="rounded-xl bg-[#F8F7F3] dark:bg-[#091321]/70 p-3 border border-[#E2DFD5] dark:border-white/10 space-y-1.5">
                        <div className="font-bold text-[#C6A66B] flex items-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>الهوية والبيانات الأساسية</span>
                        </div>
                        <div>الاسم بالعربية: <strong>{privateProfile.fullName}</strong></div>
                        <div>رقم الهوية: <strong dir="ltr">{privateProfile.nationalId}</strong></div>
                        <div>تاريخ الميلاد: <strong dir="ltr">{privateProfile.birthDate}</strong></div>
                        <div>الجنس: <strong>{privateProfile.gender === 'MALE' ? 'ذكر' : 'أنثى'}</strong></div>
                        <div>الجنسية: <strong>{privateProfile.nationality || 'فلسطيني'}</strong></div>
                        <div>مكان الميلاد: <strong>{privateProfile.placeOfBirth || '—'}</strong></div>
                        <div>الحالة الاجتماعية: <strong>{privateProfile.maritalStatus || '—'}</strong></div>
                      </div>

                      <div className="rounded-xl bg-[#F8F7F3] dark:bg-[#091321]/70 p-3 border border-[#E2DFD5] dark:border-white/10 space-y-1.5">
                        <div className="font-bold text-[#C6A66B] flex items-center gap-1.5">
                          <Phone className="w-3.5 h-3.5" />
                          <span>الاتصال والعنوان السكني</span>
                        </div>
                        <div>الجوال الموثق: <strong dir="ltr">{privateProfile.phoneE164}</strong></div>
                        <div>حالة توثيق الجوال: <strong>{privateProfile.phoneVerified ? 'موثق' : 'غير موثق'}</strong></div>
                        <div>الشبكة: <strong>{privateProfile.telecomOperator || '—'}</strong></div>
                        <div>البريد الإلكتروني: <strong dir="ltr">{privateProfile.email || '—'}</strong></div>
                        <div>المحافظة / المدينة: <strong>{privateProfile.city}</strong></div>
                        <div>الحي / المنطقة: <strong>{privateProfile.district || '—'}</strong></div>
                        <div>العنوان: <strong>{privateProfile.address || '—'}</strong></div>
                      </div>

                      <div className="rounded-xl bg-[#F8F7F3] dark:bg-[#091321]/70 p-3 border border-[#E2DFD5] dark:border-white/10 space-y-1.5">
                        <div className="font-bold text-[#C6A66B] flex items-center gap-1.5">
                          <Briefcase className="w-3.5 h-3.5" />
                          <span>العمل والدخل والقيود</span>
                        </div>
                        <div>الحالة الوظيفية: <strong>{privateProfile.employmentStatus || '—'}</strong></div>
                        <div>المهنة: <strong>{privateProfile.occupation || '—'}</strong></div>
                        <div>جهة العمل: <strong>{privateProfile.employerName || '—'}</strong></div>
                        <div>مصدر الدخل: <strong>{privateProfile.sourceOfIncome || '—'}</strong></div>
                        <div>إشعارات SMS: <strong>{profileCustomer.smsSubscriptionConsent ? 'مشترك' : 'غير مشترك'}</strong></div>
                        <div>إظهار الرصيد بـ SMS: <strong>{profileCustomer.balanceInSmsConsent ? 'موافق' : 'مقيد'}</strong></div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="rounded-xl bg-[#D69A35]/10 text-[#8F6012] dark:text-[#F2C36B] p-4 border border-[#D69A35]/30">
                    لا توجد صلاحية كافية لعرض الملف الشخصي المعزول أو لم يُستكمل ملف الهوية بعد.
                  </div>
                )}
              </div>
            )}

            {/* Tab 2: Multi-Currency Wallets Breakdown */}
            {profileTab === 'WALLETS' && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {selectedCustomerWallets.map((w) => (
                  <div
                    key={w.walletId}
                    className="rounded-xl bg-[#F8F7F3] dark:bg-[#091321]/75 p-4 border border-[#C6A66B]/30 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-sm text-[#172C46] dark:text-white flex items-center gap-1.5">
                        <WalletIcon className="w-4 h-4 text-[#C6A66B]" />
                        {w.currency}
                      </span>
                      <StatusBadge tone={w.status === 'ACTIVE' ? 'success' : 'danger'} label={w.status} />
                    </div>
                    <div className="space-y-1 font-mono-tabular">
                      <div className="flex justify-between">
                        <span className="text-[#172C46]/65 dark:text-slate-400">متاح شخصي:</span>
                        <strong>{formatMinorUnits(w.personalAvailableMinor, w.currency)}</strong>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#172C46]/65 dark:text-slate-400">محجوز / معلق:</span>
                        <strong>
                          {formatMinorUnits(w.personalReservedMinor + w.personalPendingMinor, w.currency)}
                        </strong>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#172C46]/65 dark:text-slate-400">متاح مساعدات:</span>
                        <strong>{formatMinorUnits(w.aidAvailableMinor, w.currency)}</strong>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#172C46]/65 dark:text-slate-400">مساعدات مقيدة:</span>
                        <strong>{formatMinorUnits(w.aidRestrictedMinor, w.currency)}</strong>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Tab 3: Activity & Withdrawals */}
            {profileTab === 'ACTIVITY' && (
              <div className="space-y-3 max-h-80 overflow-y-auto">
                {selectedCustomerTxs.length === 0 && selectedCustomerWithdrawals.length === 0 ? (
                  <div className="py-6 text-center text-[#172C46]/60 dark:text-slate-400">
                    لا توجد حركات مالية أو سحوبات مسجلة لهذا المواطن حتى الآن.
                  </div>
                ) : (
                  <>
                    {selectedCustomerTxs.map((tx) => (
                      <div
                        key={tx.txId}
                        className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#091321]/70 border border-[#E2DFD5] dark:border-white/10 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <div className="font-bold">
                            {tx.type} · <span className="font-mono-tabular">{tx.referenceNumber}</span>
                          </div>
                          <div className="text-[11px] text-[#172C46]/65 dark:text-slate-400">
                            {tx.senderUid === profileCustomer.uid ? 'صادر' : 'وارد'} · الحالة: {tx.status}
                          </div>
                        </div>
                        <div className="font-mono-tabular font-extrabold">
                          {formatMinorUnits(tx.amountMinor, tx.currency)}
                        </div>
                      </div>
                    ))}
                    {selectedCustomerWithdrawals.map((wd) => (
                      <div
                        key={wd.withdrawalId}
                        className="p-3 rounded-xl bg-[#C6A66B]/10 border border-[#C6A66B]/30 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <div className="font-bold">سحب نقدي عبر الوكيل: {wd.agentName}</div>
                          <div className="text-[11px] text-[#172C46]/65 dark:text-slate-400">
                            الحالة: {wd.status}
                          </div>
                        </div>
                        <div className="font-mono-tabular font-extrabold">
                          {formatMinorUnits(wd.amountMinor, wd.currency)}
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}

            {/* Tab 4: Device Sessions */}
            {profileTab === 'SESSIONS' && (
              <div className="space-y-2.5">
                {selectedCustomerSessions.length === 0 ? (
                  <div className="py-5 text-center text-[#172C46]/60 dark:text-slate-400">
                    لا توجد جلسات مسجلة لهذا الحساب.
                  </div>
                ) : (
                  selectedCustomerSessions.map((s) => (
                    <div
                      key={s.sessionId}
                      className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-[#091321]/70 border border-[#E2DFD5] dark:border-white/10 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2">
                        <Smartphone className="w-4 h-4 text-[#C6A66B]" />
                        <div>
                          <div className="font-bold">{s.deviceLabel}</div>
                          <div className="text-[11px] text-[#172C46]/60 dark:text-slate-400" dir="ltr">
                            {s.osFamily} · {s.browserFamily} · {s.ipMasked || '—'}
                          </div>
                        </div>
                      </div>
                      <StatusBadge
                        tone={s.status === 'ACTIVE' ? 'success' : 'neutral'}
                        label={s.status}
                      />
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Footer Quick Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E2DFD5] dark:border-white/10">
              <div className="flex flex-wrap gap-2">
                <PremiumButton
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    const target = profileCustomer;
                    setProfileCustomer(null);
                    onInspectLimitsDrawer(target);
                  }}
                >
                  تعديل الحدود أو تجميد الحساب
                </PremiumButton>
                {canControlOperations && (
                  <PremiumButton
                    variant="danger"
                    size="sm"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await revokeAllUserDevices(profileCustomer.uid);
                        onNotice({
                          ok: true,
                          msg: `تم إنهاء كافة جلسات المواطن ${profileCustomer.displayName}`,
                        });
                      } catch (err) {
                        onNotice({
                          ok: false,
                          msg: err instanceof Error ? err.message : 'تعذر إنهاء الجلسات',
                        });
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    طرد كافة الأجهزة
                  </PremiumButton>
                )}
              </div>
              <PremiumButton variant="ghost" size="sm" onClick={() => setProfileCustomer(null)}>
                إغلاق
              </PremiumButton>
            </div>
          </div>
        )}
      </PremiumModal>
    </div>
  );
};
