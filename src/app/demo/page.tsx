import { Shell, PageTitle } from "@/components/ui";
import DemoPlayer from "@/components/DemoPlayer";
import { runDemo } from "@/lib/demo";

export const dynamic = "force-dynamic";
export const metadata = { title: "Demo mode (simulation) — Anchorline Capital" };

export default function DemoPage() {
  const events = runDemo(); // pure: no network, no database, no broker
  return (
    <Shell active="/demo">
      <PageTitle title="Demo mode" sub="Watch three pilot days replayed through the agent's real decision code: news in, Gemini proposes, nine checks decide, exits on time, email rule changes, learning." />
      <DemoPlayer events={events} />
    </Shell>
  );
}
