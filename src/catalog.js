import { Media, Project } from "./models.js";
import fs from "node:fs";
import mongoose from "mongoose";
import { z } from "zod";

const defaults = JSON.parse(
  fs.readFileSync(new URL("./catalog-defaults.json", import.meta.url), "utf8"),
);
const text = (max) => z.string().trim().min(1).max(max);
const link = z.union([
  z.literal(""),
  z.url({ protocol: /^https?$/ }).max(1500),
]);
export const catalogId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/);
const product = z
  .object({
    id: catalogId,
    title: text(100),
    category: text(70),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    glyph: z.enum(["Dining", "Dress", "Book", "Scan", "Briefcase", "Layers"]),
    heading: text(120),
    items: z.array(text(120)).min(1).max(12),
    action: text(70),
    done: text(70),
    description: text(800),
    aliases: z.array(catalogId).max(20),
    price: z.number().int().min(1).max(100000000),
    published: z.boolean(),
    coverUrl: link,
    demoUrl: link,
    homeProjectId: z
      .union([
        z.literal(""),
        z.literal("auto"),
        z.string().regex(/^[a-f0-9]{24}$/),
      ])
      .default("auto"),
    coverMediaId: z
      .union([z.literal(""), z.string().regex(/^[a-f0-9]{24}$/)])
      .default(""),
  })
  .strict();
const schema = z
  .object({
    revision: z.number().int().nonnegative(),
    page: z
      .object({
        heading: text(120),
        accent: text(120),
        intro: text(800),
        all: text(70),
        demo: text(70),
        buy: text(70),
        licence: text(70),
        back: text(220).default(defaults.page.back),
        sourceTitle: text(220).default(defaults.page.sourceTitle),
        sourceDescription: text(220).default(defaults.page.sourceDescription),
        launchTitle: text(220).default(defaults.page.launchTitle),
        launchDescription: text(220).default(defaults.page.launchDescription),
        agencyTitle: text(220).default(defaults.page.agencyTitle),
        agencyDescription: text(220).default(defaults.page.agencyDescription),
      })
      .strict(),
    products: z
      .array(product)
      .max(100)
      .refine(
        (rows) => new Set(rows.map((p) => p.id)).size === rows.length,
        "Duplicate product ID",
      ),
  })
  .strict();
const Catalog = mongoose.model(
  "ShopCatalog",
  new mongoose.Schema(
    {
      _id: String,
      revision: Number,
      page: Object,
      products: [mongoose.Schema.Types.Mixed],
    },
    { versionKey: false },
  ),
);
export async function readCatalog() {
  const doc = await Catalog.findById("shop").select("-_id").lean();
  return doc ? { ...doc, page: { ...defaults.page, ...doc.page } } : defaults;
}
export function findHomeProject(product, homes) {
  const link = product.homeProjectId ?? "auto";
  if (link !== "auto") return homes.find((h) => String(h._id) === link);
  const keys = new Set(
    [product.id, ...product.aliases, product.title].map(normalize),
  );
  return (
    homes.find((h) => keys.has(normalize(h.slug))) ||
    homes.find((h) => keys.has(normalize(h.title)))
  );
}
function normalize(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}
export function catalogMediaUsed(id, onlyPublished = false) {
  return Catalog.exists({
    products: {
      $elemMatch: {
        coverMediaId: id,
        ...(onlyPublished ? { published: true } : {}),
      },
    },
  });
}
export async function shopProductsWithCovers(items) {
  const homes = await Project.find({ status: "published" })
    .select("slug title images demoUrl order")
    .lean();
  return items
    .filter((p) => p.published)
    .map((p) => {
      const home = findHomeProject(p, homes);
      const photo = p.coverMediaId || (!p.coverUrl && home?.images?.[0]);
      return {
        ...p,
        homeVisual: home ? { title: home.title, index: home.order ?? 0 } : null,
        coverUrl: photo ? "/api/media/" + photo : p.coverUrl,
        demoUrl: p.demoUrl || home?.demoUrl || "",
      };
    });
}
export function mountCatalogEditor(app) {
  app.get("/api/admin/catalog/homes", async (_req, res) => {
    const homes = await Project.find()
      .select("slug title images status")
      .sort({ title: 1 })
      .lean();
    const catalog = await readCatalog();
    const matches = Object.fromEntries(
      catalog.products.map((p) => [
        p.id,
        findHomeProject({ ...p, homeProjectId: "auto" }, homes)?._id || null,
      ]),
    );
    res.json({ homes, matches });
  });
  app.get("/api/admin/catalog", async (_req, res) =>
    res.json(await readCatalog()),
  );
  app.put("/api/admin/catalog", async (req, res) => {
    const { revision, page, products } = schema.parse(req.body);
    const mediaIds = [
      ...new Set(products.map((p) => p.coverMediaId).filter(Boolean)),
    ];
    if (
      mediaIds.length &&
      (await Media.countDocuments({ _id: { $in: mediaIds } })) !==
        mediaIds.length
    )
      return res
        .status(400)
        .json({
          error: "A selected cover photo is no longer in the media library.",
        });
    const homes = await Project.find().select("slug title").lean();
    // Keep automatically matched projects linked across later changes to title or slug.
    for (const p of products) {
      if (p.homeProjectId === "auto") {
        const match = findHomeProject(p, homes);
        if (match) p.homeProjectId = String(match._id);
      }
    }
    try {
      const saved = await Catalog.findOneAndUpdate(
        { _id: "shop", revision },
        { $set: { page, products }, $inc: { revision: 1 } },
        { new: true, upsert: revision === 0 },
      )
        .select("-_id")
        .lean();
      if (saved) return res.json(saved);
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
    res
      .status(409)
      .json({
        error:
          "Another admin saved changes. Reload the catalogue before editing again.",
      });
  });
}
