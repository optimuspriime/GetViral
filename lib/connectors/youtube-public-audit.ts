import "server-only";
import { detectCreatorLanguage } from "@/lib/creator-metadata";
import { resolveCountryCode } from "@/lib/country-detector";

const YT_CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels";
const YT_PLAYLIST_ITEMS_URL = "https://www.googleapis.com/youtube/v3/playlistItems";
const YT_VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos";
const YT_COMMENTS_URL = "https://www.googleapis.com/youtube/v3/commentThreads";

const AUDIT_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_CACHE_ENTRIES = 200;

export interface PublicVideoAuditItem {
  videoId: string;
  title: string;
  publishedAt: string;
  publishedDateLabel: string;
  url: string;
  thumbnailUrl: string | null;
  durationSeconds: number;
  isShort: boolean;
  views: number;
  likes: number;
  comments: number;
  engagementRate: number;
}

export interface CommentLanguageBreakdown {
  language: string;
  count: number;
  sharePercent: number;
}

export interface PublicYouTubeAudit {
  channelId: string;
  creatorId: string;
  title: string;
  handle: string;
  country: string | null;
  language: string | null;
  subscribers: number | null;
  lifetimeAvgViews: number | null;
  totalVideos: number | null;
  retrievedAt: string;
  cached: boolean;
  source: string;
  summary: {
    sampledVideos: number;
    recentAvgViews: number;
    medianViews: number;
    minViews: number;
    maxViews: number;
    engagementRatePercent: number;
    totalRecentViews: number;
    totalRecentLikes: number;
    totalRecentComments: number;
    shortsCount: number;
    longFormCount: number;
    shortsAvgViews: number | null;
    longFormAvgViews: number | null;
    uploadCadencePerWeek: number | null;
  };
  recentVideos: PublicVideoAuditItem[];
  commentSignals: {
    commentsSampled: number;
    videosSampled: number;
    commentsUnavailableReason: string | null;
    languages: CommentLanguageBreakdown[];
  };
}

const auditCache = new Map<string, { audit: PublicYouTubeAudit; expiresAt: number }>();

export function clearPublicYouTubeAuditCache(): void {
  auditCache.clear();
}

export function parseIsoDurationSeconds(iso?: string | null): number {
  if (!iso || typeof iso !== "string") return 0;
  const match = iso.trim().match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return 0;
  const days = Number(match[1] ?? 0);
  const hours = Number(match[2] ?? 0);
  const minutes = Number(match[3] ?? 0);
  const seconds = Number(match[4] ?? 0);
  return days * 86400 + hours * 3600 + minutes * 60 + seconds;
}

export function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function detectCommentLanguage(rawText: string): string {
  const text = rawText.trim();
  if (!text) return "Emoji / Symbols";

  // Native Unicode script checks take highest confidence
  if (/[\u0900-\u097F]/.test(text)) return "Hindi";
  if (/[\u0600-\u06FF]/.test(text)) return "Arabic";
  if (/[\uAC00-\uD7AF]/.test(text)) return "Korean";
  if (/[\u3040-\u30FF]/.test(text)) return "Japanese";
  if (/[\u0400-\u04FF]/.test(text)) return "Russian";
  if (/[\u4E00-\u9FFF]/.test(text)) return "Chinese";

  const lower = text.toLowerCase();
  if (
    /\b(bhai|bhaii|bhaiya|yaar|mast|kya|hai|nahi|bahut|aaj|mera|tera|badiya|shukriya|namaste|chahiye|accha|achha|kaise|kaisa|walay|bhaiyon|dost)\b/.test(
      lower,
    )
  ) {
    return "Hindi / Hinglish";
  }
  if (
    /\b(você|voce|muito|obrigado|obrigada|parabéns|parabens|cara|aqui|brasil|melhor|fazendo|mano|demais|bom)\b/.test(
      lower,
    )
  ) {
    return "Portuguese";
  }
  if (
    /\b(gracias|muy|bueno|buena|cómo|como|hola|mejor|hermanos|saludos|jaja|jajaja|quiero|está|esto|qué|que)\b/.test(
      lower,
    )
  ) {
    return "Spanish";
  }
  if (
    /\b(merci|très|tres|bien|c'est|pour|avec|vidéo|frère|frere|bonjour|salut|incroyable)\b/.test(
      lower,
    )
  ) {
    return "French";
  }
  if (
    /\b(danke|sehr|nicht|wie|schön|schon|einfach|super|gute|wirklich|immer|klasse)\b/.test(lower)
  ) {
    return "German";
  }
  if (
    /\b(bang|mantap|keren|bagus|terima kasih|makasih|semangat|lucu|banget)\b/.test(lower)
  ) {
    return "Indonesian";
  }

  // Require clear Latin word characters before classifying as English vs pure emojis/numbers
  if (/[a-zA-Z]{2,}/.test(text)) {
    return "English";
  }

  return "Emoji / Symbols";
}

function getCachedAudit(key: string): PublicYouTubeAudit | null {
  const entry = auditCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    auditCache.delete(key);
    return null;
  }
  return { ...entry.audit, cached: true };
}

function setCachedAudit(key: string, audit: PublicYouTubeAudit): void {
  if (auditCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = auditCache.keys().next().value;
    if (oldestKey) auditCache.delete(oldestKey);
  }
  auditCache.set(key, {
    audit,
    expiresAt: Date.now() + AUDIT_CACHE_TTL_MS,
  });
}

export async function fetchPublicYouTubeAudit(input: {
  channelId?: string | null;
  handle?: string | null;
  bypassCache?: boolean;
}): Promise<PublicYouTubeAudit> {
  const apiKey = process.env.YOUTUBE_DATA_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("Public YouTube channel audits are temporarily unavailable (activation pending).");
  }

  const normalizedChannelId = input.channelId?.trim().replace(/^yt-/, "") || "";
  const isValidChannelId = /^UC[a-zA-Z0-9_-]{8,50}$/.test(normalizedChannelId);
  const rawHandle = input.handle?.trim() || "";
  const normalizedHandle = rawHandle
    ? rawHandle.startsWith("@")
      ? rawHandle
      : `@${rawHandle}`
    : "";

  if (!isValidChannelId && !/^@[a-zA-Z0-9._-]{2,}$/.test(normalizedHandle)) {
    throw new Error("A valid YouTube channel identifier or @handle is required.");
  }

  const cacheKey = isValidChannelId
    ? `id:${normalizedChannelId.toLowerCase()}`
    : `handle:${normalizedHandle.toLowerCase()}`;

  if (!input.bypassCache) {
    const cached = getCachedAudit(cacheKey);
    if (cached) return cached;
  }

  // 1. Fetch channel summary + uploads playlist ID (1 unit)
  const channelParams = new URLSearchParams({
    part: "snippet,statistics,contentDetails",
    key: apiKey,
  });
  if (isValidChannelId) {
    channelParams.set("id", normalizedChannelId);
  } else {
    channelParams.set("forHandle", normalizedHandle);
  }

  const channelRes = await fetch(`${YT_CHANNELS_URL}?${channelParams.toString()}`, {
    cache: "no-store",
  });
  if (channelRes.status === 429 || channelRes.status === 403) {
    throw new Error("Live channel audit capacity is temporarily busy. Please try again later.");
  }
  if (!channelRes.ok) {
    throw new Error(`Unable to inspect YouTube channel (HTTP ${channelRes.status}).`);
  }

  const channelJson = (await channelRes.json()) as {
    items?: Array<{
      id: string;
      snippet: {
        title: string;
        customUrl?: string;
        description?: string;
        country?: string;
        defaultLanguage?: string;
        defaultAudioLanguage?: string;
      };
      statistics?: {
        subscriberCount?: string;
        viewCount?: string;
        videoCount?: string;
      };
      contentDetails?: {
        relatedPlaylists?: {
          uploads?: string;
        };
      };
    }>;
  };

  const ch = channelJson.items?.[0];
  if (!ch) {
    throw new Error("YouTube channel not found.");
  }

  const resolvedChannelId = ch.id;
  const resolvedHandle = ch.snippet.customUrl
    ? ch.snippet.customUrl.startsWith("@")
      ? ch.snippet.customUrl
      : `@${ch.snippet.customUrl}`
    : `@${resolvedChannelId}`;

  const subscribers = ch.statistics?.subscriberCount
    ? parseInt(ch.statistics.subscriberCount, 10)
    : null;
  const totalViews = ch.statistics?.viewCount ? parseInt(ch.statistics.viewCount, 10) : null;
  const totalVideos = ch.statistics?.videoCount ? parseInt(ch.statistics.videoCount, 10) : null;
  const lifetimeAvgViews =
    totalViews !== null && totalVideos && totalVideos > 0
      ? Math.round(totalViews / totalVideos)
      : null;

  const uploadsPlaylistId = ch.contentDetails?.relatedPlaylists?.uploads;
  let videoIds: string[] = [];

  // 2. Fetch recent up to 15 uploads via uploads playlist (1 unit — avoids expensive search.list)
  if (uploadsPlaylistId) {
    const playlistParams = new URLSearchParams({
      part: "contentDetails",
      playlistId: uploadsPlaylistId,
      maxResults: "15",
      key: apiKey,
    });
    const plRes = await fetch(`${YT_PLAYLIST_ITEMS_URL}?${playlistParams.toString()}`, {
      cache: "no-store",
    });
    if (plRes.ok) {
      const plJson = (await plRes.json()) as {
        items?: Array<{ contentDetails?: { videoId?: string } }>;
      };
      videoIds = (plJson.items ?? [])
        .map((item) => item.contentDetails?.videoId)
        .filter((vid): vid is string => Boolean(vid));
    }
  }

  // 3. Fetch full video stats + duration for recent videos (1 unit)
  let recentVideos: PublicVideoAuditItem[] = [];
  if (videoIds.length > 0) {
    const videosParams = new URLSearchParams({
      part: "snippet,statistics,contentDetails",
      id: videoIds.join(","),
      key: apiKey,
    });
    const vRes = await fetch(`${YT_VIDEOS_URL}?${videosParams.toString()}`, {
      cache: "no-store",
    });
    if (vRes.ok) {
      const vJson = (await vRes.json()) as {
        items?: Array<{
          id: string;
          snippet: {
            title: string;
            publishedAt: string;
            thumbnails?: { medium?: { url: string }; default?: { url: string } };
          };
          statistics?: {
            viewCount?: string;
            likeCount?: string;
            commentCount?: string;
          };
          contentDetails?: {
            duration?: string;
          };
        }>;
      };

      recentVideos = (vJson.items ?? []).map((v) => {
        const views = v.statistics?.viewCount ? parseInt(v.statistics.viewCount, 10) : 0;
        const likes = v.statistics?.likeCount ? parseInt(v.statistics.likeCount, 10) : 0;
        const comments = v.statistics?.commentCount ? parseInt(v.statistics.commentCount, 10) : 0;
        const durationSeconds = parseIsoDurationSeconds(v.contentDetails?.duration);
        const isShort =
          (durationSeconds > 0 && durationSeconds <= 60) || /#shorts\b/i.test(v.snippet.title);
        const engagementRate =
          views > 0 ? Math.round(((likes + comments) / views) * 10000) / 100 : 0;
        const publishedDate = new Date(v.snippet.publishedAt);
        const publishedDateLabel = Number.isNaN(publishedDate.getTime())
          ? v.snippet.publishedAt
          : publishedDate.toLocaleDateString("en-US", { month: "short", day: "numeric" });

        return {
          videoId: v.id,
          title: v.snippet.title,
          publishedAt: v.snippet.publishedAt,
          publishedDateLabel,
          url: `https://www.youtube.com/watch?v=${v.id}`,
          thumbnailUrl: v.snippet.thumbnails?.medium?.url ?? v.snippet.thumbnails?.default?.url ?? null,
          durationSeconds,
          isShort,
          views,
          likes,
          comments,
          engagementRate,
        };
      });

      recentVideos.sort(
        (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
      );
    }
  }

  // 4. Sample recent public comments from up to 2 videos that have comments enabled (1-2 units)
  const commentTargets = recentVideos.filter((v) => v.comments > 0).slice(0, 2);
  let commentsSampled = 0;
  let videosSampled = 0;
  let commentsUnavailableReason: string | null = null;
  const languageCounts = new Map<string, number>();

  if (recentVideos.length === 0) {
    commentsUnavailableReason = "No public video uploads found for this channel yet.";
  } else if (commentTargets.length === 0) {
    commentsUnavailableReason = "Public comments are disabled or zero on recent uploads.";
  } else {
    const commentFetches = await Promise.allSettled(
      commentTargets.map(async (video) => {
        const cp = new URLSearchParams({
          part: "snippet",
          videoId: video.videoId,
          maxResults: "25",
          order: "relevance",
          textFormat: "plainText",
          key: apiKey,
        });
        const res = await fetch(`${YT_COMMENTS_URL}?${cp.toString()}`, { cache: "no-store" });
        if (!res.ok) {
          return { status: res.status, texts: [] as string[] };
        }
        const json = (await res.json()) as {
          items?: Array<{
            snippet?: {
              topLevelComment?: {
                snippet?: { textDisplay?: string };
              };
            };
          }>;
        };
        const texts = (json.items ?? [])
          .map((item) => item.snippet?.topLevelComment?.snippet?.textDisplay ?? "")
          .filter((t) => t.trim().length > 0);
        return { status: 200, texts };
      }),
    );

    let sawDisabled = false;
    for (const outcome of commentFetches) {
      if (outcome.status === "fulfilled") {
        if (outcome.value.texts.length > 0) {
          videosSampled++;
          for (const txt of outcome.value.texts) {
            commentsSampled++;
            const lang = detectCommentLanguage(txt);
            languageCounts.set(lang, (languageCounts.get(lang) ?? 0) + 1);
          }
        } else if (outcome.value.status === 403) {
          sawDisabled = true;
        }
      }
    }

    if (commentsSampled === 0) {
      commentsUnavailableReason = sawDisabled
        ? "Public comments are disabled on this channel's recent videos."
        : "No public comments returned for recent uploads.";
    }
  }

  const languages: CommentLanguageBreakdown[] = Array.from(languageCounts.entries())
    .map(([language, count]) => ({
      language,
      count,
      sharePercent:
        commentsSampled > 0 ? Math.round((count / commentsSampled) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const viewsList = recentVideos.map((v) => v.views);
  const totalRecentViews = recentVideos.reduce((acc, v) => acc + v.views, 0);
  const totalRecentLikes = recentVideos.reduce((acc, v) => acc + v.likes, 0);
  const totalRecentComments = recentVideos.reduce((acc, v) => acc + v.comments, 0);
  const shorts = recentVideos.filter((v) => v.isShort);
  const longForm = recentVideos.filter((v) => !v.isShort);

  const recentAvgViews =
    recentVideos.length > 0 ? Math.round(totalRecentViews / recentVideos.length) : 0;
  const engagementRatePercent =
    totalRecentViews > 0
      ? Math.round(((totalRecentLikes + totalRecentComments) / totalRecentViews) * 10000) / 100
      : 0;

  let uploadCadencePerWeek: number | null = null;
  if (recentVideos.length >= 2) {
    const newestMs = new Date(recentVideos[0].publishedAt).getTime();
    const oldestMs = new Date(recentVideos[recentVideos.length - 1].publishedAt).getTime();
    const spanWeeks = (newestMs - oldestMs) / (7 * 86400 * 1000);
    if (Number.isFinite(spanWeeks) && spanWeeks >= 0.25) {
      uploadCadencePerWeek = Math.round(((recentVideos.length - 1) / spanWeeks) * 10) / 10;
    }
  }

  const audit: PublicYouTubeAudit = {
    channelId: resolvedChannelId,
    creatorId: `yt-${resolvedChannelId}`,
    title: ch.snippet.title,
    handle: resolvedHandle,
    country: resolveCountryCode(ch.snippet.country),
    language: detectCreatorLanguage(
      ch.snippet.defaultAudioLanguage || ch.snippet.defaultLanguage || null,
      ch.snippet.title,
      ch.snippet.description,
    ),
    subscribers,
    lifetimeAvgViews,
    totalVideos,
    retrievedAt: new Date().toISOString(),
    cached: false,
    source: "YouTube Public Channel & Recent Uploads",
    summary: {
      sampledVideos: recentVideos.length,
      recentAvgViews,
      medianViews: computeMedian(viewsList),
      minViews: viewsList.length > 0 ? Math.min(...viewsList) : 0,
      maxViews: viewsList.length > 0 ? Math.max(...viewsList) : 0,
      engagementRatePercent,
      totalRecentViews,
      totalRecentLikes,
      totalRecentComments,
      shortsCount: shorts.length,
      longFormCount: longForm.length,
      shortsAvgViews:
        shorts.length > 0
          ? Math.round(shorts.reduce((acc, s) => acc + s.views, 0) / shorts.length)
          : null,
      longFormAvgViews:
        longForm.length > 0
          ? Math.round(longForm.reduce((acc, l) => acc + l.views, 0) / longForm.length)
          : null,
      uploadCadencePerWeek,
    },
    recentVideos,
    commentSignals: {
      commentsSampled,
      videosSampled,
      commentsUnavailableReason,
      languages,
    },
  };

  setCachedAudit(`id:${resolvedChannelId.toLowerCase()}`, audit);
  setCachedAudit(`handle:${resolvedHandle.toLowerCase()}`, audit);
  if (cacheKey !== `id:${resolvedChannelId.toLowerCase()}`) {
    setCachedAudit(cacheKey, audit);
  }

  return audit;
}
