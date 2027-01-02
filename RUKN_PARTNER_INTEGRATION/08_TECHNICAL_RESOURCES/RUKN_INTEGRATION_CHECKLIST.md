# RUKN WALLET Partner Integration Checklist (2027)

- [ ] Obtain Sandbox `client_id` & `client_secret` from Admin Partner API Console
- [ ] Import `RUKN_OPENAPI.yaml` & `RUKN_POSTMAN_COLLECTION.json`
- [ ] Verify `GET /api/v1/currencies` (ILS, USD, JOD, EGP)
- [ ] Verify `GET /api/v1/fx/rates` (12 pairs)
- [ ] Verify `HMAC-SHA256` webhook signature verification
- [ ] Confirm idempotency key behavior on `POST /api/v1/transfers`
