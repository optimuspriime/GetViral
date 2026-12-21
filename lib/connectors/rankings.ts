import "server-only";
import type { Platform } from "@/lib/model";
import { detectCreatorCountry, resolveCountryCode } from "@/lib/country-detector";
import {
  detectCreatorLanguage,
  extractContentTypeFormat,
  extractYouTubeCategory,
  formatChannelAgeLabel,
} from "@/lib/creator-metadata";
import { lookupKick } from "@/lib/connectors/kick";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { sanitizePublicSourceLabel } from "@/lib/public-labels";

export interface StreamSamplePoint {
  polledAt: string;
  ccv: number;
}

export interface StitchedStreamSession {
  id: string;
  accountId: string;
  platform: Platform;
  externalStreamId: string | null;
  title: string;
  category: string;
  language: string | null;
  startedAt: string;
  lastSeenAt: string;
  endedAt: string | null;
  status: "live" | "pending_close" | "closed";
  airtimeMinutes: number;
  peakCcv: number;
  avgCcv: number;
  hoursWatched: number;
  sampleCount: number;
}

export interface VerifiedAudienceSlice {
  label: string;
  sharePercent: number;
  source: string;
}

export interface LiveBroadcastEntry {
  rank: number;
  creatorId: string;
  accountId: string;
  streamId: string;
  name: string;
  handle: string;
  platform: Platform;
  profileUrl: string;
  avatarUrl: string | null;
  title: string;
  category: string;
  contentType: string;
  channelAgeLabel: string | null;
  country: string | null;
  language: string | null;
  verifiedAudienceCountry: VerifiedAudienceSlice | null;
  verifiedAudienceAge: VerifiedAudienceSlice | null;
  businessEmail: string | null;
  isLive: boolean;
  concurrentViewers: number;
  peakViewers: number;
  avgViewers: number;
  recordedHoursWatched: number | null;
  airtimeMinutes: number | null;
  sampleCount: number;
  subscribers: number | null;
  avgVideoViews: number | null;
  startedAt: string | null;
  source: string;
  fetchedAt: string;
}

export interface RankedChannelEntry {
  rank: number;
  creatorId: string;
  accountId: string;
  name: string;
  handle: string;
  platform: Platform;
  profileUrl: string;
  avatarUrl: string | null;
  category: string;
  contentType: string;
  channelAgeLabel: string | null;
  country: string | null;
  language: string | null;
  verifiedAudienceCountry: VerifiedAudienceSlice | null;
  verifiedAudienceAge: VerifiedAudienceSlice | null;
  businessEmail: string | null;
  isLive: boolean;
  concurrentViewers: number | null;
  followers: number | null;
  reach: number | null;
  reachMetric: "avg_live_viewers" | "avg_video_views";
  recordedHoursWatched: number | null;
  peakViewers: number | null;
  sampleCount: number;
  source: string;
  fetchedAt: string;
}

export interface CategoryLeaderboardEntry {
  rank: number;
  category: string;
  liveStreamsCount: number;
  trackedChannelsCount: number;
  totalLiveViewers: number;
  totalFollowers: number;
  recordedHoursWatched: number | null;
  peakChannelName: string;
  peakChannelId: string;
  peakChannelViewers: number;
  platforms: Platform[];
}

export interface PlatformOverviewEntry {
  platform: Platform;
  connected: boolean;
  mode: "active_live_and_search" | "active_handle_lookup" | "pending_activation" | "requires_oauth";
  liveStreamsCount: number;
  trackedChannelsCount: number;
  totalLiveViewers: number;
  topCategory: string | null;
  statusSummary: string;
}

export interface RankingsSnapshotPayload {
  retrievedAt: string;
  cached: boolean;
  pollCount: number;
  nextManualPollAt: string;
  cooldownSeconds: number;
  historyReady: boolean;
  historyNote: string;
  summary: {
    liveBroadcastsNow: number;
    totalLiveViewers: number;
    peakStreamName: string | null;
    peakStreamViewers: number;
    peakStreamPlatform: Platform | null;
    topCategory: string | null;
    trackedChannels: number;
    recordedHoursWatchedTotal: number;
  };
  liveStreams: LiveBroadcastEntry[];
  topChannels: RankedChannelEntry[];
  topCategories: CategoryLeaderboardEntry[];
  platformOverview: PlatformOverviewEntry[];
}

const RANKINGS_CACHE_TTL_MS = 5 * 60 * 1000;
const MANUAL_POLL_COOLDOWN_MS = 60 * 1000;
const DISCONNECT_GRACE_MINUTES = 15;

const KICK_PUBLIC_ROSTER = [
  "xqc",
  "adinross",
  "trainwreckstv",
  "nickmercs",
  "westcol",
  "n3on",
  "shroud",
  "sam",
];

// In-memory stateful session & polling cache
const sessionStore = new Map<string, StitchedStreamSession>();
let cachedSnapshot: { payload: RankingsSnapshotPayload; expiresAt: number } | null = null;
let totalPollCycles = 0;
let lastPollEpochMs = 0;

export function clearRankingsCache(): void {
  cachedSnapshot = null;
  sessionStore.clear();
  totalPollCycles = 0;
  lastPollEpochMs = 0;
}

/**
 * Computes time-weighted Hours Watched, Airtime (minutes), Average CCV, and Peak CCV
 * directly from ordered timestamped samples. Requires >= 2 time-separated checkpoints
 * to compute accumulated watch-hours without inventing telemetry.
 */
export function computeStreamingRollups(samples: StreamSamplePoint[]): {
  hoursWatched: number;
  airtimeMinutes: number;
  avgCcv: number;
  peakCcv: number;
  sampleCount: number;
} {
  if (samples.length === 0) {
    return { hoursWatched: 0, airtimeMinutes: 0, avgCcv: 0, peakCcv: 0, sampleCount: 0 };
  }

  const ordered = [...samples]
    .map((s) => ({ ms: new Date(s.polledAt).getTime(), ccv: Math.max(0, Math.round(s.ccv)) }))
    .filter((s) => Number.isFinite(s.ms))
    .sort((a, b) => a.ms - b.ms);

  if (ordered.length === 0) {
    return { hoursWatched: 0, airtimeMinutes: 0, avgCcv: 0, peakCcv: 0, sampleCount: 0 };
  }

  const peakCcv = ordered.reduce((mx, s) => (s.ccv > mx ? s.ccv : mx), 0);

  if (ordered.length === 1) {
    return {
      hoursWatched: 0,
      airtimeMinutes: 0,
      avgCcv: ordered[0].ccv,
      peakCcv,
      sampleCount: 1,
    };
  }

  let totalMinutes = 0;
  let totalHoursWatched = 0;

  for (let i = 1; i < ordered.length; i++) {
    const deltaMinutes = Math.max(0, (ordered[i].ms - ordered[i - 1].ms) / 60000);
    if (deltaMinutes <= 0) continue;
    const midpointCcv = (ordered[i - 1].ccv + ordered[i].ccv) / 2;
    totalMinutes += deltaMinutes;
    totalHoursWatched += midpointCcv * (deltaMinutes / 60);
  }

  const roundedHoursWatched = Math.round(totalHoursWatched * 10) / 10;
  const roundedMinutes = Math.round(totalMinutes * 10) / 10;
  const avgCcv =
    totalMinutes > 0
      ? Math.round(totalHoursWatched / (totalMinutes / 60))
      : ordered[ordered.length - 1].ccv;

  return {
    hoursWatched: roundedHoursWatched,
    airtimeMinutes: roundedMinutes,
    avgCcv,
    peakCcv,
    sampleCount: ordered.length,
  };
}

/**
 * Merges consecutive live polls within `graceMinutes` into a single continuous stream session
 * so brief ISP drops do not split one broadcast into multiple sessions.
 */
export function stitchStreamSession(input: {
  existing: StitchedStreamSession | null;
  accountId: string;
  platform: Platform;
  externalStreamId: string | null;
  title: string;
  category: string;
  language: string | null;
  polledAt: string;
  ccv: number;
  startedAtHint?: string | null;
  graceMinutes?: number;
}): StitchedStreamSession {
  const graceMs = (input.graceMinutes ?? DISCONNECT_GRACE_MINUTES) * 60 * 1000;
  const pollMs = new Date(input.polledAt).getTime();
  const safeCcv = Math.max(0, Math.round(input.ccv));

  if (!input.existing) {
    const initialStartedAt =
      input.startedAtHint && !Number.isNaN(new Date(input.startedAtHint).getTime())
        ? input.startedAtHint
        : input.polledAt;
    return {
      id: `sess-${input.accountId}-${pollMs}`,
      accountId: input.accountId,
      platform: input.platform,
      externalStreamId: input.externalStreamId,
      title: input.title,
      category: input.category,
      language: input.language,
      startedAt: initialStartedAt,
      lastSeenAt: input.polledAt,
      endedAt: null,
      status: "live",
      airtimeMinutes: 0,
      peakCcv: safeCcv,
      avgCcv: safeCcv,
      hoursWatched: 0,
      sampleCount: 1,
    };
  }

  const prev = input.existing;
  const prevMs = new Date(prev.lastSeenAt).getTime();
  const gapMs = Math.max(0, pollMs - prevMs);
  const sameStreamId =
    Boolean(input.externalStreamId && prev.externalStreamId) &&
    input.externalStreamId === prev.externalStreamId;

  // Start a new session only if disconnect exceeded grace period and stream ID changed
  if (prev.status === "closed" || (gapMs > graceMs && !sameStreamId && gapMs > graceMs * 2)) {
    const freshStart =
      input.startedAtHint && !Number.isNaN(new Date(input.startedAtHint).getTime())
        ? input.startedAtHint
        : input.polledAt;
    return {
      id: `sess-${input.accountId}-${pollMs}`,
      accountId: input.accountId,
      platform: input.platform,
      externalStreamId: input.externalStreamId,
      title: input.title,
      category: input.category,
      language: input.language,
      startedAt: freshStart,
      lastSeenAt: input.polledAt,
      endedAt: null,
      status: "live",
      airtimeMinutes: 0,
      peakCcv: safeCcv,
      avgCcv: safeCcv,
      hoursWatched: 0,
      sampleCount: 1,
    };
  }

  const deltaMinutes = gapMs / 60000;
  const addedHoursWatched = deltaMinutes > 0 ? ((prev.avgCcv + safeCcv) / 2) * (deltaMinutes / 60) : 0;
  const totalMinutes = prev.airtimeMinutes + deltaMinutes;
  const totalHw = prev.hoursWatched + addedHoursWatched;
  const nextPeak = Math.max(prev.peakCcv, safeCcv);
  const nextAvg =
    totalMinutes > 0
      ? Math.round(totalHw / (totalMinutes / 60))
      : Math.round((prev.avgCcv * prev.sampleCount + safeCcv) / (prev.sampleCount + 1));

  return {
    ...prev,
    externalStreamId: input.externalStreamId ?? prev.externalStreamId,
    title: input.title || prev.title,
    category: input.category || prev.category,
    language: input.language ?? prev.language,
    lastSeenAt: input.polledAt,
    endedAt: null,
    status: "live",
    airtimeMinutes: Math.round(totalMinutes * 10) / 10,
    peakCcv: nextPeak,
    avgCcv: nextAvg,
    hoursWatched: Math.round(totalHw * 10) / 10,
    sampleCount: prev.sampleCount + 1,
  };
}

async function fetchLiveYouTubeStreams(now: string): Promise<{
  liveStreams: LiveBroadcastEntry[];
  extraChannels: RankedChannelEntry[];
  configured: boolean;
}> {
  const apiKey = process.env.YOUTUBE_DATA_API_KEY?.trim();
  if (!apiKey) {
    return { liveStreams: [], extraChannels: [], configured: false };
  }

  const liveGeneralUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&eventType=live&order=viewCount&q=${encodeURIComponent(
    "live",
  )}&maxResults=20&key=${apiKey}`;
  const liveGamingUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&eventType=live&order=viewCount&q=${encodeURIComponent(
    "gaming",
  )}&maxResults=20&key=${apiKey}`;
  const topChannelSearchUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&order=viewCount&maxResults=20&q=${encodeURIComponent(
    "gaming streaming creators",
  )}&key=${apiKey}`;

  const [liveGeneralRes, liveGamingRes, channelSearchRes] = await Promise.allSettled([
    fetch(liveGeneralUrl, { cache: "no-store" }),
    fetch(liveGamingUrl, { cache: "no-store" }),
    fetch(topChannelSearchUrl, { cache: "no-store" }),
  ]);

  const videoIds: string[] = [];
  for (const resOutcome of [liveGeneralRes, liveGamingRes]) {
    if (resOutcome.status === "fulfilled" && resOutcome.value.ok) {
      const json = (await resOutcome.value.json()) as {
        items?: Array<{ id?: { videoId?: string } }>;
      };
      for (const item of json.items ?? []) {
        if (item.id?.videoId && !videoIds.includes(item.id.videoId)) {
          videoIds.push(item.id.videoId);
        }
      }
    }
  }

  const channelIds = new Set<string>();
  if (channelSearchRes.status === "fulfilled" && channelSearchRes.value.ok) {
    const json = (await channelSearchRes.value.json()) as {
      items?: Array<{ id?: { channelId?: string } }>;
    };
    for (const item of json.items ?? []) {
      if (item.id?.channelId) channelIds.add(item.id.channelId);
    }
  }

  type VideoItem = {
    id: string;
    snippet: {
      channelId: string;
      channelTitle: string;
      title: string;
      description?: string;
      defaultAudioLanguage?: string;
      defaultLanguage?: string;
      thumbnails?: { medium?: { url: string }; default?: { url: string } };
    };
    liveStreamingDetails?: {
      concurrentViewers?: string;
      actualStartTime?: string;
    };
    statistics?: {
      viewCount?: string;
    };
  };

  let videoItems: VideoItem[] = [];
  if (videoIds.length > 0) {
    const vRes = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=snippet,liveStreamingDetails,statistics&id=${videoIds.join(
        ",",
      )}&key=${apiKey}`,
      { cache: "no-store" },
    );
    if (vRes.ok) {
      const vJson = (await vRes.json()) as { items?: VideoItem[] };
      videoItems = vJson.items ?? [];
      for (const v of videoItems) {
        if (v.snippet?.channelId) channelIds.add(v.snippet.channelId);
      }
    }
  }

  type ChannelItem = {
    id: string;
    snippet: {
      title: string;
      customUrl?: string;
      description?: string;
      country?: string;
      publishedAt?: string;
      defaultAudioLanguage?: string;
      defaultLanguage?: string;
      thumbnails?: { high?: { url: string }; default?: { url: string } };
    };
    statistics?: {
      subscriberCount?: string;
      viewCount?: string;
      videoCount?: string;
    };
    topicDetails?: { topicCategories?: string[] };
  };

  const channelMap = new Map<string, ChannelItem>();
  const allCids = Array.from(channelIds);
  for (let i = 0; i < allCids.length; i += 50) {
    const chunk = allCids.slice(i, i + 50);
    const chRes = await fetch(
      `https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,topicDetails&id=${chunk.join(
        ",",
      )}&key=${apiKey}`,
      { cache: "no-store" },
    ).catch(() => null);
    if (chRes && chRes.ok) {
      const chJson = (await chRes.json()) as { items?: ChannelItem[] };
      for (const ch of chJson.items ?? []) {
        channelMap.set(ch.id, ch);
      }
    }
  }

  const liveStreams: LiveBroadcastEntry[] = [];
  const seenLiveChannels = new Set<string>();

  for (const v of videoItems) {
    const ccvRaw = v.liveStreamingDetails?.concurrentViewers;
    const ccv = ccvRaw ? parseInt(ccvRaw, 10) : 0;
    if (!Number.isFinite(ccv) || ccv <= 0) continue;
    if (seenLiveChannels.has(v.snippet.channelId)) continue;
    seenLiveChannels.add(v.snippet.channelId);

    const ch = channelMap.get(v.snippet.channelId);
    const handle = ch?.snippet.customUrl
      ? ch.snippet.customUrl.startsWith("@")
        ? ch.snippet.customUrl
        : `@${ch.snippet.customUrl}`
      : `@${v.snippet.channelId}`;
    const subscribers = ch?.statistics?.subscriberCount
      ? parseInt(ch.statistics.subscriberCount, 10)
      : null;
    const totalViews = ch?.statistics?.viewCount ? parseInt(ch.statistics.viewCount, 10) : null;
    const totalVideos = ch?.statistics?.videoCount ? parseInt(ch.statistics.videoCount, 10) : null;
    const avgVideoViews =
      totalViews !== null && totalVideos && totalVideos > 0
        ? Math.round(totalViews / totalVideos)
        : null;

    const category = extractYouTubeCategory(
      ch?.topicDetails?.topicCategories,
      v.snippet.title,
      v.snippet.description,
    );
    const country =
      resolveCountryCode(ch?.snippet.country) ||
      detectCreatorCountry(handle, ch?.snippet.title || v.snippet.channelTitle, v.snippet.title);
    const language = detectCreatorLanguage(
      v.snippet.defaultAudioLanguage ||
        v.snippet.defaultLanguage ||
        ch?.snippet.defaultAudioLanguage ||
        null,
      v.snippet.title,
      ch?.snippet.description,
    );

    const accountId = `acc-yt-${v.snippet.channelId}`;
    const stitched = stitchStreamSession({
      existing: sessionStore.get(accountId) ?? null,
      accountId,
      platform: "YouTube",
      externalStreamId: v.id,
      title: v.snippet.title,
      category,
      language,
      polledAt: now,
      ccv,
      startedAtHint: v.liveStreamingDetails?.actualStartTime ?? null,
    });
    sessionStore.set(accountId, stitched);

    const startedMs = v.liveStreamingDetails?.actualStartTime
      ? new Date(v.liveStreamingDetails.actualStartTime).getTime()
      : NaN;
    const liveAirtimeMinutes =
      stitched.sampleCount >= 2 && stitched.airtimeMinutes > 0
        ? stitched.airtimeMinutes
        : Number.isFinite(startedMs)
          ? Math.max(1, Math.round((new Date(now).getTime() - startedMs) / 60000))
          : null;

    const chEmailMatch = (ch?.snippet.description || v.snippet.description || "").match(
      /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i,
    );

    liveStreams.push({
      rank: 0,
      creatorId: `yt-${v.snippet.channelId}`,
      accountId,
      streamId: v.id,
      name: ch?.snippet.title || v.snippet.channelTitle,
      handle,
      platform: "YouTube",
      profileUrl: `https://www.youtube.com/${handle}`,
      avatarUrl:
        ch?.snippet.thumbnails?.high?.url ||
        ch?.snippet.thumbnails?.default?.url ||
        v.snippet.thumbnails?.medium?.url ||
        null,
      title: v.snippet.title,
      category,
      contentType: extractContentTypeFormat({
        category,
        title: v.snippet.title,
        bio: ch?.snippet.description,
        isLiveStream: true,
      }),
      channelAgeLabel: formatChannelAgeLabel(ch?.snippet.publishedAt),
      country,
      language,
      verifiedAudienceCountry: null,
      verifiedAudienceAge: null,
      businessEmail: chEmailMatch ? chEmailMatch[1].toLowerCase() : null,
      isLive: true,
      concurrentViewers: ccv,
      peakViewers: stitched.peakCcv,
      avgViewers: stitched.avgCcv,
      recordedHoursWatched: stitched.sampleCount >= 2 ? stitched.hoursWatched : null,
      airtimeMinutes: liveAirtimeMinutes,
      sampleCount: stitched.sampleCount,
      subscribers,
      avgVideoViews,
      startedAt: v.liveStreamingDetails?.actualStartTime ?? null,
      source: sanitizePublicSourceLabel("YouTube", "YouTube Public Channel"),
      fetchedAt: now,
    });
  }

  const extraChannels: RankedChannelEntry[] = [];
  for (const ch of channelMap.values()) {
    const handle = ch.snippet.customUrl
      ? ch.snippet.customUrl.startsWith("@")
        ? ch.snippet.customUrl
        : `@${ch.snippet.customUrl}`
      : `@${ch.id}`;
    const subscribers = ch.statistics?.subscriberCount
      ? parseInt(ch.statistics.subscriberCount, 10)
      : null;
    const totalViews = ch.statistics?.viewCount ? parseInt(ch.statistics.viewCount, 10) : null;
    const totalVideos = ch.statistics?.videoCount ? parseInt(ch.statistics.videoCount, 10) : null;
    const avgViews =
      totalViews !== null && totalVideos && totalVideos > 0
        ? Math.round(totalViews / totalVideos)
        : null;

    const category = extractYouTubeCategory(
      ch.topicDetails?.topicCategories,
      ch.snippet.title,
      ch.snippet.description,
    );
    const country =
      resolveCountryCode(ch.snippet.country) ||
      detectCreatorCountry(handle, ch.snippet.title, ch.snippet.description);
    const language = detectCreatorLanguage(
      ch.snippet.defaultAudioLanguage || ch.snippet.defaultLanguage || null,
      ch.snippet.title,
      ch.snippet.description,
    );

    const accountId = `acc-yt-${ch.id}`;
    const matchingLive = liveStreams.find((ls) => ls.accountId === accountId);

    const emailMatch = (ch.snippet.description || "").match(
      /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i,
    );

    extraChannels.push({
      rank: 0,
      creatorId: `yt-${ch.id}`,
      accountId,
      name: ch.snippet.title,
      handle,
      platform: "YouTube",
      profileUrl: `https://www.youtube.com/${handle}`,
      avatarUrl: ch.snippet.thumbnails?.high?.url || ch.snippet.thumbnails?.default?.url || null,
      category,
      contentType: extractContentTypeFormat({
        category,
        title: ch.snippet.title,
        bio: ch.snippet.description,
        isLiveStream: Boolean(matchingLive),
      }),
      channelAgeLabel: formatChannelAgeLabel(ch.snippet.publishedAt),
      country,
      language,
      verifiedAudienceCountry: null,
      verifiedAudienceAge: null,
      businessEmail: emailMatch ? emailMatch[1].toLowerCase() : null,
      isLive: Boolean(matchingLive),
      concurrentViewers: matchingLive?.concurrentViewers ?? null,
      followers: subscribers,
      reach: matchingLive ? matchingLive.concurrentViewers : avgViews,
      reachMetric: matchingLive ? "avg_live_viewers" : "avg_video_views",
      recordedHoursWatched: matchingLive?.recordedHoursWatched ?? null,
      peakViewers: matchingLive?.peakViewers ?? null,
      sampleCount: matchingLive?.sampleCount ?? 1,
      source: sanitizePublicSourceLabel("YouTube", "YouTube Public Channel"),
      fetchedAt: now,
    });
  }

  return { liveStreams, extraChannels, configured: true };
}

async function fetchLiveTwitchStreams(now: string): Promise<{
  liveStreams: LiveBroadcastEntry[];
  configured: boolean;
}> {
  const clientId = process.env.TWITCH_CLIENT_ID?.trim();
  const clientSecret = process.env.TWITCH_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return { liveStreams: [], configured: false };
  }

  try {
    const tokenRes = await fetch("https://id.twitch.tv/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "client_credentials",
      }),
      cache: "no-store",
    });
    if (!tokenRes.ok) return { liveStreams: [], configured: true };
    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    const accessToken = tokenJson.access_token;
    if (!accessToken) return { liveStreams: [], configured: true };

    const streamsRes = await fetch("https://api.twitch.tv/helix/streams?first=25", {
      headers: {
        "Client-ID": clientId,
        Authorization: `Bearer ${accessToken}`,
      },
      cache: "no-store",
    });
    if (!streamsRes.ok) return { liveStreams: [], configured: true };

    const streamsJson = (await streamsRes.json()) as {
      data?: Array<{
        id: string;
        user_id: string;
        user_login: string;
        user_name: string;
        game_name: string;
        title: string;
        viewer_count: number;
        started_at: string;
        language: string;
        thumbnail_url: string;
      }>;
    };

    const liveStreams: LiveBroadcastEntry[] = [];
    for (const s of streamsJson.data ?? []) {
      const accountId = `acc-twitch-${s.user_id}`;
      const lang = detectCreatorLanguage(s.language, s.title, null);
      const stitched = stitchStreamSession({
        existing: sessionStore.get(accountId) ?? null,
        accountId,
        platform: "Twitch",
        externalStreamId: s.id,
        title: s.title,
        category: s.game_name || "Just Chatting",
        language: lang,
        polledAt: now,
        ccv: s.viewer_count,
        startedAtHint: s.started_at,
      });
      sessionStore.set(accountId, stitched);

      const startedMs = s.started_at ? new Date(s.started_at).getTime() : NaN;
      const airtimeMinutes =
        stitched.sampleCount >= 2 && stitched.airtimeMinutes > 0
          ? stitched.airtimeMinutes
          : Number.isFinite(startedMs)
            ? Math.max(1, Math.round((new Date(now).getTime() - startedMs) / 60000))
            : null;

      liveStreams.push({
        rank: 0,
        creatorId: `twitch-${s.user_id}`,
        accountId,
        streamId: s.id,
        name: s.user_name,
        handle: s.user_login,
        platform: "Twitch",
        profileUrl: `https://www.twitch.tv/${s.user_login}`,
        avatarUrl: s.thumbnail_url
          ? s.thumbnail_url.replace("{width}", "160").replace("{height}", "90")
          : null,
        title: s.title,
        category: s.game_name || "Just Chatting",
        contentType: extractContentTypeFormat({
          category: s.game_name || "Just Chatting",
          title: s.title,
          isLiveStream: true,
        }),
        channelAgeLabel: null,
        country: detectCreatorCountry(s.user_login, s.user_name),
        language: lang,
        verifiedAudienceCountry: null,
        verifiedAudienceAge: null,
        businessEmail: null,
        isLive: true,
        concurrentViewers: s.viewer_count,
        peakViewers: stitched.peakCcv,
        avgViewers: stitched.avgCcv,
        recordedHoursWatched: stitched.sampleCount >= 2 ? stitched.hoursWatched : null,
        airtimeMinutes,
        sampleCount: stitched.sampleCount,
        subscribers: null,
        avgVideoViews: null,
        startedAt: s.started_at,
        source: sanitizePublicSourceLabel("Twitch", "Twitch Public Channel"),
        fetchedAt: now,
      });
    }

    return { liveStreams, configured: true };
  } catch {
    return { liveStreams: [], configured: true };
  }
}

async function fetchLiveKickChannels(now: string): Promise<{
  liveStreams: LiveBroadcastEntry[];
  allChannels: RankedChannelEntry[];
}> {
  const settled = await Promise.allSettled(
    KICK_PUBLIC_ROSTER.map((slug) => lookupKick(slug, { bypassCache: true })),
  );

  const liveStreams: LiveBroadcastEntry[] = [];
  const allChannels: RankedChannelEntry[] = [];

  for (const outcome of settled) {
    if (outcome.status !== "fulfilled" || outcome.value.status !== "success") continue;
    for (const item of outcome.value.items) {
      const accountId = `acc-${item.id}`;
      const ccv = item.isLiveStream ? item.liveViewerCount ?? item.reach ?? 0 : 0;

      let stitched: StitchedStreamSession | null = null;
      if (item.isLiveStream && ccv > 0) {
        stitched = stitchStreamSession({
          existing: sessionStore.get(accountId) ?? null,
          accountId,
          platform: "Kick",
          externalStreamId: `${item.handle}-${now.slice(0, 10)}`,
          title: item.bio || `${item.name} Live on Kick`,
          category: item.category || "Just Chatting",
          language: item.language ?? null,
          polledAt: now,
          ccv,
        });
        sessionStore.set(accountId, stitched);

        liveStreams.push({
          rank: 0,
          creatorId: item.id,
          accountId,
          streamId: stitched.id,
          name: item.name,
          handle: item.handle,
          platform: "Kick",
          profileUrl: item.profileUrl,
          avatarUrl: item.avatarUrl,
          title: item.bio || `${item.name} Live`,
          category: item.category || "Just Chatting",
          contentType:
            item.contentType ||
            extractContentTypeFormat({
              category: item.category || "Just Chatting",
              title: item.bio,
              isLiveStream: true,
            }),
          channelAgeLabel: null,
          country: item.country,
          language: item.language ?? null,
          verifiedAudienceCountry: null,
          verifiedAudienceAge: null,
          businessEmail: item.businessContact?.email ?? null,
          isLive: true,
          concurrentViewers: ccv,
          peakViewers: stitched.peakCcv,
          avgViewers: stitched.avgCcv,
          recordedHoursWatched: stitched.sampleCount >= 2 ? stitched.hoursWatched : null,
          airtimeMinutes: stitched.sampleCount >= 2 ? stitched.airtimeMinutes : null,
          sampleCount: stitched.sampleCount,
          subscribers: item.followers,
          avgVideoViews: null,
          startedAt: stitched.startedAt,
          source: sanitizePublicSourceLabel("Kick", item.source),
          fetchedAt: now,
        });
      }

      allChannels.push({
        rank: 0,
        creatorId: item.id,
        accountId,
        name: item.name,
        handle: item.handle,
        platform: "Kick",
        profileUrl: item.profileUrl,
        avatarUrl: item.avatarUrl,
        category: item.category || "Just Chatting",
        contentType:
          item.contentType ||
          extractContentTypeFormat({
            category: item.category || "Just Chatting",
            bio: item.bio,
            isLiveStream: Boolean(item.isLiveStream),
          }),
        channelAgeLabel: null,
        country: item.country,
        language: item.language ?? null,
        verifiedAudienceCountry: null,
        verifiedAudienceAge: null,
        businessEmail: item.businessContact?.email ?? null,
        isLive: Boolean(item.isLiveStream),
        concurrentViewers: item.isLiveStream ? ccv : null,
        followers: item.followers,
        reach: item.isLiveStream ? ccv : null,
        reachMetric: "avg_live_viewers",
        recordedHoursWatched: stitched && stitched.sampleCount >= 2 ? stitched.hoursWatched : null,
        peakViewers: stitched?.peakCcv ?? null,
        sampleCount: stitched?.sampleCount ?? 1,
        source: sanitizePublicSourceLabel("Kick", item.source),
        fetchedAt: now,
      });
    }
  }

  return { liveStreams, allChannels };
}

async function persistSessionsToSupabase(
  sessions: StitchedStreamSession[],
  liveStreams: LiveBroadcastEntry[],
): Promise<void> {
  const supabase = getSupabaseAdmin();
  if (!supabase || sessions.length === 0) return;

  try {
    await supabase.from("stream_sessions").upsert(
      sessions.map((s) => ({
        id: s.id,
        account_id: s.accountId,
        platform: s.platform,
        external_stream_id: s.externalStreamId,
        title: s.title,
        category: s.category,
        language: s.language,
        started_at: s.startedAt,
        ended_at: s.endedAt,
        last_seen_at: s.lastSeenAt,
        status: s.status,
        airtime_minutes: s.airtimeMinutes,
        peak_ccv: s.peakCcv,
        avg_ccv: s.avgCcv,
        hours_watched: s.hoursWatched,
        sample_count: s.sampleCount,
        updated_at: new Date().toISOString(),
      })),
      { onConflict: "id" },
    );

    if (liveStreams.length > 0) {
      const sampleRows = liveStreams
        .map((ls) => {
          const sessionRow = sessionStore.get(ls.accountId);
          if (!sessionRow) return null;
          return {
            id: `ccv-${ls.accountId}-${new Date(ls.fetchedAt).getTime()}`,
            session_id: sessionRow.id,
            account_id: ls.accountId,
            platform: ls.platform,
            category: ls.category,
            polled_at: ls.fetchedAt,
            ccv: ls.concurrentViewers,
          };
        })
        .filter((row): row is NonNullable<typeof row> => row !== null);
      if (sampleRows.length > 0) {
        await supabase.from("stream_ccv_samples").insert(sampleRows);
      }
    }
  } catch {
    // Gracefully skip persistence if streaming tables haven't been migrated in Supabase yet
  }
}

export async function getStreamingRankings(options?: {
  bypassCache?: boolean;
  isManualPoll?: boolean;
}): Promise<RankingsSnapshotPayload> {
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();

  if (options?.isManualPoll) {
    if (nowMs - lastPollEpochMs < MANUAL_POLL_COOLDOWN_MS && cachedSnapshot) {
      return {
        ...cachedSnapshot.payload,
        cached: true,
        nextManualPollAt: new Date(lastPollEpochMs + MANUAL_POLL_COOLDOWN_MS).toISOString(),
      };
    }
  } else if (!options?.bypassCache && cachedSnapshot && nowMs < cachedSnapshot.expiresAt) {
    return {
      ...cachedSnapshot.payload,
      cached: true,
    };
  }

  const [ytRes, twitchRes, kickRes] = await Promise.all([
    fetchLiveYouTubeStreams(now),
    fetchLiveTwitchStreams(now),
    fetchLiveKickChannels(now),
  ]);

  totalPollCycles += 1;
  lastPollEpochMs = nowMs;

  const liveStreamsRaw = [
    ...ytRes.liveStreams,
    ...twitchRes.liveStreams,
    ...kickRes.liveStreams,
  ].sort((a, b) => b.concurrentViewers - a.concurrentViewers);

  const liveStreams: LiveBroadcastEntry[] = liveStreamsRaw.map((stream, index) => ({
    ...stream,
    rank: index + 1,
  }));

  // Combine channels deduplicated by accountId
  const channelByAccount = new Map<string, RankedChannelEntry>();
  for (const ch of [...ytRes.extraChannels, ...kickRes.allChannels]) {
    channelByAccount.set(ch.accountId, ch);
  }
  for (const ls of liveStreams) {
    const existing = channelByAccount.get(ls.accountId);
    channelByAccount.set(ls.accountId, {
      rank: 0,
      creatorId: ls.creatorId,
      accountId: ls.accountId,
      name: ls.name,
      handle: ls.handle,
      platform: ls.platform,
      profileUrl: ls.profileUrl,
      avatarUrl: ls.avatarUrl,
      category: ls.category,
      contentType: ls.contentType ?? existing?.contentType ?? "Live Stream",
      country: ls.country ?? existing?.country ?? null,
      language: ls.language ?? existing?.language ?? null,
      channelAgeLabel: existing?.channelAgeLabel ?? ls.channelAgeLabel ?? null,
      verifiedAudienceCountry:
        existing?.verifiedAudienceCountry ?? ls.verifiedAudienceCountry ?? null,
      verifiedAudienceAge: existing?.verifiedAudienceAge ?? ls.verifiedAudienceAge ?? null,
      businessEmail: existing?.businessEmail ?? ls.businessEmail ?? null,
      isLive: true,
      concurrentViewers: ls.concurrentViewers,
      followers: existing?.followers ?? ls.subscribers,
      reach: ls.concurrentViewers,
      reachMetric: "avg_live_viewers",
      recordedHoursWatched: ls.recordedHoursWatched,
      peakViewers: ls.peakViewers,
      sampleCount: ls.sampleCount,
      source: ls.source,
      fetchedAt: ls.fetchedAt,
    });
  }

  const topChannels = Array.from(channelByAccount.values())
    .sort((a, b) => {
      const aLive = a.concurrentViewers ?? -1;
      const bLive = b.concurrentViewers ?? -1;
      if (aLive !== bLive) return bLive - aLive;
      return (b.followers ?? b.reach ?? 0) - (a.followers ?? a.reach ?? 0);
    })
    .map((ch, idx) => ({ ...ch, rank: idx + 1 }));

  await enrichRankingsWithAuthorizedInsights(liveStreams, topChannels);

  // Aggregate categories dynamically from real observed live streams + channels
  const categoryMap = new Map<
    string,
    {
      liveStreamsCount: number;
      trackedChannelsCount: number;
      totalLiveViewers: number;
      totalFollowers: number;
      recordedHoursWatched: number;
      hasHoursWatched: boolean;
      peakChannelName: string;
      peakChannelId: string;
      peakChannelViewers: number;
      platforms: Set<Platform>;
    }
  >();

  for (const ch of topChannels) {
    const cat = ch.category || "General";
    const entry = categoryMap.get(cat) ?? {
      liveStreamsCount: 0,
      trackedChannelsCount: 0,
      totalLiveViewers: 0,
      totalFollowers: 0,
      recordedHoursWatched: 0,
      hasHoursWatched: false,
      peakChannelName: ch.name,
      peakChannelId: ch.creatorId,
      peakChannelViewers: ch.concurrentViewers ?? 0,
      platforms: new Set<Platform>(),
    };
    entry.trackedChannelsCount += 1;
    if (ch.isLive) entry.liveStreamsCount += 1;
    const ccv = ch.concurrentViewers ?? 0;
    entry.totalLiveViewers += ccv;
    entry.totalFollowers += ch.followers ?? 0;
    if (ch.recordedHoursWatched !== null) {
      entry.recordedHoursWatched += ch.recordedHoursWatched;
      entry.hasHoursWatched = true;
    }
    if (ccv >= entry.peakChannelViewers) {
      entry.peakChannelViewers = ccv;
      entry.peakChannelName = ch.name;
      entry.peakChannelId = ch.creatorId;
    }
    entry.platforms.add(ch.platform);
    categoryMap.set(cat, entry);
  }

  const topCategories: CategoryLeaderboardEntry[] = Array.from(categoryMap.entries())
    .map(([category, stats]) => ({
      rank: 0,
      category,
      liveStreamsCount: stats.liveStreamsCount,
      trackedChannelsCount: stats.trackedChannelsCount,
      totalLiveViewers: stats.totalLiveViewers,
      totalFollowers: stats.totalFollowers,
      recordedHoursWatched: stats.hasHoursWatched
        ? Math.round(stats.recordedHoursWatched * 10) / 10
        : null,
      peakChannelName: stats.peakChannelName,
      peakChannelId: stats.peakChannelId,
      peakChannelViewers: stats.peakChannelViewers,
      platforms: Array.from(stats.platforms),
    }))
    .sort((a, b) => {
      if (b.totalLiveViewers !== a.totalLiveViewers) {
        return b.totalLiveViewers - a.totalLiveViewers;
      }
      return b.trackedChannelsCount - a.trackedChannelsCount;
    })
    .map((item, idx) => ({ ...item, rank: idx + 1 }));

  const buildPlatformSummary = (
    platform: Platform,
    connected: boolean,
    mode: PlatformOverviewEntry["mode"],
    statusSummary: string,
  ): PlatformOverviewEntry => {
    const pStreams = liveStreams.filter((s) => s.platform === platform);
    const pChannels = topChannels.filter((c) => c.platform === platform);
    const catTotals = new Map<string, number>();
    for (const ch of pChannels) {
      catTotals.set(ch.category, (catTotals.get(ch.category) ?? 0) + (ch.concurrentViewers ?? 1));
    }
    const topCategory =
      Array.from(catTotals.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

    return {
      platform,
      connected,
      mode,
      liveStreamsCount: pStreams.length,
      trackedChannelsCount: pChannels.length,
      totalLiveViewers: pStreams.reduce((acc, s) => acc + s.concurrentViewers, 0),
      topCategory,
      statusSummary,
    };
  };

  const platformOverview: PlatformOverviewEntry[] = [
    buildPlatformSummary(
      "YouTube",
      ytRes.configured,
      ytRes.configured ? "active_live_and_search" : "pending_activation",
      ytRes.configured
        ? "Live streams, concurrent viewers & channel discovery active"
        : "Pending server key activation",
    ),
    buildPlatformSummary(
      "Kick",
      true,
      "active_handle_lookup",
      "Public roster live CCV & @handle lookup active",
    ),
    buildPlatformSummary(
      "Twitch",
      twitchRes.configured,
      twitchRes.configured ? "active_live_and_search" : "pending_activation",
      twitchRes.configured
        ? "Live streams & Helix viewer telemetry active"
        : "Pending Twitch Developer credentials on server",
    ),
    buildPlatformSummary(
      "TikTok",
      false,
      "requires_oauth",
      "Requires creator OAuth approval (no public crawling)",
    ),
    buildPlatformSummary(
      "Instagram",
      false,
      "requires_oauth",
      "Requires Professional OAuth authorization",
    ),
  ];

  // Trigger best-effort persistence when Supabase is available
  void persistSessionsToSupabase(Array.from(sessionStore.values()), liveStreams);

  const recordedHoursWatchedTotal =
    Math.round(
      liveStreams.reduce((acc, s) => acc + (s.recordedHoursWatched ?? 0), 0) * 10,
    ) / 10;

  const historyReady = totalPollCycles >= 2;
  const payload: RankingsSnapshotPayload = {
    retrievedAt: now,
    cached: false,
    pollCount: totalPollCycles,
    nextManualPollAt: new Date(nowMs + MANUAL_POLL_COOLDOWN_MS).toISOString(),
    cooldownSeconds: Math.round(MANUAL_POLL_COOLDOWN_MS / 1000),
    historyReady,
    historyNote: historyReady
      ? `Accumulating real session Hours Watched across ${totalPollCycles} observed checkpoints (disconnects <= 15m stitched cleanly).`
      : "First live checkpoint recorded. Hours Watched and multi-point airtime accumulate automatically across recurring live polls (>= 2 checkpoints) without fabricated trends.",
    summary: {
      liveBroadcastsNow: liveStreams.length,
      totalLiveViewers: liveStreams.reduce((acc, s) => acc + s.concurrentViewers, 0),
      peakStreamName: liveStreams[0]?.name ?? topChannels[0]?.name ?? null,
      peakStreamViewers: liveStreams[0]?.concurrentViewers ?? 0,
      peakStreamPlatform: liveStreams[0]?.platform ?? topChannels[0]?.platform ?? null,
      topCategory: topCategories[0]?.category ?? null,
      trackedChannels: topChannels.length,
      recordedHoursWatchedTotal,
    },
    liveStreams,
    topChannels,
    topCategories,
    platformOverview,
  };

  cachedSnapshot = {
    payload,
    expiresAt: nowMs + RANKINGS_CACHE_TTL_MS,
  };

  return payload;
}

async function enrichRankingsWithAuthorizedInsights(
  liveStreams: LiveBroadcastEntry[],
  topChannels: RankedChannelEntry[],
): Promise<void> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return;

  const creatorIds = Array.from(
    new Set(
      [
        ...liveStreams.map((s) => s.creatorId),
        ...topChannels.map((c) => c.creatorId),
      ].filter(Boolean),
    ),
  ).slice(0, 150);

  if (creatorIds.length === 0) return;

  try {
    const { data, error } = await supabase
      .from("audience_insights")
      .select("creator_id, dimension, value, amount, source")
      .in("creator_id", creatorIds)
      .eq("status", "creator_authorized");

    if (error || !data || data.length === 0) return;

    const topCountryByCreator = new Map<string, VerifiedAudienceSlice>();
    const topDemographicByCreator = new Map<string, VerifiedAudienceSlice>();

    for (const row of data) {
      const sharePercent = row.amount !== null ? Number(row.amount) : 0;
      if (!row.value || !Number.isFinite(sharePercent)) continue;

      const slice: VerifiedAudienceSlice = {
        label: String(row.value),
        sharePercent: Math.round(sharePercent * 10) / 10,
        source: sanitizePublicSourceLabel(
          "YouTube",
          row.source || "Creator Authorized Analytics",
        ),
      };

      if (row.dimension === "country") {
        const existing = topCountryByCreator.get(row.creator_id);
        if (!existing || slice.sharePercent > existing.sharePercent) {
          topCountryByCreator.set(row.creator_id, slice);
        }
      } else if (row.dimension === "demographic") {
        const existing = topDemographicByCreator.get(row.creator_id);
        if (!existing || slice.sharePercent > existing.sharePercent) {
          topDemographicByCreator.set(row.creator_id, slice);
        }
      }
    }

    for (const s of liveStreams) {
      s.verifiedAudienceCountry =
        topCountryByCreator.get(s.creatorId) ?? s.verifiedAudienceCountry ?? null;
      s.verifiedAudienceAge =
        topDemographicByCreator.get(s.creatorId) ?? s.verifiedAudienceAge ?? null;
    }
    for (const c of topChannels) {
      c.verifiedAudienceCountry =
        topCountryByCreator.get(c.creatorId) ?? c.verifiedAudienceCountry ?? null;
      c.verifiedAudienceAge =
        topDemographicByCreator.get(c.creatorId) ?? c.verifiedAudienceAge ?? null;
    }
  } catch {
    // Non-blocking enrichment; rankings continue cleanly without Supabase
  }
}
