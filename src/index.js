import mongoose from "mongoose";
import MongoStore from "connect-mongo";
import { createApp } from "./app.js";
import dns from "node:dns";

dns.setServers(["1.1.1.1", "8.8.8.8"]);
const {
  MONGODB_URI,
  SESSION_SECRET,
  APP_ORIGIN,
  NODE_ENV,
  PORT = "4000",
  TRUST_PROXY = "0",
} = process.env;
if (!MONGODB_URI) throw new Error("Set MONGODB_URI in server/.env");
await mongoose.connect(MONGODB_URI);
const store = MongoStore.create({
  client: mongoose.connection.getClient(),
  collectionName: "sessions",
  ttl: 28800,
});
const app = createApp({
  store,
  secret: SESSION_SECRET,
  origin: APP_ORIGIN,
  production: NODE_ENV === "production",
  trustProxy: Number(TRUST_PROXY),
});
const server = app.listen(Number(PORT), () =>
  console.log(`VEXA API ready on http://localhost:${PORT}`),
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () =>
    server.close(async () => {
      await mongoose.disconnect();
      process.exit(0);
    }),
  );
