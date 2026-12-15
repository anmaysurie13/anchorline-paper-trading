import { runDemo } from "../src/lib/demo";
for (const e of runDemo()) console.log(`D${e.day + 1} ${e.time} ${e.kind.padEnd(8)} ${e.verdict ?? ""}`.padEnd(32), e.title, "|", e.detail.slice(0, 110), `| eq ${e.equity} cash ${e.cash} v${e.rulesVersion}`);
