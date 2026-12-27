import { readFileSync } from "node:fs";
export type Profile = { diet: "veg"|"jain"|"eggetarian"|"nonveg"; allergens: string[]; city: string; budget: number; address?: string; lat?: number; lng?: number };

const pick = (o: any, ...keys: string[]) => {
  for (const k of keys) if (o[k] !== undefined) return o[k];
  throw new Error(`Missing ${keys[0]}. Record has: ${Object.keys(o)}`);
};
const load = (f: string): any[] => JSON.parse(readFileSync(`data/${f}.json`, "utf8"));
const list = (v: any): string[] => (Array.isArray(v) ? v : String(v ?? "").split(/[,;|]/)).map(s => s.trim().toLowerCase()).filter(Boolean);
const yes = (v: any) => v === true || ["true","yes","1"].includes(String(v).toLowerCase());

export const restaurants = new Map(load("restaurants").map(r => {
  const x = { id: String(pick(r,"id","restaurant_id")), name: String(pick(r,"name")), city: String(pick(r,"city")),
    cuisine: list(pick(r,"cuisine","cuisines")), rating: Number(pick(r,"rating")),
    lat: Number(pick(r,"lat","latitude")), lng: Number(pick(r,"lng","lon","longitude")),
    open: yes(pick(r,"is_open","open")) };
  return [x.id, x];
}));
export const dishes = new Map(load("dishes").map(d => {
  const x = { id: String(pick(d,"id","dish_id")), restaurantId: String(pick(d,"restaurant_id","restaurantId")),
    name: String(pick(d,"name")), price: Number(pick(d,"price")), prep: Number(pick(d,"prep_minutes")),
    spice: Number(pick(d,"spice_level")), rating: Number(pick(d,"rating")), allergens: list(pick(d,"allergens")),
    diet: String(pick(d,"diet","veg_type","is_veg","veg")).toLowerCase(), jain: yes(pick(d,"jain","jain_friendly","is_jain")) };
  return [x.id, x];
}));
export type Dish = typeof dishes extends Map<string, infer D> ? D : never;

// The one guardrail. Unknown diet values fail closed.
export function violation(p: Profile, d: Dish): string | null {
  const r = restaurants.get(d.restaurantId);
  if (!r) return "unknown restaurant";
  if (!r.open) return "restaurant is closed";
  if (r.city.toLowerCase() !== p.city.toLowerCase()) return "restaurant is in another city";
  const norm = (a: string) => a.trim().toLowerCase().replace(/[ -]+/g, "_").replace(/s$/, "");
  const banned = p.allergens.map(norm);
  const hit = d.allergens.find(a => banned.includes(norm(a)));
  if (hit) return `contains your allergen: ${hit}`;
  const veg = ["veg","vegetarian","true"].includes(d.diet);
  const egg = ["egg","eggetarian"].includes(d.diet);
  if (p.diet === "veg" && !veg) return "not vegetarian";
  if (p.diet === "jain" && !(veg && d.jain)) return "not Jain-friendly";
  if (p.diet === "eggetarian" && !(veg || egg)) return "not eggetarian";
  return null;
}

export function eta(p: Profile, d: Dish) {
  const r = restaurants.get(d.restaurantId)!;
  const peers = [...restaurants.values()].filter(x => x.city === r.city);
  const lat = p.lat ?? peers.reduce((s,x) => s + x.lat, 0) / peers.length;
  const lng = p.lng ?? peers.reduce((s,x) => s + x.lng, 0) / peers.length;
  const km = 111 * Math.hypot(r.lat - lat, (r.lng - lng) * Math.cos(lat * Math.PI / 180));
  return Math.round(d.prep + km * 3); // 3 minutes per km
}
