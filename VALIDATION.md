# Verification — 14 November 2026

- Production frontend build: passed with Vite 6.4.6.
- API integration suite: **9 tests passed**, rerun after installing patched Sharp and Zod versions.
- Dependency audit: **0 reported vulnerabilities** at the time of verification.
- Browser checks: desktop 3D scene; mobile static fallback at 390px; mobile menu; project category filtering; project detail dialog; admin login; dashboard counts; opening and saving a project; logout; successful contact submission.
- Backend tests used an isolated, disposable MongoDB 7.0.24 instance. Browser CMS checks used separate disposable data and a randomly generated temporary account. No production admin account or permanent database was created.
- Verified API behaviors: authentication boundaries, CSRF and origin checks, project draft/publish/archive/delete, HTTPS-only project links, rejected unknown fields, contact honeypot/timing validation, inbox updates, lead creation, testimonial verification/consent, image decoding and private access, archive revocation of public media, client/task relationships, content persistence and password rotation revoking existing sessions.

The ZIP contains source, lockfile, logo assets and the built frontend. It excludes dependencies, caches, temporary test data and secrets. Install dependencies before running the API. Production hosting and a persistent MongoDB connection remain deployment steps; follow README.md.
