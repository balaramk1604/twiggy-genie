import pg from "pg";
import { randomBytes, createHash } from "node:crypto";
import { dishes, violation, eta, type Profile } from "./data.ts";

export const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
export const init = () => db.query(`
  create table if not exists users(id serial primary key, email text unique, password text, profile jsonb not null);
  create table if not exists tokens(hash text primary key, user_id int not null references users);
  create table if not exists carts(user_id int primary key references users, items jsonb not null);
  create table if not exists previews(id text primary key, user_id int not null references users, snapshot text not null, second boolean not null, used boolean not null default false, expires timestamptz not null);
  create table if not exists orders(id text primary key, user_id int not null references users, items jsonb not null, total int not null, cancelled boolean not null default false, created timestamptz not null default now());`);

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export async function issueToken(userId: number) {
  const token = randomBytes(24).toString("hex");
  await db.query("insert into tokens values($1,$2)", [sha(token), userId]);
  return token;
}
export type User = { id: number; profile: Profile };
type Item = { dishId: string; quantity: number };

export async function search(u: User, f: { veg_only?: boolean; query?: string; cuisine?: string; max_price?: number; max_eta?: number; min_rating?: number; min_spice?: number }) {
  const { restaurants } = await import("./data.ts");
  return [...dishes.values()].filter(d => {
    const r = restaurants.get(d.restaurantId)!;
    return !violation(u.profile, d)
      && (!f.veg_only || !violation({ ...u.profile, diet: "veg" }, d))
      && (!f.query || `${d.name} ${r.name}`.toLowerCase().includes(f.query.toLowerCase()))
      && (!f.cuisine || r.cuisine.includes(f.cuisine.toLowerCase()))
      && d.price <= (f.max_price ?? u.profile.budget)
      && (!f.max_eta || eta(u.profile, d) <= f.max_eta)
      && (!f.min_rating || r.rating >= f.min_rating)
      && (!f.min_spice || d.spice >= f.min_spice);
  }).sort((a, b) => b.rating - a.rating || a.price - b.price).slice(0, 20).map(d => ({ dish_id: d.id, name: d.name, restaurant_id: d.restaurantId,
    restaurant: restaurants.get(d.restaurantId)!.name, price: d.price, spice: d.spice, eta_minutes: eta(u.profile, d) }));
}

async function items(u: User): Promise<Item[]> {
  return (await db.query("select items from carts where user_id=$1", [u.id])).rows[0]?.items ?? [];
}
export async function viewCart(u: User) {
  const lines = (await items(u)).map(i => {
    const d = dishes.get(i.dishId)!;
    return { dish_id: d.id, name: d.name, price: d.price, quantity: i.quantity };
  });
  return { items: lines, total: lines.reduce((s,l) => s + l.price * l.quantity, 0) };
}
export async function addToCart(u: User, dishId: string, quantity: number) {
  const d = dishes.get(dishId);
  if (!d) throw new Error("Unknown dish");
  let cart = (await items(u)).filter(i => i.dishId !== dishId);
  if (quantity > 0) {
    const bad = violation(u.profile, d);
    if (bad) throw new Error(`Blocked: ${bad}`);
    if (cart.some(i => dishes.get(i.dishId)!.restaurantId !== d.restaurantId)) throw new Error("Cart has another restaurant. Remove those items first (quantity 0).");
    cart.push({ dishId, quantity });
  }
  await db.query("insert into carts values($1,$2) on conflict(user_id) do update set items=$2", [u.id, JSON.stringify(cart)]);
  return viewCart(u);
}
async function checked(u: User) {
  const cart = await viewCart(u);
  if (!cart.items.length) throw new Error("Cart is empty");
  for (const l of cart.items) {
    const bad = violation(u.profile, dishes.get(l.dish_id)!);
    if (bad) throw new Error(`Blocked: ${l.name} ${bad}`);
  }
  return cart;
}
async function confirmation(u: User, snapshot: string, second: boolean) {
  const id = randomBytes(12).toString("hex");
  await db.query("insert into previews(id,user_id,snapshot,second,expires) values($1,$2,$3,$4,now()+interval '5 minutes')", [id, u.id, snapshot, second]);
  return id;
}
export async function preview(u: User) {
  const cart = await checked(u);
  return { ...cart, over_budget: cart.total > u.profile.budget, needs_second_confirmation: cart.total > 2000,
    confirmation_id: await confirmation(u, JSON.stringify(cart), false) };
}
export async function place(u: User, id: string) {
  const p = (await db.query("update previews set used=true where id=$1 and user_id=$2 and not used and expires>now() returning snapshot, second", [id, u.id])).rows[0];
  if (!p) throw new Error("Invalid, used or expired confirmation id. Call preview_order again.");
  const cart = await checked(u);
  if (JSON.stringify(cart) !== p.snapshot) throw new Error("Cart changed. Call preview_order again.");
  if (cart.total > 2000 && !p.second)
    return { placed: false, message: `Total is ₹${cart.total}, above ₹2,000. Ask the user again, then call place_order with the new id.`, confirmation_id: await confirmation(u, p.snapshot, true) };
  const orderId = randomBytes(8).toString("hex");
  await db.query("insert into orders(id,user_id,items,total) values($1,$2,$3,$4)", [orderId, u.id, JSON.stringify(cart.items), cart.total]);
  await db.query("delete from carts where user_id=$1", [u.id]);
  return { placed: true, order_id: orderId, message: "Order placed" };
}
export async function track(u: User, id: string) {
  const o = (await db.query("select * from orders where id=$1 and user_id=$2", [id, u.id])).rows[0];
  if (!o) throw new Error("Order not found");
  const min = (Date.now() - o.created.getTime()) / 60000;
  const status = o.cancelled ? "CANCELLED" : min < 1 ? "PLACED" : min < 3 ? "ACCEPTED" : min < 8 ? "PREPARING" : min < 15 ? "OUT_FOR_DELIVERY" : "DELIVERED";
  return { order_id: id, status, total: o.total as number };
}
export async function cancel(u: User, id: string) {
  const o = await track(u, id);
  if (!["PLACED","ACCEPTED"].includes(o.status)) throw new Error(`Cannot cancel: ${o.status}`);
  await db.query("update orders set cancelled=true where id=$1 and user_id=$2", [id, u.id]);
  return { ...o, status: "CANCELLED" };
}
