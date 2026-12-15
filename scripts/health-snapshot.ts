import { healthSnapshot } from "../src/lib/data";
healthSnapshot().then((h) => { console.log(JSON.stringify(h)); process.exit(0); }).catch((e) => { console.log("ERR", String(e)); process.exit(0); });
