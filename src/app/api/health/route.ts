import { healthSnapshot } from "@/lib/data";

export const dynamic = "force-dynamic";

/** Public, read-only, no secrets. Used by people and by any external watchdog. */
export async function GET() {
  try {
    const h = await healthSnapshot();
    return Response.json(h, { status: h.status === "ok" ? 200 : 503, headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ status: "down", error: "database unreachable", paper_only: true }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
