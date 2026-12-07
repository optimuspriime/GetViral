import { NextResponse } from "next/server";
import { attachGuestCookie, resolveServerSession } from "@/lib/auth/server-session";
import { fetchPublicYouTubeAudit } from "@/lib/connectors/youtube-public-audit";
import { sanitizePublicErrorMessage } from "@/lib/server-sanitize";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const channelId = searchParams.get("channelId") || searchParams.get("id");
  const handle = searchParams.get("handle");
  const bypassCache = searchParams.get("refresh") === "1";

  const session = await resolveServerSession(request);

  if (!channelId && !handle) {
    const res = NextResponse.json(
      { available: false, error: "YouTube channel identifier or handle is required." },
      { status: 400 },
    );
    attachGuestCookie(res, session);
    return res;
  }

  if (!process.env.YOUTUBE_DATA_API_KEY?.trim()) {
    const res = NextResponse.json(
      {
        available: false,
        unconfigured: true,
        error: "Public YouTube audit is pending server key activation.",
      },
      { status: 200 },
    );
    attachGuestCookie(res, session);
    return res;
  }

  try {
    const audit = await fetchPublicYouTubeAudit({
      channelId,
      handle,
      bypassCache,
    });
    const res = NextResponse.json({
      available: true,
      audit,
    });
    attachGuestCookie(res, session);
    return res;
  } catch (err) {
    const safeError = sanitizePublicErrorMessage(
      err instanceof Error ? err.message : undefined,
      "YouTube",
      "Unable to complete public channel audit right now.",
    );
    const res = NextResponse.json(
      {
        available: false,
        error: safeError,
      },
      { status: 200 },
    );
    attachGuestCookie(res, session);
    return res;
  }
}
