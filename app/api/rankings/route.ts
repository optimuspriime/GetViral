import { NextResponse } from "next/server";
import { attachGuestCookie, resolveServerSession } from "@/lib/auth/server-session";
import { getStreamingRankings } from "@/lib/connectors/rankings";
import { sanitizePublicErrorMessage } from "@/lib/server-sanitize";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const platformFilter = searchParams.get("platform")?.trim() || "All platforms";
  const categoryFilter = searchParams.get("category")?.trim() || "All categories";
  const sort = searchParams.get("sort")?.trim() || "viewers";

  const session = await resolveServerSession(request);

  try {
    const base = await getStreamingRankings();

    let liveStreams = base.liveStreams;
    let topChannels = base.topChannels;
    let topCategories = base.topCategories;

    if (platformFilter !== "All platforms") {
      liveStreams = liveStreams.filter((s) => s.platform === platformFilter);
      topChannels = topChannels.filter((c) => c.platform === platformFilter);
      topCategories = topCategories.filter((cat) =>
        cat.platforms.includes(platformFilter as typeof cat.platforms[number]),
      );
    }

    if (categoryFilter !== "All categories") {
      liveStreams = liveStreams.filter(
        (s) => s.category.toLowerCase() === categoryFilter.toLowerCase(),
      );
      topChannels = topChannels.filter(
        (c) => c.category.toLowerCase() === categoryFilter.toLowerCase(),
      );
    }

    topChannels = [...topChannels].sort((a, b) => {
      if (sort === "followers") return (b.followers ?? -1) - (a.followers ?? -1);
      if (sort === "hours_watched") {
        return (b.recordedHoursWatched ?? -1) - (a.recordedHoursWatched ?? -1);
      }
      if (sort === "reach") return (b.reach ?? -1) - (a.reach ?? -1);
      const aLive = a.concurrentViewers ?? -1;
      const bLive = b.concurrentViewers ?? -1;
      if (aLive !== bLive) return bLive - aLive;
      return (b.followers ?? 0) - (a.followers ?? 0);
    });

    // Re-index ranks cleanly after filtering/sorting
    liveStreams = liveStreams.map((s, idx) => ({ ...s, rank: idx + 1 }));
    topChannels = topChannels.map((c, idx) => ({ ...c, rank: idx + 1 }));
    topCategories = topCategories.map((c, idx) => ({ ...c, rank: idx + 1 }));

    const res = NextResponse.json(
      {
        ...base,
        filters: { platform: platformFilter, category: categoryFilter, sort },
        liveStreams,
        topChannels,
        topCategories,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
    attachGuestCookie(res, session);
    return res;
  } catch (err) {
    const safeError = sanitizePublicErrorMessage(
      err instanceof Error ? err.message : undefined,
      "Rankings",
      "Unable to load live streaming rankings right now.",
    );
    const res = NextResponse.json({ error: safeError }, { status: 500 });
    attachGuestCookie(res, session);
    return res;
  }
}
