import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { neon } from "@neondatabase/serverless";

const sql = neon(process.env.DATABASE_URL!);
(async () => {
  const dir = join(__dirname, "..", "db", "migrations");
  await sql.query("CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if ((await sql.query("SELECT 1 FROM schema_migrations WHERE id=$1", [f])).length) continue;
    const stmts = readFileSync(join(dir, f), "utf8").split(/;\s*$/m).map((s) => s.replace(/^\s*--.*$/gm, "").trim()).filter(Boolean);
    await sql.transaction([...stmts.map((s) => sql.query(s)), sql.query("INSERT INTO schema_migrations(id) VALUES($1)", [f])]);
    console.log("applied", f);
  }
  console.log("migrations up to date");
})().catch((e) => { console.error(e); process.exit(1); });
