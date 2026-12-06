import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { Download, Globe, LogIn, LogOut, Moon, Sun } from 'lucide-react';
import { AdminPortal } from './components/AdminPortal';
import { CitizenApp } from './components/CitizenApp';
import { CitizenOnboarding } from './components/CitizenOnboarding';
import { CorporateWebsite } from './components/CorporateWebsite';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SplashScreen } from './components/SplashScreen';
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

type PortalView = 'website' | 'citizen' | 'admin';

type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }> };

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [portalView, setPortalView] = useState<PortalView>('website');

  const [customerAccount, setCustomerAccount] = useState<CustomerAccountDoc | null>(null);
  const [accountLoaded, setAccountLoaded] = useState(false);
  const [adminRole, setAdminRole] = useState<AdminRole | null>(null);
  const [sysConfig, setSysConfig] = useState<SystemConfigDoc>(DEFAULT_SYSTEM_CONFIG);

  const [darkMode, setDarkMode] = useState(false);
  const [lang, setLang] = useState<'ar' | 'en'>('ar');
  const [authError, setAuthError] = useState('');
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch((error) => console.warn('RUKN offline setup:', error));
      }, { once: true });
    }
    const handleInstallAvailable = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const handleInstalled = () => setInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', handleInstallAvailable);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleInstallAvailable);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const handleInstall = async () => {
    if (!installPrompt) return;
    setInstalling(true);
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') setInstallPrompt(null);
    } finally {
      setInstalling(false);
    }
  };

  // Sync HTML dir/lang and .dark class
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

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

  return (
    <ErrorBoundary>
      {showSplash && <SplashScreen onComplete={handleSplashDone} />}

      <div className="min-h-screen bg-[#F8F7F3] dark:bg-[#0B1523] text-[#172C46] dark:text-slate-100 transition-colors">
        {/* Strict 3-Zone Top Bar Contract */}
        <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#0F1E32]/95 backdrop-blur-md border-b border-[#172C46]/10 dark:border-white/10 no-print">
          <div className="max-w-7xl mx-auto px-4 md:px-6 h-16 flex items-center justify-between gap-8">
            {/* Zone 1: Single-element Wordmark */}
            <button
              onClick={() => setPortalView('website')}
              className="text-lg font-bold tracking-tight text-[#172C46] dark:text-white whitespace-nowrap shrink-0"
            >
              RUKN WALLET
            </button>

            {/* Zone 2: 4 concise single-line text nav links */}
            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#172C46]/75 dark:text-slate-300">
              <button
                onClick={() => setPortalView('website')}
                className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#172C46] dark:hover:text-white ${
                  portalView === 'website' ? 'text-[#172C46] dark:text-[#C6A66B] font-bold' : ''
                }`}
              >
                {lang === 'ar' ? 'الموقع الرسمي' : 'Website'}
              </button>
              <button
                onClick={() => setPortalView('citizen')}
                className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#172C46] dark:hover:text-white ${
                  portalView === 'citizen' ? 'text-[#172C46] dark:text-[#C6A66B] font-bold' : ''
                }`}
              >
                {lang === 'ar' ? 'تطبيق المواطن' : 'Citizen App'}
              </button>
              {isAdmin && (
                <button
                  onClick={() => setPortalView('admin')}
                  className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#172C46] dark:hover:text-white ${
                    portalView === 'admin' ? 'text-[#172C46] dark:text-[#C6A66B] font-bold' : ''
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
                  onClick={handleSignIn}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-semibold hover:bg-[#1f3b5c] transition-colors whitespace-nowrap shrink-0"
                >
                  <LogIn className="w-3.5 h-3.5 text-[#C6A66B]" />
                  {lang === 'ar' ? 'تسجيل الدخول' : 'Sign In'}
                </button>
              ) : (
                <button
                  onClick={handleSignOut}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-xs font-semibold hover:border-[#C6A66B] transition-colors whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5 text-[#C6A66B]" />
                  {lang === 'ar' ? 'تسجيل الخروج' : 'Sign Out'}
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Secondary Workspace Toolbar (Theme, Language & Mobile Switcher) */}
        <div className="border-b border-[#172C46]/5 dark:border-white/5 bg-[#EEF1F5]/70 dark:bg-[#0F1E32]/60 no-print">
          <div className="max-w-7xl mx-auto px-4 md:px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 md:hidden">
              <button
                onClick={() => setPortalView('website')}
                className={`px-3 py-1 rounded-lg font-semibold ${
                  portalView === 'website' ? 'bg-[#172C46] text-white' : ''
                }`}
              >
                الموقع
              </button>
              <button
                onClick={() => setPortalView('citizen')}
                className={`px-3 py-1 rounded-lg font-semibold ${
                  portalView === 'citizen' ? 'bg-[#172C46] text-white' : ''
                }`}
              >
                المواطن
              </button>
              {isAdmin && (
                <button
                  onClick={() => setPortalView('admin')}
                  className={`px-3 py-1 rounded-lg font-semibold ${
                    portalView === 'admin' ? 'bg-[#172C46] text-white' : ''
                  }`}
                >
                  الإدارة
                </button>
              )}
            </div>

            <div className="hidden md:block text-[#172C46]/65 dark:text-slate-400">
              {user ? `المستخدم: ${user.email}` : 'الركن – المنظومة المالية الرقمية المتكاملة'}
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 font-semibold"
              >
                <Globe className="w-3.5 h-3.5 text-[#C6A66B]" />
                {lang === 'ar' ? 'EN / LTR' : 'AR / RTL'}
              </button>
              <button
                onClick={() => setDarkMode(!darkMode)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 font-semibold"
              >
                {darkMode ? <Sun className="w-3.5 h-3.5 text-[#C6A66B]" /> : <Moon className="w-3.5 h-3.5 text-[#172C46]" />}
                {darkMode ? 'الوضع الفاتح' : 'الوضع الداكن'}
              </button>
            </div>
          </div>
        </div>

        {authError && (
          <div className="max-w-3xl mx-auto mt-4 px-4">
            <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-700 dark:text-red-300 text-xs">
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
          <>
            {!authReady ? (
              <div className="py-20 text-center text-sm">جاري التحقق من الجلسة...</div>
            ) : !user ? (
              <div className="max-w-md mx-auto my-14 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-8 text-center space-y-4">
                <img
                  src="/src/assets/images/rukn_brand_emblem_1796218109232.jpg"
                  alt="شعار الركن"
                  referrerPolicy="no-referrer"
                  className="w-16 h-16 mx-auto rounded-2xl object-cover"
                />
                <h2 className="text-xl font-bold">تسجيل الدخول إلى محفظة المواطن</h2>
                <p className="text-xs text-[#172C46]/65 dark:text-slate-400 leading-relaxed">
                  سجّل الدخول بحساب Google الموثق للوصول إلى محفظتك أو لبدء إجراءات فتح حساب جديد والتحقق من الهوية KYC.
                </p>
                <button
                  onClick={handleSignIn}
                  className="w-full py-3 rounded-xl bg-[#172C46] text-white text-sm font-semibold hover:bg-[#1f3b5c]"
                >
                  المتابعة عبر Google Sign-In
                </button>
              </div>
            ) : !accountLoaded ? (
              <div className="py-20 text-center text-sm">جاري تحميل ملف المحفظة من قاعدة البيانات...</div>
            ) : !customerAccount ? (
              <CitizenOnboarding
                uid={user.uid}
                email={user.email || ''}
                displayNameSuggestion={user.displayName || ''}
                registrationEnabled={sysConfig.globalCustomerRegistrationEnabled}
                onCompleted={() => setPortalView('citizen')}
              />
            ) : (
              <CitizenApp
                uid={user.uid}
                email={user.email || ''}
                account={customerAccount}
                lang={lang}
              />
            )}
          </>
        )}

        {portalView === 'admin' && (
          <>
            {!user || !adminRole ? (
              <div className="max-w-md mx-auto my-14 bg-white dark:bg-[#122238] border border-red-500/20 rounded-2xl p-8 text-center space-y-3">
                <h2 className="text-lg font-bold text-red-600 dark:text-red-400">صلاحية إدارية مطلوبة</h2>
                <p className="text-xs text-[#172C46]/70 dark:text-slate-300">
                  لوحة الإدارة والمدير العام مخصصة للموظفين المصرح لهم وفق مصفوفة RBAC فقط.
                </p>
              </div>
            ) : (
              <AdminPortal
                adminUid={user.uid}
                adminEmail={user.email || ''}
                adminRole={adminRole}
              />
            )}
          </>
        )}
      </div>
    </ErrorBoundary>
  );
}
