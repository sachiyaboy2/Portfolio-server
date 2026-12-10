import { z } from "zod";
const text = (max = 5000) => z.string().trim().max(max);
const required = (max = 200) => text(max).min(1);
const url = text(1000).refine(
  (v) =>
    !v ||
    (/^https:\/\//i.test(v) &&
      (() => {
        try {
          return !!new URL(v).hostname;
        } catch {
          return false;
        }
      })()),
  "Use a valid https:// URL",
);
export const whatsappNumber = z.string().trim().max(32)
  .regex(/^[+\d\s()-]+$/, "Enter a WhatsApp number with country code or a Sri Lankan number starting with 0.")
  .transform(value => value.replace(/[\s()-]/g, ""))
  .transform(value => /^0[1-9]\d{8}$/.test(value) ? "+94" + value.slice(1) : value.replace(/^00/, "+").replace(/^(?=[1-9])/, "+"))
  .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/, "Use a country code, for example +94 77 123 4567."));
const optionalWhatsapp = z.union([z.literal(""), whatsappNumber]).default("");
const status = z.enum(["draft", "published", "archived"]).default("draft");
const order = z.number().int().min(0).max(10000).default(0);
export const id = z.string().regex(/^[a-f\d]{24}$/i);
export const schemas = {
  projects: z
    .object({
      title: required(),
      slug: required(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
      category: required(100),
      summary: required(400),
      description: text(10000).default(""),
      stack: z.array(required(50)).max(20).default([]),
      demoUrl: url.default(""),
      repoUrl: url.default(""),
      images: z.array(id).max(12).default([]),
      status,
      featured: z.boolean().default(false),
      order,
    })
    .strict(),
  services: z
    .object({ title: required(), description: required(2000), status, order })
    .strict(),
  messages: z
    .object({
      status: z.enum(["new", "read", "replied", "closed"]),
      notes: text().default(""),
    })
    .strict(),
  leads: z
    .object({
      name: required(),
      whatsapp: optionalWhatsapp,
      company: text(200).default(""),
      service: text(200).default(""),
      status: z
        .enum(["new", "qualified", "proposal", "won", "lost"])
        .default("new"),
      notes: text().default(""),
    })
    .strict(),
  clients: z
    .object({
      title: required(),
      clientName: required(),
      whatsapp: optionalWhatsapp,
      description: text().default(""),
      status: z
        .enum(["planning", "active", "on-hold", "completed"])
        .default("planning"),
      dueDate: text(10)
        .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v))
        .default(""),
      notes: text().default(""),
    })
    .strict(),
  tasks: z
    .object({
      title: required(),
      clientProject: id,
      kind: z.enum(["task", "milestone"]).default("task"),
      status: z.enum(["todo", "in-progress", "done"]).default("todo"),
      dueDate: text(10)
        .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v))
        .default(""),
      notes: text().default(""),
      order,
    })
    .strict(),
  testimonials: z
    .object({
      name: required(),
      role: text(200).default(""),
      quote: required(2000),
      status: z.enum(["pending", "approved", "rejected"]).default("pending"),
      verified: z.boolean().default(false),
      consent: z.boolean().default(false),
      notes: text().default(""),
    })
    .strict()
    .refine(
      (v) => v.status !== "approved" || (v.verified && v.consent),
      "Approval requires verification and permission to publish",
    ),
  settings: z
    .object({
      heroTitle: required(160),
      heroDescription: required(600),
      about: required(3000),
      whatsapp: optionalWhatsapp,
      github: url,
      linkedin: url,
      availability: required(100),
    })
    .strict(),
};
export const contactSchema = z
  .object({
    name: required(100),
    whatsapp: whatsappNumber,
    company: text(200).default(""),
    service: text(200).default(""),
    message: required(5000).min(20),
    website: text(200).default(""),
    startedAt: z.number().int().positive(),
  })
  .strict();
