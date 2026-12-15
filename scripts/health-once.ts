import { healthJob } from "../src/jobs/health";
healthJob().then((r) => { console.log(JSON.stringify({ ok: r.ok, issues: r.issues, alert: r.alert })); process.exit(0); });
