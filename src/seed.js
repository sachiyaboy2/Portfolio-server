import "./dns.js";
import mongoose from "mongoose";
import readline from "node:readline";
import { User, Project, Service, Settings } from "./models.js";
import { hashPassword } from "./password.js";
import { z } from "zod";
await mongoose.connect(
  process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/vexa",
);
try {
  const email = z
    .string()
    .email()
    .parse(process.env.ADMIN_EMAIL || "nirvansachintha@gmail.com")
    .toLowerCase();
  if (!(await User.exists({ email }))) {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    process.stdout.write("Create admin password (12–128 characters, hidden): ");
    rl._writeToOutput = () => {};
    const password = await new Promise((resolve) => rl.question("", resolve));
    rl.close();
    process.stdout.write("\n");
    z.string().min(12).max(128).parse(password);
    await User.create({ email, passwordHash: await hashPassword(password) });
    console.log("Admin created.");
  }
  const projects = [
    ["Jobelza", "Web application"],
    ["Hotel Management", "Business software"],
    ["POS", "Business software"],
    ["Tuition Management", "Education"],
    ["Daily Loan Management", "Business software"],
    ["NariCraft", "Web application"],
  ];
  for (const [order, [title, category]] of projects.entries()) {
    const slug = title.toLowerCase().replaceAll(" ", "-");
    await Project.updateOne(
      { slug },
      {
        $setOnInsert: {
          title,
          slug,
          category,
          summary:
            "A project in the VEXA Studio portfolio. A detailed case study will be added soon.",
          description:
            "Project details, screenshots and a live link are being prepared.",
          stack: [],
          images: [],
          demoUrl: "",
          repoUrl: "",
          status: "published",
          featured: order < 2,
          order,
        },
      },
      { upsert: true },
    );
  }
  const services = [
    [
      "Website development",
      "Thoughtful, responsive websites that make your business clear and easy to explore.",
    ],
    [
      "Business web applications",
      "Focused tools for everyday workflows, scoped to your needs and my development experience.",
    ],
    [
      "POS systems",
      "Practical point-of-sale interfaces and business workflows, designed around how you work.",
    ],
    [
      "UI/UX design",
      "Clear journeys, intentional interfaces and responsive layouts for web products.",
    ],
    [
      "LMS systems",
      "Learning platforms and tuition workflows that bring your educational content together.",
    ],
  ];
  for (const [order, [title, description]] of services.entries())
    await Service.updateOne(
      { title },
      { $setOnInsert: { title, description, order, status: "published" } },
      { upsert: true },
    );
  await Settings.updateOne(
    { key: "site" },
    {
      $setOnInsert: {
        heroTitle: "Ideas, engineered.\nExperiences, elevated.",
        heroDescription:
          "Thoughtful websites and practical software. Built with curiosity, crafted with purpose.",
        about:
          "I’m J.M. Sachintha Nirwan, a full-stack developer and the person behind VEXA Studio. I work with the MERN stack to turn ideas into useful web experiences. Alongside my studies at a private campus, I’m building my skills through hands-on projects and continued learning. My approach is simple: understand the problem, agree on an honest scope, and build with care.",
        email: "",
        phone: "",
        github: "",
        linkedin: "",
        availability: "Open to project conversations",
      },
    },
    { upsert: true },
  );
  console.log("Portfolio initialized. Existing content was preserved.");
} finally {
  await mongoose.disconnect();
}
