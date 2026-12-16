import { onMonid, streamProgram } from "./api";
import { Hall } from "./apply";
import { boot } from "./engine";
import { emptySeats, plan, type Frame } from "./hall";
import { Session, type Snapshot } from "./openui/runtime";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("canvas"), form = $<HTMLFormElement>("ask"), prompt = $<HTMLInputElement>("prompt");
const PRESETS = ["top Hacker News stories right now", "what is Reddit saying about DOOM", "bitcoin vs ethereum price today", "budget for a week in Tokyo", "pizza for a party of 12"];

let hall: Hall | null = null;
let seats = emptySeats();
let pending: Snapshot | null = null;

const HOW: [keyof Frame, string, (v: never) => string][] = [
  ["screens", "wall screen", (v: { kind: string }) => v.kind],
  ["bars", "pillar", (v: { label: string; value: string }) => `${v.label} ${v.value}`],
  ["sliders", "walk the plates", (v: { label: string; text: string }) => `${v.label} = ${v.text}`],
  ["counters", "shoot - or +", (v: { label: string; text: string }) => `${v.label} = ${v.text}`],
  ["toggles", "shoot the switch", (v: { label: string; value: boolean }) => `${v.label} = ${v.value ? "on" : "off"}`],
  ["options", "shoot the barrel", (v: { label: string; chosen: boolean }) => `${v.label}${v.chosen ? " (chosen)" : ""}`],
  ["demons", "kill the monster", (v: { label: string }) => v.label],
];

function legend(frame: Frame, error?: string) {
  const items: string[] = [];
  for (const [kind, how, text] of HOW)
    for (const v of frame[kind] as unknown[]) if (v) items.push(`<li><b>${how}</b> ${escape(text(v as never))}</li>`);
  if (frame.dropped.length) items.push(`<li class="err">No room in the hall for: ${escape(frame.dropped.join(", "))}</li>`);
  if (error) items.push(`<li class="err">${escape(error)}</li>`);
  $("legend").innerHTML = items.join("") || "<li>Empty. Ask something.</li>";
}
const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function show(s: Snapshot) {
  pending = s;
  const source = $("source");
  source.textContent = s.source;
  source.scrollTop = source.scrollHeight;
  $("status").textContent = s.streaming ? "streaming..." : s.error ? "failed" : s.source ? "done" : "";
  busy(s.streaming, s.source ? "BUILDING THE LEVEL..." : undefined);
  if (!hall) return;
  const frame = plan(s.root, seats);
  hall.apply(frame, s.streaming);
  legend(frame, s.error);
}

/** While an answer is on its way the form is locked, so one question is one request. */
function busy(on: boolean, text?: string) {
  const button = form.querySelector("button")!;
  button.disabled = prompt.disabled = on;
  button.textContent = on ? "WAIT" : "ASK";
  const note = $("busy");
  if (text || !on) note.textContent = text ?? "";
  note.hidden = !on;
}

const session = new Session(streamProgram, show);

let spent = 0;
let say: (text: string) => void = () => {};
onMonid((e) => {
  const li = document.createElement("li");
  li.className = e.step === "error" || e.step === "skip" ? "err" : e.step;
  li.innerHTML = e.step === "done" ? `<b>${escape(`${e.provider} ${e.endpoint}`)}</b> answered for $${(e.cost ?? 0).toFixed(5)}` : escape(e.text);
  $("monid").append(li);
  if (e.step === "discover" || e.step === "run") busy(true, e.step === "run" ? `RUNNING ${e.provider} ON MONID...`.toUpperCase() : "SEARCHING MONID FOR A DATA TOOL...");
  if (e.step === "done") {
    spent += e.cost ?? 0;
    $("spent").textContent = `$${spent.toFixed(5)} spent`;
  }
  say((e.step === "done" ? `MONID: LIVE DATA FROM ${e.provider} FOR $${(e.cost ?? 0).toFixed(5)}` : `MONID: ${e.text}`).toUpperCase());
});

function ask(text: string) {
  const change = text.startsWith("+");
  const intent = text.replace(/^\+\s*/, "").trim();
  if (!intent || prompt.disabled) return;
  $("monid").replaceChildren();
  busy(true, "THINKING...");
  if (!change) seats = emptySeats();
  void session.ask(intent, change);
  canvas.focus();
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  if (prompt.disabled) return;
  ask(prompt.value);
  prompt.value = "";
});
for (const p of PRESETS) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = p;
  b.onclick = () => {
    prompt.value = p;
    prompt.focus();
  };
  $("presets").append(b);
}
// The engine reads keys from the canvas only, so a key still held when focus leaves would never be released.
const held = new Map<string, KeyboardEventInit>();
canvas.addEventListener("keydown", (e) => { if (e.code !== "KeyT") held.set(e.code, { key: e.key, code: e.code, keyCode: e.keyCode, which: e.which }); }, true);
canvas.addEventListener("keyup", (e) => held.delete(e.code), true);
canvas.addEventListener("blur", () => {
  for (const init of held.values()) canvas.dispatchEvent(new KeyboardEvent("keyup", { ...init, bubbles: true }));
  held.clear();
});
canvas.addEventListener("keydown", (e) => {
  if (e.code !== "KeyT") return;
  e.preventDefault();
  e.stopPropagation();
  prompt.focus();
}, true);
prompt.addEventListener("keydown", (e) => { if (e.key === "Escape") canvas.focus(); });

boot(canvas)
  .then((engine) => {
    $("boot").hidden = true;
    hall = new Hall(engine, { set: (name, value) => session.set(name, value), ask: (p) => ask(`+${p}`) });
    say = (text) => engine.message(text);
    say("ASK ANYTHING. THE ANSWER IS THIS ROOM.");
    let shown = "";
    setInterval(() => {
      const at = hall?.look(), html = at ? `${at.how ? `<b>${escape(at.how)}</b> ` : ""}${escape(at.text)}` : "";
      if (html === shown) return;
      shown = html;
      $("look").innerHTML = html;
      $("look").hidden = !html;
    }, 120);
    if (pending) show(pending);
    canvas.focus();
    // For end-to-end tests.
    Object.assign(window, { doom: { engine, session, ask } });
  })
  .catch((e) => { $("boot").textContent = `DOOM failed to start: ${e instanceof Error ? e.message : e}`; });
