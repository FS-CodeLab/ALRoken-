# دليل تحويل تطبيق المواطن إلى APK ورفعه عبر GitHub Releases
**AL RUKN Citizen Wallet (`ps.alrukn.wallet.citizen`)**

## 1. آلية العمل المتكاملة
1. يقرأ تطبيق المواطن إصداره المثبت من `src/lib/appVersion.ts` (`CURRENT_APP_VERSION` و`CURRENT_VERSION_CODE`).
2. عند تشغيل التطبيق على الهاتف (APK) أو الويب، يفحص تلقائياً بوابة التحديثات الإلزامية `AppUpdateGate` مقارنةً بالإعدادات المحفوظة في:
   - Firestore: `system_config/global` (`latestAppVersion`, `minAppVersion`, `latestVersionCode`, `minVersionCode`, `forceUpdateEnabled`, `apkDownloadUrl`)
   - الخادم: `GET /api/app/version`
3. إذا كان إصدار التطبيق أقدم من `minAppVersion` أو `minVersionCode` وكان `forceUpdateEnabled = true`، يُغلق الدخول للعمليات المالية وتظهر شاشة التحديث الإجباري مع رابط التحميل المباشر من **GitHub Releases** وبصمة `SHA-256`.

## 2. خطوات الرفع إلى GitHub وبناء ملف APK تلقائياً
### أ. رفع الكود إلى GitHub
من جهازك المحلي (داخل مجلد المشروع):
```bash
git init
git add .
git commit -m "AL RUKN Citizen Wallet v2026.2.0"
git branch -M main
git remote add origin https://github.com/FS-CodeLab/ALRoken-.git
git push -u origin main
```

### ب. مفاتيح التوقيع الرسمية (اختياري – GitHub Secrets)
لإصدار `app-release.apk` موقّع بمفتاح الإنتاج بدلاً من `app-debug.apk`:
1. أنشئ ملف keystore عبر `keytool` وحوّله إلى Base64.
2. أضف المتغيرات التالية في **GitHub Repository Settings → Secrets and variables → Actions**:
   - `ANDROID_KEYSTORE_BASE64`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEY_PASSWORD`

### ج. إطلاق إصدار APK جديد (كل تحديث يتطلب إصداراً)
عند كل تحديث لتطبيق المواطن:
1. حدّث الرقم في `src/lib/appVersion.ts` و`package.json` (أو مرّره من GitHub Actions Workflow Dispatch).
2. أنشئ وسم (Tag) جديد وارفعه إلى GitHub:
```bash
git tag v2026.2.1
git push origin v2026.2.1
```
3. يقوم ملف `.github/workflows/citizen-apk-release.yml` تلقائياً بـ:
   - بناء نسخة المواطن فقط (`VITE_CITIZEN_APK_ONLY=true npm run build`)
   - مزامنة Capacitor (`npx cap sync android`)
   - بناء ملف `AL-RUKN-Citizen-v2026.2.1.apk` وحساب `SHA-256`
   - إنشاء **GitHub Release** وإرفاق ملف APK تلقائياً
4. من **لوحة الإدارة → إصدارات التطبيق و APK**، أدخل رقم الإصدار الجديد `minAppVersion` و`latestAppVersion` ورابط الـ APK واضغط حفظ لفرض التحديث على جميع أجهزة المواطنين فوراً.
