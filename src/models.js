import mongoose from "mongoose";
const { Schema, model } = mongoose;
const opts = { timestamps: true, strict: "throw" };
export const User = model(
  "User",
  new Schema(
    {
      email: { type: String, unique: true, required: true },
      passwordHash: { type: String, required: true },
    },
    opts,
  ),
);
export const Project = model(
  "Project",
  new Schema(
    {
      title: String,
      slug: { type: String, unique: true },
      category: String,
      summary: String,
      description: String,
      stack: [String],
      demoUrl: String,
      repoUrl: String,
      images: [String],
      status: {
        type: String,
        enum: ["draft", "published", "archived"],
        default: "draft",
      },
      featured: Boolean,
      order: Number,
    },
    opts,
  ),
);
export const Service = model(
  "Service",
  new Schema(
    {
      title: String,
      description: String,
      status: {
        type: String,
        enum: ["draft", "published", "archived"],
        default: "draft",
      },
      order: Number,
    },
    opts,
  ),
);
export const Message = model(
  "Message",
  new Schema(
    {
      name: String,
      email: String,
      whatsapp: String,
      company: String,
      service: String,
        message: String,
        purchaseKey: {type:String, unique:true, sparse:true},
        order: {type: new Schema({product:String, plan:String, amount:Number, mode:String, payment:String}, {_id:false}), default:undefined},
      status: {
        type: String,
        enum: ["new", "read", "replied", "closed"],
        default: "new",
      },
      notes: String,
    },
    opts,
  ),
);
export const Lead = model(
  "Lead",
  new Schema(
    {
      name: String,
      email: String,
      whatsapp: String,
      company: String,
      service: String,
      status: String,
      notes: String,
    },
    opts,
  ),
);
export const Client = model(
  "Client",
  new Schema(
    {
      title: String,
      clientName: String,
      email: String,
      whatsapp: String,
      description: String,
      status: String,
      dueDate: String,
      notes: String,
    },
    opts,
  ),
);
export const Task = model(
  "Task",
  new Schema(
    {
      title: String,
      clientProject: { type: Schema.Types.ObjectId, ref: "Client" },
      kind: String,
      status: String,
      dueDate: String,
      notes: String,
      order: Number,
    },
    opts,
  ),
);
export const Testimonial = model(
  "Testimonial",
  new Schema(
    {
      name: String,
      role: String,
      quote: String,
      status: {
        type: String,
        enum: ["pending", "approved", "rejected"],
        default: "pending",
      },
      verified: Boolean,
      consent: Boolean,
      notes: String,
    },
    opts,
  ),
);
export const Settings = model(
  "Settings",
  new Schema(
    {
      key: { type: String, unique: true },
      heroTitle: String,
      heroDescription: String,
      about: String,
      email: String,
      whatsapp: String,
      phone: String,
      github: String,
      linkedin: String,
      availability: String,
    },
    opts,
  ),
);
export const Media = model(
  "Media",
  new Schema({ data: Buffer, mime: String, name: String, size: Number }, opts),
);
export const models = {
  projects: Project,
  services: Service,
  messages: Message,
  leads: Lead,
  clients: Client,
  tasks: Task,
  testimonials: Testimonial,
};
