import { NextResponse } from "next/server";
import { attachGuestCookie, resolveServerSession } from "@/lib/auth/server-session";
import { getStreamingRankings } from "@/lib/connectors/rankings";
import { sanitizePublicErrorMessage } from "@/lib/server-sanitize";

export async function POST(request: Request) {
  const session = await resolveServerSession(request);
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get("authorization")?.trim() || "";
  const isAuthorizedCron = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

  try {
    const payload = await getStreamingRankings({
      bypassCache: isAuthorizedCron,
      isManualPoll: !isAuthorizedCron,
    });

    const res = NextResponse.json(
      {
        success: true,
        ...payload,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
    attachGuestCookie(res, session);
    return res;
  } catch (err) {
    const safeError = sanitizePublicErrorMessage(
      err instanceof Error ? err.message : undefined,
      "Rankings",
      "Unable to capture live stream checkpoint right now.",
    );
    const res = NextResponse.json({ success: false, error: safeError }, { status: 500 });
    attachGuestCookie(res, session);
    return res;
  }
}
