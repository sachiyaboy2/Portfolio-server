import express from "express";
import rateLimit from "express-rate-limit";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { Message } from "./models.js";
import { whatsappNumber } from "./validation.js";

import { readCatalog, catalogId, shopProductsWithCovers } from "./catalog.js";
const plans = {
  source: "Source licence",
  launch: "Branded launch",
  agency: "Agency licence",
  exclusive: "Exclusive rights",
};
const token = z.string().uuid();
const orderSchema = z
  .object({
    requestId: token,
    product: catalogId,
    expectedAmount: z.number().int().positive().optional(),
    plan: z.enum(Object.keys(plans)),
    name: z.string().trim().min(2).max(100),
    whatsapp: whatsappNumber,
    company: z.string().trim().min(1).max(150),
    details: z.string().trim().max(1800),
    accepted: z.literal(true),
    billingEmail: z.email().max(254).optional(),
    address: z.string().trim().max(180).default(""),
    city: z.string().trim().max(100).default(""),
  })
  .strict();
const md5 = (value) =>
  createHash("md5").update(value).digest("hex").toUpperCase();
function gateway() {
  const {
    PAYHERE_MERCHANT_ID: merchant,
    PAYHERE_SECRET: secret,
    PAYHERE_MODE: mode,
  } = process.env;
  return merchant && secret && ["live", "sandbox"].includes(mode)
    ? { merchant, secret, mode }
    : null;
}
export async function storeConfig() {
  const catalog = await readCatalog();
  const products = await shopProductsWithCovers(catalog.products);
  return {
    page: catalog.page,
    products,
    prices: Object.fromEntries(products.map((p) => [p.id, p.price])),
    checkout: gateway()?.mode || "invoice",
  };
}
export function mountCheckoutCallback(app) {
  app.post(
    "/api/shop/notify",
    express.urlencoded({ extended: false, limit: "12kb" }),
    async (req, res) => {
      const g = gateway();
      const {
        merchant_id,
        order_id,
        payhere_amount,
        payhere_currency,
        status_code,
        md5sig,
      } = req.body || {};
      if (
        !g ||
        merchant_id !== g.merchant ||
        !/^[a-f\d]{24}$/i.test(order_id || "") ||
        !/^[A-F\d]{32}$/.test(md5sig || "") ||
        payhere_currency !== "LKR"
      )
        return res.sendStatus(400);
      const expected = md5(
        merchant_id +
          order_id +
          payhere_amount +
          payhere_currency +
          status_code +
          md5(g.secret),
      );
      if (!timingSafeEqual(Buffer.from(expected), Buffer.from(md5sig)))
        return res.sendStatus(403);
      const row = await Message.findOne({
        _id: order_id,
        "order.plan": "source",
        "order.mode": g.mode,
      });
      if (!row || Number(payhere_amount) !== row.order.amount)
        return res.sendStatus(400);
      const states = {
        2: "paid",
        0: "pending",
        "-1": "cancelled",
        "-2": "failed",
        "-3": "charged back",
      };
      const next = states[status_code];
      if (!next) return res.sendStatus(400);
      const allowed =
        next === "charged back"
          ? ["pending", "paid", "failed", "cancelled"]
          : next === "paid"
            ? ["pending", "failed", "cancelled"]
            : ["pending"];
      await Message.updateOne(
        { _id: row._id, "order.payment": { $in: allowed } },
        { $set: { "order.payment": next } },
      );
      res.sendStatus(200);
    },
  );
}
export function mountShop(app, origin) {
  app.get("/api/shop", async (_req, res) => res.json(await storeConfig()));
  app.get("/api/shop/receipt/:key", async (req, res) => {
    const key = token.parse(req.params.key);
    const row = await Message.findOne({ purchaseKey: key });
    if (!row) return res.sendStatus(404);
    res.json({
      ref: row.id,
      payment: row.order.payment,
      mode: row.order.mode,
      plan: row.order.plan,
    });
  });
  app.post(
    "/api/shop/orders",
    rateLimit({ windowMs: 600000, limit: 30 }),
    async (req, res) => {
      const b = orderSchema.parse(req.body);
      const existing = await Message.findOne({
        purchaseKey: b.requestId,
      }).lean();
      if (
        existing &&
        (existing.order.product !== b.product || existing.order.plan !== b.plan)
      )
        return res
          .status(409)
          .json({ error: "Start a new order for this selection." });
      const product = (await readCatalog()).products.find(
        (p) => p.id === b.product && p.published,
      );
      if (!product && !existing)
        return res
          .status(404)
          .json({ error: "This project is no longer available." });
      const title = existing ? existing.message.split("\n")[1] : product.title;
      const price = existing ? existing.order.amount : product.price;
      if (
        !existing &&
        b.plan === "source" &&
        b.expectedAmount !== undefined &&
        price !== b.expectedAmount
      )
        return res
          .status(409)
          .json({
            error:
              "The price has changed. Refresh the projects page and review the new price.",
          });
      const g = b.plan === "source" && b.billingEmail ? gateway() : null;
      if (b.billingEmail && !g)
        return res.status(409).json({ error: "Card checkout is unavailable. Choose the WhatsApp invoice option." });
      if (g && (!b.address || !b.city))
        return res
          .status(400)
          .json({ error: "Please complete your billing details." });
      const amount = b.plan === "source" ? price : null;
      const data = {
        name: b.name,
        whatsapp: b.whatsapp,
        company: b.company,
        service: title + " · " + plans[b.plan],
        message: [
          plans[b.plan],
          title,
          amount ? "Licence: LKR " + price : "Quotation requested",
          b.details,
        ]
          .filter(Boolean)
          .join("\n"),
        purchaseKey: b.requestId,
        order: {
          product: b.product,
          plan: b.plan,
          amount,
          mode: g?.mode || "invoice",
          payment:
            b.plan === "source"
              ? g
                ? "pending"
                : "awaiting invoice"
              : "quote requested",
        },
      };
      let row;
      try {
        row = await Message.findOneAndUpdate(
          { purchaseKey: b.requestId },
          { $setOnInsert: data },
          { upsert: true, new: true, setDefaultsOnInsert: true },
        );
      } catch (err) {
        if (err.code !== 11000) throw err;
        row = await Message.findOne({ purchaseKey: b.requestId });
      }
      if (
        row.service !== data.service ||
        row.whatsapp !== b.whatsapp ||
        row.name !== b.name ||
        row.order.mode !== data.order.mode ||
        row.company !== b.company ||
        row.message !== data.message
      )
        return res.status(409).json({
          error: "This request changed. Close the form and start a new one.",
        });
      const result = { ref: row.id, payment: row.order.payment };
      if (g && row.order.payment === "pending" && row.order.mode === g.mode) {
        const value = row.order.amount.toFixed(2);
        const back = new URL("/projects?receipt=" + b.requestId, origin).href;
        const [first, ...last] = b.name.split(/\s+/);
        result.checkout = {
          url:
            g.mode === "live"
              ? "https://www.payhere.lk/pay/checkout"
              : "https://sandbox.payhere.lk/pay/checkout",
          fields: {
            merchant_id: g.merchant,
            return_url: back,
            cancel_url: back + "&cancelled=1",
            notify_url: new URL("/api/shop/notify", origin).href,
            order_id: row.id,
            items: title + " source licence",
            amount: value,
            currency: "LKR",
            first_name: first,
            last_name: last.join(" ") || first,
            email: b.billingEmail,
            phone: b.whatsapp,
            address: b.address,
            city: b.city,
            country: "Sri Lanka",
            hash: md5(g.merchant + row.id + value + "LKR" + md5(g.secret)),
          },
        };
      }
      res.json(result);
    },
  );
}
