import { createLibrary, defineComponent, markReactive } from "@openuidev/lang-core";
import { z } from "zod/v4";

// Each component is a piece of the hall; DOOM draws it, so there is nothing to render here.
const reactive = <T extends z.ZodType>(s: T) => { markReactive(s as never); return s; };
const scalar = z.union([z.number(), z.string()]);
const none = null as never;

const Sign = defineComponent({ name: "Sign", description: "A wall screen with one or two short sentences.", props: z.object({ text: z.string() }), component: none });
const Alert = defineComponent({ name: "Alert", description: "A wall screen that glows a colour for a warning or a verdict.", props: z.object({ kind: z.enum(["info", "good", "warn", "bad"]), text: z.string() }), component: none });
const Stat = defineComponent({ name: "Stat", description: "A wall screen with one big number.", props: z.object({ label: z.string(), value: scalar, unit: z.string().optional() }), component: none });
const Meter = defineComponent({ name: "Meter", description: "A wall screen with a progress bar filled to value out of max.", props: z.object({ label: z.string(), value: z.number(), max: z.number(), unit: z.string().optional() }), component: none });
const List = defineComponent({ name: "List", description: "A wall screen with a title and up to 4 short lines.", props: z.object({ title: z.string(), items: z.array(z.string()) }), component: none });
const Table = defineComponent({ name: "Table", description: "A wall screen with a small table: at most 3 columns and 4 rows.", props: z.object({ title: z.string(), columns: z.array(z.string()), rows: z.array(z.array(scalar)) }), component: none });
const Pillar = defineComponent({ name: "Pillar", description: "One pillar in a Pillars chart.", props: z.object({ label: z.string(), value: z.number() }), component: none });
const Pillars = defineComponent({ name: "Pillars", description: "A bar chart: stone pillars rise out of the floor, as tall as their value.", props: z.object({ title: z.string(), pillars: z.array(Pillar.ref), unit: z.string().optional() }), component: none });
const Plates = defineComponent({ name: "Plates", description: "A slider: a lane of floor plates; the plate the player stands on sets the number.", props: z.object({ label: z.string(), value: reactive(z.number()), min: z.number(), max: z.number(), step: z.number().optional(), unit: z.string().optional() }), component: none });
const Dial = defineComponent({ name: "Dial", description: "A stepper: the player shoots its minus or plus panel.", props: z.object({ label: z.string(), value: reactive(z.number()), min: z.number().optional(), max: z.number().optional(), step: z.number().optional(), unit: z.string().optional() }), component: none });
const Switch = defineComponent({ name: "Switch", description: "A toggle: a wall switch the player shoots or presses.", props: z.object({ label: z.string(), value: reactive(z.boolean()) }), component: none });
const Barrel = defineComponent({ name: "Barrel", description: "One choice in a Barrels.", props: z.object({ value: scalar, label: z.string() }), component: none });
const Barrels = defineComponent({ name: "Barrels", description: "A single choice: one explosive barrel per option; the player shoots the one they want.", props: z.object({ label: z.string(), value: reactive(scalar), options: z.array(Barrel.ref) }), component: none });
const Demon = defineComponent({ name: "Demon", description: "A button guarded by a monster: killing it sends prompt back to you as a follow-up request.", props: z.object({ label: z.string(), prompt: z.string(), kind: z.enum(["imp", "pinky", "zombie"]).optional() }), component: none });
const item = z.union([Sign.ref, Alert.ref, Stat.ref, Meter.ref, List.ref, Table.ref, Pillars.ref, Plates.ref, Dial.ref, Switch.ref, Barrels.ref, Demon.ref]);
const Level = defineComponent({ name: "Level", description: "The root: a DOOM hall that holds every item.", props: z.object({ title: z.string(), items: z.array(item) }), component: none });

export const library = createLibrary({ root: "Level", components: [Level, Sign, Alert, Stat, Meter, List, Table, Pillars, Pillar, Plates, Dial, Switch, Barrels, Barrel, Demon] });
