import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import MongoStore from "connect-mongo";
import request from "supertest";
import sharp from "sharp";
import { createApp } from "../src/app.js";
import {
  User,
  Project,
  Message,
  Testimonial,
  Settings,
} from "../src/models.js";
import { hashPassword } from "../src/password.js";
let mongo, app, admin, token, store;
const origin = "http://localhost:5173";
const project = {
  title: "Example project",
  slug: "example",
  category: "Web application",
  summary: "An honest project summary",
  description: "A case study",
  stack: ["React"],
  images: [],
  status: "draft",
  featured: false,
  order: 0,
  demoUrl: "",
  repoUrl: "",
};
async function agentSession() {
  const agent = request.agent(app);
  const response = await agent.get("/api/auth/session");
  return { agent, csrf: response.body.csrf };
}
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  store = MongoStore.create({
    client: mongoose.connection.getClient(),
    collectionName: "sessions",
  });
  app = createApp({
    store,
    secret: "test-only-secret-of-at-least-32-characters",
    origin,
  });
  await User.create({
    email: "admin@example.test",
    passwordHash: await hashPassword("a-long-test-password"),
  });
  const guest = await agentSession();
  admin = guest.agent;
  const login = await admin
    .post("/api/auth/login")
    .set("x-csrf-token", guest.csrf)
    .send({ email: "admin@example.test", password: "a-long-test-password" });
  assert.equal(login.status, 200);
  token = login.body.csrf;
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
test("unauthenticated users cannot access admin data", async () => {
  assert.equal((await request(app).get("/api/admin/messages")).status, 401);
});
test("CSRF and cross-origin writes are rejected", async () => {
  assert.equal(
    (await admin.post("/api/admin/projects").send(project)).status,
    403,
  );
  assert.equal(
    (
      await admin
        .post("/api/admin/projects")
        .set("x-csrf-token", token)
        .set("Origin", "https://evil.example")
        .send(project)
    ).status,
    403,
  );
});
test("project lifecycle, public visibility, unsafe links and unknown fields", async () => {
  let r = await admin
    .post("/api/admin/projects")
    .set("x-csrf-token", token)
    .send({ ...project, secret: "no" });
  assert.equal(r.status, 400);
  r = await admin
    .post("/api/admin/projects")
    .set("x-csrf-token", token)
    .send({ ...project, demoUrl: "javascript:alert(1)" });
  assert.equal(r.status, 400);
  r = await admin
    .post("/api/admin/projects")
    .set("x-csrf-token", token)
    .send(project);
  assert.equal(r.status, 201);
  const id = r.body._id;
  assert.equal((await request(app).get("/api/public")).body.projects.length, 0);
  r = await admin
    .put(`/api/admin/projects/${id}`)
    .set("x-csrf-token", token)
    .send({ ...project, status: "published" });
  assert.equal(r.status, 200);
  assert.equal((await request(app).get("/api/public")).body.projects.length, 1);
  await admin
    .put(`/api/admin/projects/${id}`)
    .set("x-csrf-token", token)
    .send({ ...project, status: "archived" });
  assert.equal((await request(app).get("/api/public")).body.projects.length, 0);
  assert.equal(
    (await admin.delete(`/api/admin/projects/${id}`).set("x-csrf-token", token))
      .status,
    200,
  );
});
test("contact validation, anti-spam, inbox notes and lead conversion", async () => {
  const { agent, csrf } = await agentSession();
  const message = {
    name: "Test visitor",
    email: "visitor@example.test",
    company: "Example",
    service: "Website",
    message: "I would like to discuss a website for my project.",
    website: "",
    startedAt: Date.now() - 4000,
  };
  assert.equal(
    (
      await agent
        .post("/api/contact")
        .set("x-csrf-token", csrf)
        .send({ ...message, website: "spam" })
    ).status,
    400,
  );
  assert.equal(
    (
      await agent
        .post("/api/contact")
        .set("x-csrf-token", csrf)
        .send({ ...message, startedAt: Date.now() })
    ).status,
    400,
  );
  assert.equal(
    (await agent.post("/api/contact").set("x-csrf-token", csrf).send(message))
      .status,
    201,
  );
  const stored = await Message.findOne();
  assert.equal(stored.status, "new");
  assert.equal(
    (
      await admin
        .put(`/api/admin/messages/${stored.id}`)
        .set("x-csrf-token", token)
        .send({ status: "read", notes: "Follow up next week" })
    ).status,
    200,
  );
  const r = await admin
    .post("/api/admin/leads")
    .set("x-csrf-token", token)
    .send({
      name: stored.name,
      email: stored.email,
      status: "new",
      notes: stored.message,
    });
  assert.equal(r.status, 201);
  const pub = (await request(app).get("/api/public")).body;
  assert.equal(JSON.stringify(pub).includes("visitor@example.test"), false);
});
test("testimonials require verification and consent, never expose private notes", async () => {
  const data = {
    name: "Actual client",
    role: "Founder",
    quote: "A verified review supplied for this test only.",
    status: "approved",
    verified: false,
    consent: false,
    notes: "Private evidence",
  };
  assert.equal(
    (
      await admin
        .post("/api/admin/testimonials")
        .set("x-csrf-token", token)
        .send(data)
    ).status,
    400,
  );
  assert.equal(
    (
      await admin
        .post("/api/admin/testimonials")
        .set("x-csrf-token", token)
        .send({ ...data, verified: true, consent: true })
    ).status,
    201,
  );
  const pub = (await request(app).get("/api/public")).body;
  assert.equal(pub.testimonials.length, 1);
  assert.equal(pub.testimonials[0].notes, undefined);
  await Testimonial.deleteMany();
});
test("image validation, private access, publication and archive revocation", async () => {
  let r = await admin
    .post("/api/admin/media")
    .set("x-csrf-token", token)
    .attach("image", Buffer.from('<svg onload="alert(1)"/>'), "evil.svg");
  assert.equal(r.status, 400);
  const buffer = await sharp({
    create: { width: 20, height: 20, channels: 3, background: "#aaffdd" },
  })
    .png()
    .toBuffer();
  r = await admin
    .post("/api/admin/media")
    .set("x-csrf-token", token)
    .attach("image", buffer, "test.png");
  assert.equal(r.status, 201);
  const media = r.body._id;
  assert.equal((await request(app).get(`/api/media/${media}`)).status, 404);
  assert.equal(
    (await admin.get(`/api/media/${media}`)).headers["content-type"],
    "image/webp",
  );
  let p = await Project.create({
    ...project,
    slug: "image-project",
    images: [media],
    status: "published",
  });
  assert.equal((await request(app).get(`/api/media/${media}`)).status, 200);
  assert.equal(
    (await admin.delete(`/api/admin/media/${media}`).set("x-csrf-token", token))
      .status,
    409,
  );
  p.status = "archived";
  await p.save();
  assert.equal((await request(app).get(`/api/media/${media}`)).status, 404);
  await p.deleteOne();
  assert.equal(
    (await admin.delete(`/api/admin/media/${media}`).set("x-csrf-token", token))
      .status,
    200,
  );
});
test("client projects, task relations and milestones", async () => {
  const c = await admin
    .post("/api/admin/clients")
    .set("x-csrf-token", token)
    .send({
      title: "Client website",
      clientName: "Client",
      email: "client@example.test",
      status: "planning",
    });
  assert.equal(c.status, 201);
  const t = await admin
    .post("/api/admin/tasks")
    .set("x-csrf-token", token)
    .send({
      title: "Launch",
      clientProject: c.body._id,
      kind: "milestone",
      status: "todo",
    });
  assert.equal(t.status, 201);
  assert.equal(
    (
      await admin
        .delete(`/api/admin/clients/${c.body._id}`)
        .set("x-csrf-token", token)
    ).status,
    409,
  );
  assert.equal(
    (
      await admin
        .delete(`/api/admin/tasks/${t.body._id}`)
        .set("x-csrf-token", token)
    ).status,
    200,
  );
  assert.equal(
    (
      await admin
        .delete(`/api/admin/clients/${c.body._id}`)
        .set("x-csrf-token", token)
    ).status,
    200,
  );
});
test("service and site content updates persist", async () => {
  const service = await admin
    .post("/api/admin/services")
    .set("x-csrf-token", token)
    .send({
      title: "Website development",
      description: "Practical web experiences",
      status: "published",
      order: 0,
    });
  assert.equal(service.status, 201);
  assert.equal((await request(app).get("/api/public")).body.services.length, 1);
  const settings = {
    heroTitle: "Ideas, engineered.",
    heroDescription: "Build with care.",
    about: "A developer learning and building.",
    email: "",
    phone: "",
    github: "",
    linkedin: "",
    availability: "Open to conversations",
  };
  assert.equal(
    (
      await admin
        .put("/api/admin/settings")
        .set("x-csrf-token", token)
        .send(settings)
    ).status,
    200,
  );
  assert.equal((await Settings.findOne()).heroTitle, settings.heroTitle);
});
test("login rejection and password rotation revoke other sessions", async () => {
  const other = await agentSession();
  let r = await other.agent
    .post("/api/auth/login")
    .set("x-csrf-token", other.csrf)
    .send({ email: "admin@example.test", password: "wrong-password" });
  assert.equal(r.status, 401);
  r = await other.agent
    .post("/api/auth/login")
    .set("x-csrf-token", other.csrf)
    .send({ email: "admin@example.test", password: "a-long-test-password" });
  assert.equal(r.status, 200);
  assert.equal(
    (
      await admin
        .post("/api/auth/password")
        .set("x-csrf-token", token)
        .send({
          currentPassword: "a-long-test-password",
          newPassword: "a-new-long-password",
        })
    ).status,
    200,
  );
  assert.equal((await other.agent.get("/api/admin/overview")).status, 401);
  assert.equal((await admin.get("/api/admin/overview")).status, 401);
});
