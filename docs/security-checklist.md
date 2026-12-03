# Build 9 security checklist

- [ ] Passwords are stored as unique salted scrypt hashes; plaintext passwords and hashes never appear in public profiles.
- [ ] Login tokens are signed with `JWT_SECRET`, validated server-side, expired, and revocable. Keep the secret server-side and use at least 32 random bytes.
- [ ] Ticket tokens are signed with HMAC-SHA256 using `TICKET_SIGNING_SECRET`, which must be different from `JWT_SECRET`. The payload contains only the booking reference and issued-at timestamp.
- [ ] Configure secrets in the deployment environment or secret manager. Do not commit `.env`, database files, or real secrets. `.env.example` contains placeholders only.
- [ ] QR content is only the signed ticket token; it must not contain attendee names, email addresses, or other personal information.
- [ ] Only authenticated staff can check tickets in. An organizer assigns a staff account to an event; staff cannot self-assign or select an unrestricted role.
- [ ] Check-in verifies the event assignment and the booking's persisted event and paid status.
- [ ] Forged, modified, cancelled, and refunded tickets are rejected as invalid.
- [ ] Admission uses a conditional SQLite update requiring a paid, unchecked ticket. The first successful scan stores its timestamp; duplicates return that timestamp.
- [ ] Login and check-in attempts are rate-limited per socket peer IP. Forwarded-IP headers are ignored without a trusted-proxy configuration.
- [ ] Static, API, and error responses include CSP, `X-Content-Type-Options`, and `Referrer-Policy`.
- [ ] GitHub Actions runs `npm test` on every push and pull request. A failing test fails the workflow.

## Known limitations

- Event inventory, bookings, waitlist state, and most booking transitions remain in a process-local Map repository. SQLite persists auth, ticket-admission state, and event-to-staff assignments only. A server restart loses event and booking data even though ticket-admission rows remain.
- The server is intentionally single-process and loopback-bound. In-memory inventory and operation locks do not coordinate multiple server instances.
- Rate-limit counters are process-local and reset on restart. Behind a reverse proxy, the socket address may identify the proxy rather than the client; forwarded headers must not be trusted without explicit proxy configuration.
- `public/js/qr.js` creates QR Code Model 2 symbols in byte mode at error-correction level L for versions 1–10. The payload is the signed ticket token only; no attendee personal information is included.
- The attendee ticket page renders the QR symbol and retains an accessible manual-code option.
- The staff page uses `getUserMedia` and the browser `BarcodeDetector` API for camera scanning. Camera access is user-initiated, is stopped after a code is detected or the page is left, and is available only in secure contexts and browsers that support QR detection.
- Manual signed-code entry remains available when `BarcodeDetector` is unsupported or camera access is denied. Browser support for the native detector varies; this is a compatibility limitation, not a server-side authorization control.
- Mock payments do not provide real payment settlement or gateway reconciliation.
