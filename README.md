# VEXA Studio

An original portfolio and private studio CMS for J.M. Sachintha Nirwan. React + Vite + Tailwind CSS, React Three Fiber / Drei, Motion, Express and MongoDB / Mongoose. **No Next.js.**

## Run locally

Requirements: Node.js 22+, npm, and MongoDB 7+ locally or a MongoDB Atlas connection string.

1. From this folder run `npm install`.
2. Copy `server/.env.example` to `server/.env`.
3. Set `MONGODB_URI`. Generate a session secret with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` and put the result in `SESSION_SECRET`.
4. Keep `APP_ORIGIN=http://localhost:5173` for development. Start your MongoDB instance.
5. Run `npm run seed`. It asks for a hidden password (12–128 characters) and creates the initial administrator: **nirvansachintha@gmail.com**. There is no built-in password. Seeding again preserves existing content and passwords.
6. Run `npm run dev`. Visit **http://localhost:5173** and **http://localhost:5173/admin**. Use this exact localhost origin, not the numeric loopback URL, for CSRF checks.

The public layout can be previewed with only `npm run dev -w client`. Without the API it uses clearly labelled preview content and disables message submission. Admin functions require the backend and MongoDB. A preview is not evidence that data is being saved.

## Included

- Responsive portfolio with original vector VEXA mark and wordmark, interactive developer workspace, lazy-loaded 3D, static mobile/reduced-motion fallback, pause control, filters, project details and screenshot galleries.
- CRUD for portfolio projects, draft/publish/archive status, ordered uploads, editable case studies and tech stacks, optional real live/source links, and display order.
- Contact inbox with statuses and private notes; convert a message into a lead; lead pipeline; client projects; linked tasks and milestones.
- Services, homepage/about/contact content, review moderation, media library, password changes and session logout.
- Real MongoDB persistence. Database-backed HttpOnly sessions, session regeneration at login, CSRF tokens, same-origin enforcement, production secure cookies, validation, login/contact/API rate limits, honeypot and submission timing checks.
- Uploaded images are checked and re-encoded to WebP with metadata removed. Images remain private unless attached to a published project. Private database documents and image buffers are never served as a public directory.

## Content checklist

The six supplied project names are seeded as published entries with honest “case study coming soon” copy. The dashboard-style artwork is explicitly **concept artwork, not real screenshots**. Replace it with your screenshots in Projects. No project features, customer counts, awards, named certificates or results were invented. Public age is omitted.

Public email, phone, GitHub, LinkedIn and demo/source links start blank. Add real values in Site content / Projects. The administrator email is not automatically exposed publicly. There are no seeded testimonials; a review appears only when approved, verified and approved for publication by the client. Verification is an administrator’s responsibility, not an automated fact check.

The logo assets in `client/public/` are original SVG artwork for this project, not a claim of trademark registration or clearance. The wordmark uses a system font. The site requires no external font or asset service.

## Deploy (recommended: one origin)

1. Create a managed MongoDB database, create a dedicated least-privilege database user, restrict network access to your host and enable backups.
2. Deploy this repository to a Node-capable service such as Render, Railway, Fly.io, or your own server. Build command: `npm ci && npm run build`. Start command: `npm start`. Node 22 is required.
3. Supply secrets through the host’s environment settings: `MONGODB_URI`, a random `SESSION_SECRET`, `NODE_ENV=production`, `APP_ORIGIN=https://your-domain.example`, and `PORT` if the host requires it. Set `TRUST_PROXY` to your exact proxy hop count (commonly 1 on a managed host, never blindly trust every proxy).
4. Run `npm run seed` once in a secure interactive host terminal, with `ADMIN_EMAIL` if you want to override the initial email. Enter your own password. Never commit `.env`.
5. Serve the app over HTTPS. Express serves `client/dist` and `/api` from the same origin. Check login, upload, publish, contact submission, and logout at the actual domain before sharing.

You can deploy the frontend to Vercel, but the Express API still needs Node hosting and MongoDB. Proxy **all `/api/*` requests, including media**, through the frontend domain to your API. Set `APP_ORIGIN` to the frontend domain and forward HTTPS/proxy information correctly. Do not simply point browser fetch calls to a cross-origin backend: this implementation intentionally uses same-origin cookies and CSRF protection. The simplest supported deployment is one Node service serving both.

This MERN app is not a Cloudflare Worker or a static-only Sites deployment. No cloud database, hosted account, domain or live production deployment is created by this deliverable.

## Tests and maintenance

`npm test` runs API integration tests against a disposable MongoDB instance (mongodb-memory-server downloads a MongoDB binary on its first run). Tests cover unauthenticated access, CSRF/origin rejection, project lifecycle, contact anti-spam and inbox updates, leads, review moderation, upload privacy and archive revocation, client/task relationships, content settings and password/session revocation. `npm run build` checks the production frontend build.

Sessions expire after eight hours. A password change revokes all current sessions. To recover a forgotten password, stop the service, use a trusted MongoDB admin connection to remove only the administrator’s User record and that account’s sessions, and run the seed command to recreate it; leave content collections intact. Keep backups and restrict database access.

Rate limits are in-process and designed for a single Node instance; use a shared rate-limit store or edge limits before scaling to multiple instances. Uploaded images are stored in MongoDB and limited to 5 MB input, 25 megapixels, 12 images per project, resized to 1600×1200 max. The media library lists the newest 200 records; records lists paginate in groups of 50. Email delivery, invoicing, payments, client login, MFA and automatic backups are not included. Contact submissions are stored in the admin inbox; the app does not claim to send email notifications.

Review stored enquiries periodically and remove personal data no longer needed. Admin deletes are permanent and require confirmation. Do not publish private client materials without permission.
