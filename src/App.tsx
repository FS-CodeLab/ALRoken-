import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { Globe, LogIn, LogOut, Monitor, Moon, Sun } from 'lucide-react';
import { AppUpdateGate } from './components/AppUpdateGate';
import { CorporateWebsite } from './components/CorporateWebsite';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator, PWAInstallButton, SWUpdatePrompt } from './components/PWAControls';
import { SplashScreen } from './components/SplashScreen';
import { NabdLogo } from './components/nabd/NabdLogo';
import { LoadingSkeleton, PremiumCard } from './components/ui/RuknDesignSystem';
import { isCitizenApkRuntime } from './lib/appVersion';
import {
  OperationType,
  ROOT_ADMIN_EMAIL,
  auth,
  db,
  handleFirestoreError,
  signInWithGoogle,
  signOutUser,
  testConnection,
} from './lib/firebase';
import { AdminRole } from './lib/ledgerEngine';
import {
  CustomerAccountDoc,
  DEFAULT_SYSTEM_CONFIG,
  SystemConfigDoc,
  bootstrapSystemDefaults,
} from './lib/ruknService';
import { useRuknTheme } from './lib/theme';

const CitizenApp = lazy(() =>
  import('./components/CitizenApp').then((m) => ({ default: m.CitizenApp }))
);
const CitizenOnboarding = lazy(() =>
  import('./components/CitizenOnboarding').then((m) => ({ default: m.CitizenOnboarding }))
);
const AdminPortal = lazy(() =>
  import('./components/AdminPortal').then((m) => ({ default: m.AdminPortal }))
);
const DeveloperPortalView = lazy(() =>
  import('./components/DeveloperPortalView').then((m) => ({ default: m.DeveloperPortalView }))
);

type PortalView = 'website' | 'citizen' | 'admin' | 'developer';

const PortalLoadingFallback: React.FC<{ label?: string }> = ({ label = 'جاري تحميل المنظومة...' }) => (
  <div className="max-w-4xl mx-auto px-4 py-12">
    <PremiumCard padding="lg" className="space-y-4">
      <p className="text-sm font-bold text-[#172C46] dark:text-[#D8BD82]">{label}</p>
      <LoadingSkeleton lines={4} height="h-5" />
    </PremiumCard>
  </div>
);

export default function App() {
  const citizenApkOnly = isCitizenApkRuntime();
  const [showSplash, setShowSplash] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [portalView, setPortalView] = useState<PortalView>(citizenApkOnly ? 'citizen' : 'website');

  const [customerAccount, setCustomerAccount] = useState<CustomerAccountDoc | null>(null);
  const [accountLoaded, setAccountLoaded] = useState(false);
  const [adminRole, setAdminRole] = useState<AdminRole | null>(null);
  const [sysConfig, setSysConfig] = useState<SystemConfigDoc>(DEFAULT_SYSTEM_CONFIG);

  const { themeMode, cycleThemeMode } = useRuknTheme();
  const [lang, setLang] = useState<'ar' | 'en'>(() => {
    try {
      const saved = typeof window !== 'undefined' ? window.localStorage.getItem('rukn_preferred_lang') : null;
      return saved === 'en' ? 'en' : 'ar';
    } catch {
      return 'ar';
    }
  });
  const [authError, setAuthError] = useState('');

  // Sync HTML dir/lang & persist preferred language
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    try {
      window.localStorage.setItem('rukn_preferred_lang', lang);
    } catch {
      // ignore storage errors
    }
  }, [lang]);

  // Boot check: Firestore connectivity + Auth listener
  useEffect(() => {
    testConnection();
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);

      if (!firebaseUser) {
        setCustomerAccount(null);
        setAccountLoaded(false);
        setAdminRole(null);
        return;
      }

      // Check admin status
      const isRoot = firebaseUser.email === ROOT_ADMIN_EMAIL && firebaseUser.emailVerified;
      if (isRoot) {
        setAdminRole('SUPER_ADMIN');
        await bootstrapSystemDefaults(firebaseUser.uid, firebaseUser.email || ROOT_ADMIN_EMAIL);
      } else {
        try {
          const admSnap = await getDoc(doc(db, 'admins', firebaseUser.uid));
          if (admSnap.exists() && admSnap.data().active) {
            setAdminRole(admSnap.data().role as AdminRole);
          } else {
            setAdminRole(null);
          }
        } catch {
          setAdminRole(null);
        }
      }
    });

    return () => unsub();
  }, []);

  // Listen to citizen account & global system config when authenticated
  useEffect(() => {
    if (!user) return;
    const unsubUser = onSnapshot(
      doc(db, 'users', user.uid),
      (snap) => {
        setCustomerAccount(snap.exists() ? (snap.data() as CustomerAccountDoc) : null);
        setAccountLoaded(true);
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${user.uid}`)
    );

    const unsubCfg = onSnapshot(
      doc(db, 'system_config', 'global'),
      (snap) => {
        if (snap.exists()) setSysConfig(snap.data() as SystemConfigDoc);
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'system_config/global')
    );

    return () => {
      unsubUser();
      unsubCfg();
    };
  }, [user]);

  const handleSplashDone = useCallback(() => {
    setShowSplash(false);
  }, []);

  const handleSignIn = async () => {
    setAuthError('');
    try {
      await signInWithGoogle();
      setPortalView('citizen');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'تعذر تسجيل الدخول عبر Google');
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
    setPortalView('website');
  };

  const isAdmin = Boolean(adminRole);

  const themeIcon =
    themeMode === 'dark' ? (
      <Moon className="w-3.5 h-3.5 text-[#C6A66B]" />
    ) : themeMode === 'auto' ? (
      <Monitor className="w-3.5 h-3.5 text-[#C6A66B]" />
    ) : (
      <Sun className="w-3.5 h-3.5 text-[#172C46] dark:text-[#C6A66B]" />
    );

  const themeLabel =
    themeMode === 'dark'
      ? lang === 'ar'
        ? 'داكن'
        : 'Dark'
      : themeMode === 'auto'
      ? lang === 'ar'
        ? 'تلقائي'
        : 'Auto'
      : lang === 'ar'
      ? 'فاتح'
      : 'Light';

  return (
    <ErrorBoundary>
      {showSplash && <SplashScreen onComplete={handleSplashDone} />}

      <div className="min-h-screen bg-[#F7FAFC] dark:bg-[#071525] text-[#0F2942] dark:text-[#F1F5F9] transition-colors">
        <OfflineIndicator lang={lang} />

        {/* Strict 3-Zone Top Bar Contract */}
        <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#0F2942]/95 backdrop-blur-md border-b border-[#E5E7EB] dark:border-sky-400/20 no-print">
          <div className="max-w-7xl mx-auto px-4 md:px-6 h-16 flex items-center justify-between gap-6">
            {/* Zone 1: NABD CASH Logo */}
            <button
              type="button"
              onClick={() => setPortalView(citizenApkOnly ? 'citizen' : 'website')}
              className="whitespace-nowrap shrink-0"
              aria-label="NABD CASH – نبض كاش"
            >
              <NabdLogo variant="horizontal" size="sm" />
            </button>

            {/* Zone 2: Concise single-line nav links */}
            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#172C46]/75 dark:text-slate-300">
              {!citizenApkOnly && (
                <button
                  type="button"
                  onClick={() => setPortalView('website')}
                  className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#172C46] dark:hover:text-white ${
                    portalView === 'website' ? 'text-[#172C46] dark:text-[#D8BD82] font-bold' : ''
                  }`}
                >
                  {lang === 'ar' ? 'الموقع الرسمي' : 'Website'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setPortalView('citizen')}
                className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#172C46] dark:hover:text-white ${
                  portalView === 'citizen' ? 'text-[#172C46] dark:text-[#D8BD82] font-bold' : ''
                }`}
              >
                {lang === 'ar' ? 'تطبيق المواطن' : 'Citizen App'}
              </button>
              {!citizenApkOnly && isAdmin && (
                <button
                  type="button"
                  onClick={() => setPortalView('admin')}
                  className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#172C46] dark:hover:text-white ${
                    portalView === 'admin' ? 'text-[#172C46] dark:text-[#D8BD82] font-bold' : ''
                  }`}
                >
                  {lang === 'ar' ? 'لوحة الإدارة' : 'Admin Portal'}
                </button>
              )}
              <a
                href="https://wa.me/970594344675"
                target="_blank"
                rel="noreferrer"
                className="whitespace-nowrap shrink-0 transition-colors hover:text-[#172C46] dark:hover:text-white"
              >
                {lang === 'ar' ? 'الدعم 0594344675' : 'Support'}
              </a>
            </nav>

            {/* Zone 3: Single Primary Action */}
            <div className="shrink-0">
              {!user ? (
                <button
                  type="button"
                  onClick={handleSignIn}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0"
                >
                  <LogIn className="w-3.5 h-3.5 text-sky-200" />
                  {lang === 'ar' ? 'تسجيل الدخول' : 'Sign In'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#E5E7EB] dark:border-sky-400/30 text-xs font-bold hover:border-[#0EA5E9] transition-colors whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5 text-[#0EA5E9]" />
                  {lang === 'ar' ? 'تسجيل الخروج' : 'Sign Out'}
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Secondary Workspace Toolbar (Theme Light/Dark/Auto, Language, PWA Install & Mobile Switcher) */}
        <div className="border-b border-[#E5E7EB] dark:border-sky-400/15 bg-white/75 dark:bg-[#0F2942]/70 no-print">
          <div className="max-w-7xl mx-auto px-4 md:px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 md:hidden">
              {!citizenApkOnly && (
                <button
                  type="button"
                  onClick={() => setPortalView('website')}
                  className={`px-3 py-1.5 rounded-lg font-bold whitespace-nowrap ${
                    portalView === 'website' ? 'bg-[#1D4ED8] text-white' : ''
                  }`}
                >
                  الموقع
                </button>
              )}
              <button
                type="button"
                onClick={() => setPortalView('citizen')}
                className={`px-3 py-1.5 rounded-lg font-bold whitespace-nowrap ${
                  portalView === 'citizen' ? 'bg-[#1D4ED8] text-white' : ''
                }`}
              >
                المواطن
              </button>
              {!citizenApkOnly && isAdmin && (
                <button
                  type="button"
                  onClick={() => setPortalView('admin')}
                  className={`px-3 py-1.5 rounded-lg font-bold whitespace-nowrap ${
                    portalView === 'admin' ? 'bg-[#1D4ED8] text-white' : ''
                  }`}
                >
                  الإدارة
                </button>
              )}
            </div>

            <div className="hidden md:block text-[#64748B] dark:text-slate-300">
              {user ? `المستخدم: ${user.email}` : 'نبض كاش... عالمك المالي والخدمات الرقمية بين يديك.'}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <PWAInstallButton lang={lang} />
              <button
                type="button"
                onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#071525] border border-[#E5E7EB] dark:border-sky-400/25 font-bold whitespace-nowrap"
              >
                <Globe className="w-3.5 h-3.5 text-[#0EA5E9]" />
                {lang === 'ar' ? 'EN / LTR' : 'AR / RTL'}
              </button>
              <button
                type="button"
                onClick={cycleThemeMode}
                title="تبديل المظهر: فاتح / داكن / تلقائي"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#071525] border border-[#E5E7EB] dark:border-sky-400/25 font-bold whitespace-nowrap"
              >
                {themeIcon}
                <span>{themeLabel}</span>
              </button>
            </div>
          </div>
        </div>

        {authError && (
          <div className="max-w-3xl mx-auto mt-4 px-4">
            <div className="p-3.5 rounded-xl bg-[#D64C55]/10 border border-[#D64C55]/30 text-[#A62B34] dark:text-[#F58B92] text-xs font-semibold">
              {authError}
            </div>
          </div>
        )}

        {/* Active Portal Rendering */}
        {portalView === 'website' && (
          <CorporateWebsite
            onLaunchCitizen={() => {
              if (!user) {
                handleSignIn();
              } else {
                setPortalView('citizen');
              }
            }}
            onLaunchAdmin={() => setPortalView('admin')}
            isAuthenticated={Boolean(user)}
            isAdmin={isAdmin}
            lang={lang}
          />
        )}

        {portalView === 'citizen' && (
          <AppUpdateGate sysConfig={sysConfig} lang={lang}>
            {!authReady ? (
              <PortalLoadingFallback label={lang === 'ar' ? 'جاري التحقق من الجلسة...' : 'Verifying session...'} />
            ) : !user ? (
              <div className="max-w-md mx-auto my-14 bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/25 rounded-2xl p-8 text-center space-y-4 shadow-lg">
                <div className="flex justify-center">
                  <NabdLogo variant="icon" size="lg" />
                </div>
                <h2 className="text-xl font-extrabold text-[#0F2942] dark:text-white">
                  {lang === 'ar' ? 'تسجيل الدخول إلى نبض كاش' : 'Sign In to NABD CASH'}
                </h2>
                <p className="text-xs text-[#64748B] dark:text-slate-300 leading-relaxed">
                  {lang === 'ar'
                    ? 'سجّل الدخول بحساب Google الموثق للوصول إلى محفظتك، الخدمات الرقمية، الاشتراكات، أو بدء التحقق من الهوية KYC.'
                    : 'Sign in with a verified Google account to access your wallet, digital services, or KYC onboarding.'}
                </p>
                <button
                  type="button"
                  onClick={handleSignIn}
                  className="w-full py-3 rounded-xl bg-gradient-to-l from-[#1D4ED8] to-[#0EA5E9] text-white text-sm font-bold hover:opacity-95 transition-opacity"
                >
                  {lang === 'ar' ? 'المتابعة عبر Google Sign-In' : 'Continue with Google Sign-In'}
                </button>
              </div>
            ) : !accountLoaded ? (
              <PortalLoadingFallback label={lang === 'ar' ? 'جاري تحميل ملف المحفظة من قاعدة البيانات...' : 'Loading wallet profile...'} />
            ) : !customerAccount ? (
              <Suspense fallback={<PortalLoadingFallback label={lang === 'ar' ? 'جاري تحميل معالج التسجيل...' : 'Loading registration wizard...'} />}>
                <CitizenOnboarding
                  uid={user.uid}
                  email={user.email || ''}
                  displayNameSuggestion={user.displayName || ''}
                  registrationEnabled={sysConfig.globalCustomerRegistrationEnabled}
                  lang={lang}
                  onCompleted={() => setPortalView('citizen')}
                />
              </Suspense>
            ) : (
              <Suspense fallback={<PortalLoadingFallback label={lang === 'ar' ? 'جاري فتح محفظة المواطن...' : 'Opening Citizen Wallet...'} />}>
                <CitizenApp
                  uid={user.uid}
                  email={user.email || ''}
                  account={customerAccount}
                  lang={lang}
                />
              </Suspense>
            )}
          </AppUpdateGate>
        )}

        {portalView === 'admin' && (
          <>
            {!user || !adminRole ? (
              <div className="max-w-md mx-auto my-14 bg-white dark:bg-[#0F1E32] border border-[#D64C55]/30 rounded-2xl p-8 text-center space-y-3 shadow-lg">
                <h2 className="text-lg font-extrabold text-[#D64C55]">صلاحية إدارية مطلوبة</h2>
                <p className="text-xs text-[#718096] dark:text-[#CBD5E1]">
                  لوحة الإدارة والمدير العام مخصصة للموظفين المصرح لهم وفق مصفوفة RBAC فقط.
                </p>
              </div>
            ) : (
              <Suspense fallback={<PortalLoadingFallback label="جاري تحميل لوحة الإدارة والمدير العام..." />}>
                <AdminPortal
                  adminUid={user.uid}
                  adminEmail={user.email || ''}
                  adminRole={adminRole}
                  onOpenDeveloperPortal={() => setPortalView('developer')}
                />
              </Suspense>
            )}
          </>
        )}

        {portalView === 'developer' && (
          <>
            {!user || !adminRole ? (
              <div className="max-w-md mx-auto my-14 bg-white dark:bg-[#0F1E32] border border-[#D64C55]/30 rounded-2xl p-8 text-center space-y-3 shadow-lg">
                <h2 className="text-lg font-extrabold text-[#D64C55]">صلاحية إدارية مطلوبة</h2>
                <p className="text-xs text-[#718096] dark:text-[#CBD5E1]">
                  الوصول إلى بوابة المطورين والـ API يتم حصراً من داخل لوحة الإدارة.
                </p>
              </div>
            ) : (
              <Suspense fallback={<PortalLoadingFallback label={lang === 'ar' ? 'جاري تحميل بوابة المطورين والـ API...' : 'Loading Developer Portal...'} />}>
                <DeveloperPortalView
                  lang={lang}
                  onBack={() => setPortalView('admin')}
                />
              </Suspense>
            )}
          </>
        )}

        <SWUpdatePrompt lang={lang} />
      </div>
    </ErrorBoundary>
  );
}
