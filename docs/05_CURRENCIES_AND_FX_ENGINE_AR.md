# 05 — العملات الأربع ومحرك الصرف 12 زوجاً (FX Engine)

| العملة | الرمز | الخانات العشرية | الوحدة الصغرى |
|---|---|---|---|
| ILS | ₪ | 2 | أغورة (x100) |
| USD | $ | 2 | سنت (x100) |
| JOD | د.أ | 3 | فلس (x1000) |
| EGP | ج.م | 2 | قرش (x100) |

## مسارات الخادم (`server/fxEngine.ts`)
- `GET /api/v1/currencies`
- `GET /api/v1/fx/rates`
- `POST /api/v1/fx/quote` (تثبيت وقتي 90 ثانية)
- `POST /api/v1/fx/execute` + `executeFxConversion()` في Firestore
- `GET /api/admin/fx/pairs` و `PUT /api/admin/fx/pairs/:pairId`
