import express from "express";
import { z } from "zod";
import { scryptSync, randomBytes, timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { chat } from "./agent.ts";
import * as c from "./core.ts";
import { dishes, restaurants, violation, eta } from "./data.ts";

const profile = z.object({ diet: z.enum(["veg","jain","eggetarian","nonveg"]), allergens: z.array(z.string()), city: z.string(), budget: z.number().positive().default(500), address: z.string().optional(), lat: z.number().optional(), lng: z.number().optional() });
const creds = z.object({ email: z.string().email(), password: z.string().min(8) });
const app = express();
app.use(express.json());
app.use(express.static("public"));
app.post("/api/chat", chat);
const userId = async (req: express.Request) => {
  const t = req.headers.authorization?.replace(/^Bearer /i, "") ?? "";
  const row = (await c.db.query("select user_id from tokens where hash=$1", [c.sha(t)])).rows[0];
  if (!row) throw new Error("Please log in");
  return row.user_id as number;
};
app.get("/api/profile", async (req, res) => {
  try { res.json((await c.db.query("select profile from users where id=$1", [await userId(req)])).rows[0].profile); } catch (e: any) { res.status(401).json({ error: e.message }); }
});
app.put("/api/profile", async (req, res) => {
  try { await c.db.query("update users set profile=$2 where id=$1", [await userId(req), profile.parse(req.body)]); res.json({ ok: true }); } catch (e: any) { res.status(400).json({ error: e.message }); }
});
const route = (fn: (body: any) => Promise<object>) => async (req: express.Request, res: express.Response) => {
  try { res.json(await fn(req.body)); } catch (e: any) { res.status(400).json({ error: e.code === "23505" ? "Email already registered" : e.message }); }
};
const newUser = async (email: string | null, pass: string | null, p: object) =>
  c.issueToken((await c.db.query("insert into users(email,password,profile) values($1,$2,$3) returning id", [email, pass, p])).rows[0].id);

app.post("/api/eval/token", route(async b => ({ token: await newUser(null, null, profile.parse(b)) })));
app.post("/api/signup", route(async b => {
  const { email, password } = creds.parse(b);
  const salt = randomBytes(16).toString("hex");
  return { token: await newUser(email, `${salt}:${scryptSync(password, salt, 32).toString("hex")}`, profile.parse(b.profile)) };
}));
app.post("/api/login", route(async b => {
  const { email, password } = creds.parse(b);
  const u = (await c.db.query("select id,password from users where email=$1", [email])).rows[0];
  const [salt, hash] = u?.password.split(":") ?? [];
  if (!u || !timingSafeEqual(scryptSync(password, salt, 32), Buffer.from(hash, "hex"))) throw new Error("Wrong email or password");
  return { token: await c.issueToken(u.id) };
}));

const line = z.object({ dish_id: z.string(), name: z.string(), price: z.number(), quantity: z.number() });
const cart = { items: z.array(line), total: z.number() };
const hit = z.object({ dish_id: z.string(), name: z.string(), restaurant_id: z.string(), restaurant: z.string(), price: z.number(), spice: z.number(), eta_minutes: z.number() });
const order = { order_id: z.string(), status: z.string(), total: z.number() };

function mcp(u: c.User) {
  const s = new McpServer({ name: "twiggy", version: "1.0.0" });
  const tool = (name: string, description: string, inputSchema: z.ZodRawShape, outputSchema: z.ZodRawShape, run: (a: any) => Promise<any>) =>
    s.registerTool(name, { description, inputSchema, outputSchema }, async (a: any) => {
      try {
        const out = await run(a);
        return { content: [{ type: "text" as const, text: JSON.stringify(out) }], structuredContent: out };
      } catch (e: any) { return { content: [{ type: "text" as const, text: e.message }], isError: true }; }
    });
  tool("search_restaurants", "Search dishes and restaurants that are safe for this user",
    { query: z.string().optional(), veg_only: z.boolean().optional(), cuisine: z.string().optional(), max_price: z.number().optional(), max_eta: z.number().optional(), min_rating: z.number().optional(), min_spice: z.number().min(1).max(5).optional() },
    { results: z.array(hit) }, async a => ({ results: await c.search(u, a) }));
  tool("get_menu", "Safe dishes of one restaurant", { restaurant_id: z.string() },
    { open: z.boolean(), dishes: z.array(z.object({ dish_id: z.string(), name: z.string(), price: z.number(), spice: z.number(), eta_minutes: z.number() })) },
    async a => {
      const r = restaurants.get(a.restaurant_id);
      if (!r) throw new Error("Unknown restaurant");
      return { open: r.open, dishes: [...dishes.values()].filter(d => d.restaurantId === r.id && !violation(u.profile, d))
        .map(d => ({ dish_id: d.id, name: d.name, price: d.price, spice: d.spice, eta_minutes: eta(u.profile, d) })) };
    });
  tool("add_to_cart", "Set a dish's quantity in the cart; 0 removes it", { dish_id: z.string(), quantity: z.number().int().min(0).max(50) }, cart, a => c.addToCart(u, a.dish_id, a.quantity));
  tool("view_cart", "Show the cart", {}, cart, () => c.viewCart(u));
  tool("preview_order", "Preview the order and get a confirmation id. Show it to the user and wait for yes.", {},
    { ...cart, over_budget: z.boolean(), needs_second_confirmation: z.boolean(), confirmation_id: z.string() }, () => c.preview(u));
  tool("place_order", "Place only after the user approves the preview", { confirmation_id: z.string() },
    { placed: z.boolean(), message: z.string(), order_id: z.string().optional(), confirmation_id: z.string().optional() }, a => c.place(u, a.confirmation_id));
  tool("track_order", "Order status", { order_id: z.string() }, order, a => c.track(u, a.order_id));
  tool("cancel_order", "Cancel before preparation", { order_id: z.string() }, order, a => c.cancel(u, a.order_id));
  return s;
}

app.post("/mcp", async (req, res) => {
  try {
    const token = req.headers.authorization?.replace(/^Bearer /i, "") ?? "";
    const u = (await c.db.query("select u.id,u.profile from users u join tokens t on t.user_id=u.id where t.hash=$1", [c.sha(token)])).rows[0];
    if (!u) return void res.status(401).json({ error: "Invalid bearer token" });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => transport.close());
    await mcp(u).connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch { if (!res.headersSent) res.status(500).json({ error: "Server error" }); }
});
app.all("/mcp", (_req, res) => void res.status(405).end());
await c.init();
app.listen(Number(process.env.PORT ?? 3000));
