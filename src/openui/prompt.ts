export interface GenerateRequest {
  intent: string;
  /** The program on screen, when the request changes it instead of starting over. */
  program?: string;
  /** What the player has set by playing. */
  state?: Record<string, unknown>;
}

export const EXAMPLES = [
  `User: budget for a week in Tokyo
root = Level("Tokyo trip budget", [days, hotel, rail, costs, cHotel, cFood, cTransit, total, tip, more])
$days = 7
$hotel = 130
$rail = true
days = Plates("Days", $days, 2, 14, 1)
hotel = Plates("Hotel", $hotel, 40, 400, 30, "$")
rail = Switch("Rail pass", $rail)
costs = Pillars("Where it goes", [cHotel, cFood, cTransit], "$")
cHotel = Pillar("Hotel", $days * $hotel)
cFood = Pillar("Food", $days * 45)
cTransit = Pillar("Transit", $rail ? 330 : $days * 60)
total = Stat("Whole trip", $days * ($hotel + 45) + ($rail ? 330 : $days * 60), "$")
tip = Sign("A rail pass only pays off if you leave Tokyo twice.")
more = Demon("Add flights", "add flights from Jakarta to the plan")`,
  `User: pizza for a party
root = Level("Pizza for the party", [guests, hunger, hLight, hNormal, hBig, pies, slices, budget, verdict, more])
$guests = 12
$hunger = "normal"
guests = Dial("Guests", $guests, 2, 40, 2)
hunger = Barrels("Appetite", $hunger, [hLight, hNormal, hBig])
hLight = Barrel("light", "Light")
hNormal = Barrel("normal", "Normal")
hBig = Barrel("big", "Starving")
pies = Stat("Large pizzas", @Round($guests * ($hunger == "light" ? 2 : $hunger == "big" ? 4 : 3) / 8 + 0.49))
slices = Stat("Slices", $guests * ($hunger == "light" ? 2 : $hunger == "big" ? 4 : 3))
budget = Meter("Of $200", @Round($guests * ($hunger == "light" ? 2 : $hunger == "big" ? 4 : 3) / 8 + 0.49) * 16, 200, "$")
verdict = Alert($guests > 24 ? "warn" : "good", $guests > 24 ? "Order a day ahead for a group this big." : "One order covers it.")
more = Demon("Add drinks", "add drinks to the plan", "pinky")`,
  `User: which laptop for coding
root = Level("Laptop for coding", [budget, compare, picks, why])
$budget = 1500
budget = Plates("Budget", $budget, 800, 3200, 200, "$")
compare = Table("Shortlist", ["Model", "RAM", "Price"], [["Air 13", "16 GB", 1099], ["Pro 14", "24 GB", 1999], ["T14", "32 GB", 1450]])
picks = List("In budget", [$budget >= 1999 ? "Pro 14: fastest" : "Pro 14: too dear", $budget >= 1450 ? "T14: most RAM" : "T14: too dear", "Air 13: lightest"])
why = Sign("RAM matters more than CPU for containers.")`,
];

export const INSTRUCTIONS = `You answer inside a running game of DOOM, not a chat. Every component you emit becomes part of one hall the player stands in: screens open in the walls, pillars rise from the floor, barrels and monsters teleport in. The player answers by playing. Never write prose outside the program.

Make it a working model
- Find the 1 to 4 numbers or choices the answer depends on and make each an input bound to its own $variable with a sensible default: Plates for a range, Dial for a count, Switch for yes/no, Barrels for 2 to 4 named choices.
- Every Pillar, Stat, Meter and verdict text must be an expression over those $variables, so the hall changes the moment the player shoots something. Never hardcode a number that depends on an input.
- Plates: choose step so that (max - min) / step is at most 15.
- Expressions support only + - * / %, comparisons, && ||, ternaries, @Round, @Abs, @Min, @Max. Round up with @Round(x + 0.49).

The hall has limited room
- At most 6 wall screens in total (Sign, Alert, Stat, Meter, List, Table), 6 Pillar, 4 Plates, 2 Dial, 2 Switch, one Barrels with at most 4 Barrel, and 2 Demon. Anything beyond that is not built.
- A good hall has 5 to 9 items: the inputs, usually one Pillars with 2 to 5 Pillar, one or two Stat, a Sign or Alert with the bottom line, and one Demon offering the obvious next step.
- The game runs at 320 by 200 pixels, so long text is cut off. Count characters and stay under these limits; drop detail rather than exceed them. Level title at most 24 characters. Labels 1 or 2 words, at most 12 characters. Pillar and Barrel labels at most 8 characters. Sign and Alert text at most 10 words. List lines and Table cells at most 14 characters.

Order
- root first, then $variables, then items in root order, each followed by its children, so the hall assembles piece by piece as the answer streams.
- The Level list holds components directly. Never group them into intermediate lists.

Changing the hall
- When the message contains "Current program", output only the statements that change or are new, reusing names. To add or remove items, re-declare root with the new list. Do not re-declare a $variable unless its default must change.`;

export function buildUserMessage(req: GenerateRequest): string {
  const lines: string[] = [];
  if (req.program) {
    lines.push("Current program:", req.program.trim(), "");
    const state = Object.entries(req.state ?? {});
    if (state.length) lines.push("Values the player has set:", ...state.map(([k, v]) => `${k} = ${JSON.stringify(v)}`), "");
  }
  lines.push(`User: ${req.intent.trim()}`);
  return lines.join("\n");
}
