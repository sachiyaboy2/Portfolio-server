import { mountCatalogEditor, catalogMediaUsed, readCatalog, findHomeProject } from "./catalog.js";
import express from "express";
import { mountShop, mountCheckoutCallback } from "./shop.js";
import session from "express-session";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import multer from "multer";
import sharp from "sharp";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  User,
  Project,
  Service,
  Message,
  Client,
  Task,
  Testimonial,
  Settings,
  Media,
  models,
} from "./models.js";
import { schemas, contactSchema, id } from "./validation.js";
import { hashPassword, verifyPassword } from "./password.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function createApp({
  store,
  secret,
  origin,
  production = false,
  trustProxy = 0,
}) {
  if (!secret || secret.length < 32)
    throw new Error("SESSION_SECRET must contain at least 32 characters");
  if (!origin || (production && !origin.startsWith("https://")))
    throw new Error("APP_ORIGIN must be set (HTTPS in production)");
  const allowedOrigins = new Set([new URL(origin).origin]);
  if (!production) {
    const localOrigin = new URL(origin);
    if (['localhost', '127.0.0.1'].includes(localOrigin.hostname)) {
      localOrigin.hostname = localOrigin.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
      allowedOrigins.add(localOrigin.origin);
    }
  }
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", trustProxy);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", "data:", "blob:", "https:"],
          connectSrc: ["'self'"],
          fontSrc: ["'self'"],
          formAction: ["'self'", "https://www.payhere.lk", "https://sandbox.payhere.lk"],
          objectSrc: ["'none'"],
          upgradeInsecureRequests: production ? [] : null,
        },
      },
    }),
  );
  app.use(
    "/api",
    rateLimit({
      windowMs: 60000,
      limit: 200,
      standardHeaders: "draft-7",
      legacyHeaders: false,
    }),
  );
  mountCheckoutCallback(app);
  app.use(express.json({ limit: "80kb" }));
  app.use(
    session({
      name: "vexa.sid",
      secret,
      store,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        secure: production,
        sameSite: "lax",
        maxAge: 8 * 60 * 60 * 1000,
      },
    }),
  );
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use("/api", (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    if (req.get("origin") && !allowedOrigins.has(req.get("origin")))
      return res.status(403).json({ error: "Origin not allowed" });
    const a = Buffer.from(req.get("x-csrf-token") || ""),
      b = Buffer.from(req.session.csrf || "");
    if (!b.length || a.length !== b.length || !timingSafeEqual(a, b))
      return res
        .status(403)
        .json({ error: "Session expired. Reload and try again." });
    next();
  });
  const authenticated = (req, res, next) =>
    req.session.userId
      ? next()
      : res.status(401).json({ error: "Please sign in" });
  mountShop(app, origin);
  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.get("/api/auth/session", (req, res) => {
    req.session.csrf ||= randomBytes(32).toString("hex");
    res.json({
      authenticated: !!req.session.userId,
      csrf: req.session.csrf,
      email: req.session.email || null,
    });
  });
  const loginLimit = rateLimit({
    windowMs: 15 * 60000,
    limit: 10,
    skipSuccessfulRequests: true,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many attempts. Try again in 15 minutes." },
  });
  app.post("/api/auth/login", loginLimit, async (req, res) => {
    const { email, password } = z
      .object({
        email: z.string().email().max(254),
        password: z.string().min(1).max(128),
      })
      .strict()
      .parse(req.body);
    const user = await User.findOne({ email: email.toLowerCase() });
    const dummy = "00000000000000000000000000000000:" + "00".repeat(64);
    const valid = await verifyPassword(password, user?.passwordHash || dummy);
    if (!user || !valid)
      return res.status(401).json({ error: "Email or password is incorrect" });
    await new Promise((resolve, reject) =>
      req.session.regenerate((e) => (e ? reject(e) : resolve())),
    );
    req.session.userId = user.id;
    req.session.email = user.email;
    req.session.csrf = randomBytes(32).toString("hex");
    res.json({
      authenticated: true,
      email: user.email,
      csrf: req.session.csrf,
    });
  });
  app.post("/api/auth/logout", authenticated, async (req, res) => {
    await new Promise((resolve, reject) =>
      req.session.destroy((e) => (e ? reject(e) : resolve())),
    );
    res
      .clearCookie("vexa.sid", {
        httpOnly: true,
        secure: production,
        sameSite: "lax",
      })
      .json({ ok: true });
  });
  app.post(
    "/api/auth/password",
    authenticated,
    loginLimit,
    async (req, res) => {
      const body = z
        .object({
          currentPassword: z.string().max(128),
          newPassword: z.string().min(12).max(128),
        })
        .strict()
        .parse(req.body);
      const user = await User.findById(req.session.userId);
      if (
        !user ||
        !(await verifyPassword(body.currentPassword, user.passwordHash))
      )
        return res.status(401).json({ error: "Current password is incorrect" });
      user.passwordHash = await hashPassword(body.newPassword);
      await user.save();
      // Revoke every session for this account, including the current session.
      if (store.collectionP) {
        const collection = await store.collectionP;
        await collection.deleteMany({
          session: { $regex: `"userId":"${user.id}"` },
        });
      }
      await new Promise((resolve, reject) =>
        req.session.destroy((e) => (e ? reject(e) : resolve())),
      );
      res.clearCookie("vexa.sid").json({ ok: true });
    },
  );
  app.get("/api/public", async (_req, res) => {
    const [projects, services, testimonials, settings] = await Promise.all([
      Project.find({ status: "published" })
        .select("-__v")
        .sort({ featured: -1, order: 1, createdAt: -1 })
        .lean(),
      Service.find({ status: "published" })
        .select("title description order")
        .sort({ order: 1 })
        .lean(),
      Testimonial.find({ status: "approved", verified: true, consent: true })
        .select("name role quote")
        .lean(),
      Settings.findOne({ key: "site" })
        .select("-email -phone -key -__v -createdAt -updatedAt")
        .lean(),
    ]);
    const catalog=await readCatalog();
    for(const product of catalog.products.filter(p=>p.published)){
      const home=findHomeProject(product,projects);
      if(home && !home.shopProductId)home.shopProductId=product.id;
    }
    res.json({ projects, services, testimonials, settings });
  });
  app.post(
    "/api/contact",
    rateLimit({
      windowMs: 60 * 60000,
      limit: 5,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      message: { error: "Message limit reached. Please try again later." },
    }),
    async (req, res) => {
      const body = contactSchema.parse(req.body);
      if (
        body.website ||
        Date.now() - body.startedAt < 2500 ||
        Date.now() - body.startedAt > 86400000
      )
        return res
          .status(400)
          .json({
            error: "Please wait a moment and try again, or reload the page.",
          });
      const { website, startedAt, ...data } = body;
      await Message.create(data);
      res.status(201).json({ ok: true });
    },
  );
  app.use("/api/admin", authenticated);
  mountCatalogEditor(app);
  app.get("/api/admin/overview", async (_req, res) => {
    const counts = await Promise.all(
      Object.entries(models).map(async ([name, Model]) => [
        name,
        await Model.countDocuments(),
      ]),
    );
    res.json(Object.fromEntries(counts));
  });
  app.get("/api/admin/settings", async (_req, res) =>
    res.json(await Settings.findOne({ key: "site" }).lean()),
  );
  app.put("/api/admin/settings", async (req, res) => {
    const data = schemas.settings.parse(req.body);
    res.json(
      await Settings.findOneAndUpdate({ key: "site" }, data, {
        upsert: true,
        new: true,
        runValidators: true,
      }),
    );
  });
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
  });
  app.post("/api/admin/media", upload.single("image"), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: "Choose an image" });
    let data;
    try {
      const source = sharp(req.file.buffer, { limitInputPixels: 25000000 });
      const meta = await source.metadata();
      if (!["jpeg", "png", "webp"].includes(meta.format)) throw Error();
      data = await source
        .rotate()
        .resize({
          width: 1600,
          height: 1200,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality: 82 })
        .toBuffer();
    } catch {
      return res
        .status(400)
        .json({
          error:
            "Use a valid JPEG, PNG or WebP image (up to 5 MB / 25 megapixels).",
        });
    }
    const media = await Media.create({
      data,
      mime: "image/webp",
      name: path.basename(req.file.originalname).slice(0, 150),
      size: data.length,
    });
    res.status(201).json({ _id: media.id, name: media.name });
  });
  app.get("/api/admin/media", async (_req, res) =>
    res.json(
      await Media.find()
        .select("-data -__v")
        .sort({ createdAt: -1 })
        .limit(200)
        .lean(),
    ),
  );
  app.delete("/api/admin/media/:id", async (req, res) => {
    id.parse(req.params.id);
    if (await Project.exists({ images: req.params.id }) || await catalogMediaUsed(req.params.id))
      return res
        .status(409)
        .json({ error: "Remove this image from its projects first." });
    await Media.findByIdAndDelete(req.params.id);
    res.json({ ok: true });
  });
  app.get("/api/media/:id", async (req, res) => {
    id.parse(req.params.id);
    if (
      !req.session.userId &&
      !(await Project.exists({ status: "published", images: req.params.id })) && !(await catalogMediaUsed(req.params.id,true))
    )
      return res.status(404).end();
    const media = await Media.findById(req.params.id);
    if (!media) return res.status(404).end();
    res.type(media.mime).send(media.data);
  });
  app.param("collection", (req, res, next, name) => {
    if (!Object.hasOwn(models, name))
      return res.status(404).json({ error: "Not found" });
    req.Model = models[name];
    next();
  });
  app.get("/api/admin/:collection", async (req, res) => {
    const page = Math.max(1, Math.min(10000, Number(req.query.page) || 1));
    res.json({
      items: await req.Model.find()
        .sort({ createdAt: -1 })
        .skip((page - 1) * 50)
        .limit(50)
        .lean(),
      total: await req.Model.countDocuments(),
      page,
    });
  });
  async function validateRelations(name, data) {
    if (
      name === "projects" &&
      data.images.length &&
      (await Media.countDocuments({ _id: { $in: data.images } })) !==
        new Set(data.images).size
    )
      throw new Error("IMAGE_MISSING");
    if (name === "tasks" && !(await Client.exists({ _id: data.clientProject })))
      throw new Error("CLIENT_MISSING");
  }
  app.post("/api/admin/:collection", async (req, res) => {
    if (req.params.collection === "messages")
      return res
        .status(405)
        .json({ error: "Messages are created through the contact form" });
    const data = schemas[req.params.collection].parse(req.body);
    await validateRelations(req.params.collection, data);
    res.status(201).json(await req.Model.create(data));
  });
  app.put("/api/admin/:collection/:id", async (req, res) => {
    id.parse(req.params.id);
    const data = schemas[req.params.collection].parse(req.body);
    await validateRelations(req.params.collection, data);
    const result = await req.Model.findByIdAndUpdate(
      req.params.id,
      { $set: data },
      { new: true, runValidators: true },
    );
    if (!result) return res.status(404).json({ error: "Not found" });
    res.json(result);
  });
  app.delete("/api/admin/:collection/:id", async (req, res) => {
    id.parse(req.params.id);
    if (
      req.params.collection === "clients" &&
      (await Task.exists({ clientProject: req.params.id }))
    )
      return res
        .status(409)
        .json({ error: "Delete linked tasks and milestones first." });
    const result = await req.Model.findByIdAndDelete(req.params.id);
    if (!result) return res.status(404).json({ error: "Not found" });
    res.json({ ok: true });
  });
  app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
  if (production) {
    const dist = fileURLToPath(new URL("../../client/dist/", import.meta.url));
    app.use(express.static(dist, { index: false }));
    app.get("/{*path}", (_req, res) =>
      res.sendFile(path.join(dist, "index.html")),
    );
  }
  app.use((error, _req, res, _next) => {
    if (error instanceof z.ZodError)
      return res
        .status(400)
        .json({
          error: error.issues
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .join("; "),
        });
    if (error.code === 11000)
      return res
        .status(409)
        .json({ error: "That slug or email already exists." });
    if (error instanceof multer.MulterError)
      return res
        .status(400)
        .json({ error: "Image upload rejected. Maximum size is 5 MB." });
    if (["IMAGE_MISSING", "CLIENT_MISSING"].includes(error.message))
      return res
        .status(400)
        .json({
          error: "A referenced image or client project no longer exists.",
        });
    if (error.type === "entity.too.large")
      return res.status(413).json({ error: "Request is too large" });
    if (error instanceof SyntaxError)
      return res.status(400).json({ error: "Invalid JSON" });
    console.error("Request failed:", error.name);
    res.status(500).json({ error: "Something went wrong. Please try again." });
  });
  return app;
}
