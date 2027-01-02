# دليل النشر والتشغيل — تحويل تطبيق المواطن إلى Android APK والتحديث عبر الهواء (OTA)

**AL RUKN WALLET — محفظة الركن الرقمية (`ps.alrukn.wallet.citizen`)**

يوثّق هذا الدليل الخطوات الهندسية الكاملة لبناء حزمة تطبيق المواطن على نظام **Android (APK)** باستخدام **Capacitor 8**، وإعداد **التوقيع الرقمي الرسمي (Release Signing)**، وإدارة **التحكم في الإصدارات (Version Control)**، وتشغيل **التحديثات عبر الهواء (PWA OTA)** و**بوابة فرض الإصدار الإلزامي** عبر لوحة الإدارة وGitHub Releases.

---

## 1. المتطلبات الأساسية (Prerequisites)

| المتطلب | الإصدار الموصى به | ملاحظات |
| :--- | :--- | :--- |
| **Node.js** | **v24.0.0 أو أحدث** | مطلوب إجبارياً لتشغيل `@capacitor/cli@8` |
| **Java Development Kit (JDK)** | **JDK 21 (Temurin / OpenJDK)** | مطلوب لأمر Gradle في Android |
| **Android SDK** | **Compile/Target SDK 35** | Android 15 / Gradle Wrapper المضمّن في `/android` |
| **Android Studio** | Ladybug أو أحدث (اختياري) | للفحص المحلي أو التشغيل على المحاكي |

التحقق من الأدوات قبل البدء:
```bash
node -v        # يجب أن يكون v24+
java -version  # يجب أن يكون 21
npm ci
```

---

## 2. تحويل المشروع إلى تطبيق Android (APK) باستخدام Capacitor

تم تجهيز مشروع Android الأصلي مسبقاً داخل مجلد `/android` ومعرّف الحزمة الرسمي لتطبيق المواطن:
- **App ID:** `ps.alrukn.wallet.citizen`
- **App Name:** `محفظة الركن - المواطن`
- **Web Dir:** `dist`
- **HTTPS Scheme:** `https` (مضبوط في `capacitor.config.ts`)

### خطوات البناء المحلي:
1. بناء واجهة تطبيق المواطن فقط (عزل تطبيق المواطن عن بوابة الإدارة):
   ```bash
   npm run build:citizen-apk
   ```
   *(يقوم السكربت بتشغيل `VITE_CITIZEN_APK_ONLY=true vite build` لتفعيل وضع المواطن الصافي مباشرة).*

2. مزامنة أصول الويب داخل مشروع Android:
   ```bash
   npx cap sync android
   ```
   أو تنفيذ البناء والمزامنة معاً:
   ```bash
   npm run cap:sync
   ```

3. توليد ملف APK للتجربة السريعة (Debug APK):
   ```bash
   cd android
   ./gradlew assembleDebug
   ```
   المخرج: `android/app/build/outputs/apk/debug/app-debug.apk`

4. توليد ملف APK الرسمي للإصدار (Release APK):
   ```bash
   cd android
   ./gradlew assembleRelease
   ```
   المخرج: `android/app/build/outputs/apk/release/app-release.apk`

---

## 3. إعداد التوقيع الرقمي الرسمي (Android Keystore Signing)

يدعم الملف `/android/app/build.gradle` التوقيع الآمن عبر متغيرات البيئة دون تخزين أي كلمات مرور أو مفاتيح داخل Git:

### أ) إنشاء مفتاح توقيع جديد (لمرة واحدة فقط — يُحفظ في مكان آمن خارج المستودع)
```bash
keytool -genkeypair -v \
  -keystore alrukn-citizen-release.keystore \
  -alias alrukn_citizen_key \
  -keyalg RSA -keysize 4096 -validity 10000
```

> ⚠️ **تنبيه أمني حرج:** يحظر تماماً رفع ملفات `*.keystore` أو `*.jks` إلى GitHub. هذه الامتدادات محجوبة تلقائياً في `/.gitignore`.

### ب) متغيرات التوقيع للبناء المحلي
```bash
export RUKN_KEYSTORE_PATH="/absolute/path/to/alrukn-citizen-release.keystore"
export RUKN_KEYSTORE_PASSWORD="YOUR_STRONG_STORE_PASSWORD"
export RUKN_KEY_ALIAS="alrukn_citizen_key"
export RUKN_KEY_PASSWORD="YOUR_STRONG_KEY_PASSWORD"

cd android && ./gradlew assembleRelease
```

### ج) إعداد GitHub Actions Secrets للتوقيع التلقائي
لجعل **GitHub Actions** توقّع كل إصدار APK تلقائياً عند نشر الوسم `v*`:
1. تحويل ملف Keystore إلى Base64:
   ```bash
   base64 -w 0 alrukn-citizen-release.keystore
   ```
2. إضافة الأسرار التالية في مستودع GitHub (`Settings -> Secrets and variables -> Actions`):
   - `ANDROID_KEYSTORE_BASE64`: النص الناتج من Base64
   - `ANDROID_KEYSTORE_PASSWORD`: كلمة مرور Keystore
   - `ANDROID_KEY_ALIAS`: `alrukn_citizen_key`
   - `ANDROID_KEY_PASSWORD`: كلمة مرور المفتاح

---

## 4. التحكم في الإصدارات وتحديثها (Version Control)

يعتمد النظام مصدر حقيقة موحّد للإصدار (`src/lib/appVersion.ts` + `package.json` + `android/app/build.gradle`):

| العنصر | الموضع | الوظيفة |
| :--- | :--- | :--- |
| `versionName` (مثل `2026.2.0`) | `src/lib/appVersion.ts` و `package.json` | رقم الإصدار المقروء للمستخدم وGit Tag |
| `versionCode` (مثل `2`) | `src/lib/appVersion.ts` و `RUKN_VERSION_CODE` | عدد صحيح متزايد تصاعدياً إجبارياً في Android |
| `minAppVersion` / `minVersionCode` | لوحة الإدارة -> «إصدارات التطبيق و APK» | الحد الأدنى المسموح لتشغيل تطبيق المواطن |
| `forceUpdateEnabled` | `system_config/global` و `/api/app/version` | قفل التطبيق تلقائياً عند صدور نسخة أحدث إلزامية |

### دورة إصدار تحديث جديد:
1. تحديث `CURRENT_APP_VERSION` و `CURRENT_VERSION_CODE` في `src/lib/appVersion.ts` و `"version"` في `package.json` (تأكد دائماً من زيادة `CURRENT_VERSION_CODE` بمقدار `+1` على الأقل).
2. تشغيل الاختبارات وفحص البناء:
   ```bash
   npm run lint && npm test && npm run build:citizen-apk
   ```
3. رفع الكود وإنشاء Git Tag مطابق للإصدار:
   ```bash
   git add -A
   git commit -m "release(citizen-apk): v2026.2.1"
   git tag v2026.2.1
   git push origin main --tags
   ```
4. فور دفع الوسم `v2026.2.1`، يبدأ مسار `.github/workflows/citizen-apk-release.yml` آلياً ببناء APK الموقّع وحساب بصمة `SHA-256` وإنشاء **GitHub Release** يحتوي على `AL-RUKN-Citizen-v2026.2.1.apk` و`AL-RUKN-Citizen-latest.apk`.
5. من لوحة إدارة «محفظة الركن» -> تبويب **«إصدارات التطبيق و APK»**، حدّث `latestAppVersion` و`minAppVersion` و`latestVersionCode` و`minVersionCode` ورابط التحميل الرسمي على GitHub ليتم فرض التحديث فوراً على جميع تطبيقات المواطن.

---

## 5. آلية التحديث عبر الهواء (PWA Over-the-Air - OTA)

لضمان حصول مستخدمي نسخة الويب والتطبيق المثبّت (PWA) على التحديثات دون تأخير:
1. يوفّر `vite-plugin-pwa` (في `vite.config.ts`) تسجيل **Service Worker** مع استبعاد مسارات `/api/*` وFirebase Auth/Firestore لضمان عدم تخزين الاستجابات المالية أو الجلسات مؤقتاً.
2. عند بدء تشغيل التطبيق (وعند عودة التبويب للواجهة أو كل 5 دقائق)، ينفّذ المكوّن `SWUpdatePrompt` في `src/components/PWAControls.tsx`:
   - استدعاء `registration.update()` للتحقق من وجود حزمة Service Worker جديدة.
   - فحص نقطة `/api/app/version` ومقارنة الإصدار النشط مع أحدث إصدار منشور (`evaluateAppVersionPolicy`).
3. عند اكتشاف إصدار جديد، يظهر شريط تنبيه تفاعلي فوري (**«يتوفر تحديث جديد عبر الهواء (OTA)»**) مع زر **«تحديث الآن»** لتنفيذ `updateServiceWorker(true)` وإعادة تحميل التطبيق بسلاسة، بينما تتولى بوابة `AppUpdateGate` إغلاق الوصول بالكامل وإلزام التحميل إذا كان الإصدار الحالي أقل من `minAppVersion` أو `minVersionCode`.
