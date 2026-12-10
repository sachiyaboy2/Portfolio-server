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
    whatsapp: "077 123 4567",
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
  assert.equal(stored.whatsapp, "+94771234567");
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
      whatsapp: stored.whatsapp,
      status: "new",
      notes: stored.message,
    });
  assert.equal(r.status, 201);
  const pub = (await request(app).get("/api/public")).body;
  assert.equal(JSON.stringify(pub).includes("+94771234567"), false);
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
      whatsapp: "+44 7700 900123",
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
    whatsapp: "+94 77 123 4567",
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

test("orders keep the server price, deduplicate retries and reach the private inbox", async () => {
  const { agent, csrf } = await agentSession();
  const body = {requestId:crypto.randomUUID(),product:"dining",plan:"source",name:"Demo User",company:"Demo Diner",whatsapp:"0771234567",details:"",accepted:true};
  const post = data => agent.post("/api/shop/orders").set("x-csrf-token",csrf).send(data);
  assert.equal((await agent.get("/api/shop")).body.prices.dining,125000);
  assert.equal((await post({...body,amount:1})).status,400);
  assert.equal((await post({...body,whatsapp:"user@example.test"})).status,400);
  const [first, retry] = await Promise.all([post(body),post(body)]);
  assert.equal(first.status,200); assert.equal(retry.body.ref,first.body.ref);
  const saved = await Message.findById(first.body.ref);
  assert.equal(saved.order.amount,125000); assert.equal(saved.order.payment,"awaiting invoice");
  assert.equal(await Message.countDocuments({purchaseKey:body.requestId}),1);
  assert.equal((await agent.get("/api/shop/receipt/"+body.requestId)).body.ref,saved.id);
  for (const plan of ["launch","agency","exclusive"]) {
    const q=await post({...body,requestId:crypto.randomUUID(),plan,details:"Contact us about deployment"});
    assert.equal(q.body.payment,"quote requested");
  }
});
test("hosted checkout uses authenticated notifications and retains chargebacks", async () => {
  const {createHash,randomUUID}=await import("node:crypto");
  const old = [process.env.PAYHERE_MODE,process.env.PAYHERE_MERCHANT_ID,process.env.PAYHERE_SECRET];
  Object.assign(process.env,{PAYHERE_MODE:"sandbox",PAYHERE_MERCHANT_ID:"test-store",PAYHERE_SECRET:randomUUID()});
  const hash = value => createHash("md5").update(value).digest("hex").toUpperCase();
  try {
    const {agent,csrf}=await agentSession();
    const body={requestId:randomUUID(),product:"pos",plan:"source",name:"Demo User",company:"Example shop",billingEmail:"cashier@example.test",details:"",accepted:true,whatsapp:"0770000000",address:"Test address",city:"Colombo"};
    const {body:response}=await agent.post("/api/shop/orders").set("x-csrf-token",csrf).send(body);
    assert.equal(response.checkout.fields.amount,"110000.00");
    assert.equal(response.checkout.fields.phone,"+94770000000");
    assert.equal(response.checkout.fields.email, body.billingEmail);
    const invoice = await agent.post("/api/shop/orders").set("x-csrf-token",csrf).send({...body, requestId:randomUUID(), billingEmail:undefined, address:undefined, city:undefined});
    assert.equal(invoice.body.payment,"awaiting invoice");
    assert.equal(invoice.body.checkout,undefined);
    assert.equal(response.checkout.url,"https://sandbox.payhere.lk/pay/checkout");
    const payload={merchant_id:"test-store",order_id:response.ref,payhere_amount:"110000.00",payhere_currency:"LKR",status_code:"2"};
    const notify=data=>request(app).post("/api/shop/notify").type("form").send(data);
    assert.equal((await notify({...payload,md5sig:"0".repeat(32)})).status,403);
    const signed=code=>({...payload,status_code:code,md5sig:hash("test-store"+response.ref+"110000.00LKR"+code+hash(process.env.PAYHERE_SECRET))});
    assert.equal((await notify(signed("2"))).status,200);
    assert.equal((await Message.findById(response.ref)).order.payment,"paid");
    await notify(signed("-3")); await notify(signed("2"));
    assert.equal((await Message.findById(response.ref)).order.payment,"charged back");
  } finally {
    ["PAYHERE_MODE","PAYHERE_MERCHANT_ID","PAYHERE_SECRET"].forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];});
  }
});

test("admin edits control the shop, checkout and historical orders",async()=>{
  const guest=await agentSession();
  assert.equal((await guest.agent.get("/api/admin/catalog")).status,401);
  const session=await agentSession();
  const login=await session.agent.post("/api/auth/login").set("x-csrf-token",session.csrf).send({email:"catalog@example.test",password:"not-a-password"});
  assert.equal(login.status,401);
  const account=await User.create({email:"shopeditor@example.test",passwordHash:await hashPassword("unique-editor-password")});
  const signed=await session.agent.post("/api/auth/login").set("x-csrf-token",session.csrf).send({email:account.email,password:"unique-editor-password"});
  assert.equal(signed.status,200);
  const current=(await session.agent.get("/api/admin/catalog")).body;
  const save=d=>session.agent.put("/api/admin/catalog").set("x-csrf-token",signed.body.csrf).send(d);
  const photo=await sharp({create:{width:6,height:5,channels:3,background:"red"}}).png().toBuffer();
  const upload=async name=>(await session.agent.post("/api/admin/media").set("x-csrf-token",signed.body.csrf).attach("image",photo,name)).body._id;
  const firstPhoto=await upload("first.png"),newPhoto=await upload("replacement.png"),customPhoto=await upload("shop.png");
  const home=await Project.create({...project,title:"Hotel Dining",slug:"hotel-management",images:[firstPhoto],status:"published"});
  const publicShop=async()=>(await guest.agent.get("/api/shop")).body.products.find(p=>p.id==="dining");
  assert.equal((await publicShop()).coverUrl,"/api/media/"+firstPhoto);
  await Project.updateOne({_id:home._id},{$set:{images:[newPhoto]}});
  assert.equal((await publicShop()).coverUrl,"/api/media/"+newPhoto);
  const item={...current.products[0],title:"Kitchen Studio",price:144000,id:"kitchen-test"};
  current.page.heading="Our software"; item.coverMediaId=customPhoto;current.products.unshift(item);
  const saved=await save(current); assert.equal(saved.status,200);
  assert.equal((await save(current)).status,409);
  const shop=(await guest.agent.get("/api/shop")).body;
  assert.equal(shop.products[0].coverUrl,"/api/media/"+customPhoto);
  assert.equal((await guest.agent.get("/api/media/"+customPhoto)).status,200);
  assert.equal((await session.agent.delete("/api/admin/media/"+customPhoto).set("x-csrf-token",signed.body.csrf)).status,409);
  await Project.updateOne({_id:home._id},{$set:{title:"Different name",slug:"renamed-hotel"}});
  assert.equal((await publicShop()).coverUrl,"/api/media/"+newPhoto);
  assert.equal(shop.page.heading,"Our software");assert.equal(shop.products[0].title,"Kitchen Studio");assert.equal(shop.prices[item.id],144000);
  const order={requestId:crypto.randomUUID(),product:item.id,plan:"source",name:"Customer",company:"Restaurant",whatsapp:"+94771234567",details:"",accepted:true,expectedAmount:144000};
  const buy=b=>guest.agent.post("/api/shop/orders").set("x-csrf-token",guest.csrf).send(b);
  assert.equal((await buy({...order,expectedAmount:125000})).status,409);
  const receipt=await buy(order);assert.equal(receipt.status,200);
  const changed=saved.body;changed.products[0].published=false;
  assert.equal((await save(changed)).status,200);
  assert.ok(!(await guest.agent.get("/api/shop")).body.products.some(p=>p.id===item.id));
  assert.equal((await guest.agent.get("/api/media/"+customPhoto)).status,404);
  await Project.updateOne({_id:home._id},{$set:{status:"draft"}});
  assert.equal((await publicShop()).coverUrl,"");
  assert.equal((await guest.agent.get("/api/media/"+newPhoto)).status,404);
  assert.equal((await buy({...order,requestId:crypto.randomUUID()})).status,404);
  assert.equal((await buy(order)).body.ref,receipt.body.ref);
  assert.equal((await Message.findById(receipt.body.ref)).order.amount,144000);
});
