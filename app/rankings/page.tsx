"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Flame,
  Gamepad2,
  Globe,
  Info,
  Lock,
  Mail,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trophy,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CategoryChart, HorizontalValueChart } from "@/components/charts";
import { CompactMetric } from "@/components/compact-metric";
import { useProspects } from "@/components/data-provider";
import { getCountryFlag } from "@/lib/country-detector";
import { formatCompactNumber, formatExactNumber } from "@/lib/format";
import { scalePercentBar } from "@/lib/metrics";
import type { Creator, Platform } from "@/lib/model";
import { platformColors } from "@/lib/platforms";

type RankingsTab = "live" | "channels" | "categories" | "platforms";

interface VerifiedAudienceSlice {
  label: string;
  sharePercent: number;
  source: string;
}

interface LiveBroadcastEntry {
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
  contentType?: string | null;
  country: string | null;
  language: string | null;
  channelAgeLabel?: string | null;
  verifiedAudienceCountry?: VerifiedAudienceSlice | null;
  verifiedAudienceAge?: VerifiedAudienceSlice | null;
  businessEmail?: string | null;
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

interface RankedChannelEntry {
  rank: number;
  creatorId: string;
  accountId: string;
  name: string;
  handle: string;
  platform: Platform;
  profileUrl: string;
  avatarUrl: string | null;
  category: string;
  contentType?: string | null;
  country: string | null;
  language: string | null;
  channelAgeLabel?: string | null;
  verifiedAudienceCountry?: VerifiedAudienceSlice | null;
  verifiedAudienceAge?: VerifiedAudienceSlice | null;
  businessEmail?: string | null;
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

interface CategoryLeaderboardEntry {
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

interface PlatformOverviewEntry {
  platform: Platform;
  connected: boolean;
  mode: "active_live_and_search" | "active_handle_lookup" | "pending_activation" | "requires_oauth";
  liveStreamsCount: number;
  trackedChannelsCount: number;
  totalLiveViewers: number;
  topCategory: string | null;
  statusSummary: string;
}

interface RankingsPayload {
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
  error?: string;
}

function formatAirtime(minutes: number | null): string {
  if (minutes === null || minutes <= 0) return "Live now";
  const rounded = Math.round(minutes);
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function formatTimestamp(iso?: string | null): string {
  if (!iso) return "Just now";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export default function RankingsHubPage() {
  const router = useRouter();
  const { showToast } = useProspects();

  const [activeTab, setActiveTab] = useState<RankingsTab>("live");
  const [platformFilter, setPlatformFilter] = useState<string>("All platforms");
  const [categoryFilter, setCategoryFilter] = useState<string>("All categories");
  const [sortBy, setSortBy] = useState<string>("viewers");
  const [denseMode, setDenseMode] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(true);
  const [polling, setPolling] = useState<boolean>(false);
  const [data, setData] = useState<RankingsPayload | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Synced top horizontal scrollbar refs (same UX pattern as Discover)
  const topScrollRef = useRef<HTMLDivElement>(null);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const tableElRef = useRef<HTMLTableElement>(null);
  const syncingRef = useRef<"top" | "bottom" | null>(null);
  const [scrollMetrics, setScrollMetrics] = useState({
    scrollWidth: 1120,
    clientWidth: 1000,
    scrollLeft: 0,
    hasOverflow: false,
  });

  const fetchRankings = useCallback(async (pFilter: string, cFilter: string, sort: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const sp = new URLSearchParams();
      if (pFilter !== "All platforms") sp.set("platform", pFilter);
      if (cFilter !== "All categories") sp.set("category", cFilter);
      if (sort) sp.set("sort", sort);

      const res = await fetch(`/api/rankings?${sp.toString()}`, { cache: "no-store" });
      const json = (await res.json()) as RankingsPayload;
      if (!res.ok || json.error) {
        setErrorMsg(json.error || "Unable to load streaming rankings right now.");
      } else {
        setData(json);
      }
    } catch {
      setErrorMsg("Network error while loading live streaming rankings.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchRankings(platformFilter, categoryFilter, sortBy);
  }, [platformFilter, categoryFilter, sortBy, fetchRankings]);

  async function handlePollNow() {
    setPolling(true);
    try {
      const res = await fetch("/api/rankings/poll", { method: "POST" });
      const json = (await res.json()) as RankingsPayload & { success?: boolean };
      if (!res.ok || !json.success) {
        showToast(json.error || "Could not record live stream checkpoint.", "error");
        return;
      }
      if (json.cached) {
        showToast(
          "Latest live snapshot is still within the 60s cooldown window. Re-running after cooldown accumulates fresh session Hours Watched.",
          "info",
        );
      } else {
        showToast(
          `Captured checkpoint #${json.pollCount} across ${json.summary.liveBroadcastsNow} live broadcasts.`,
          "success",
        );
      }
      await fetchRankings(platformFilter, categoryFilter, sortBy);
    } catch {
      showToast("Network error while recording live stream checkpoint.", "error");
    } finally {
      setPolling(false);
    }
  }

  const updateScrollMetrics = useCallback(() => {
    const wrap = tableWrapRef.current;
    if (!wrap) return;
    const sw = tableElRef.current?.scrollWidth ?? wrap.scrollWidth;
    const cw = wrap.clientWidth;
    setScrollMetrics((prev) => {
      const hasOverflow = sw - cw > 4;
      if (
        prev.scrollWidth === sw &&
        prev.clientWidth === cw &&
        prev.scrollLeft === wrap.scrollLeft &&
        prev.hasOverflow === hasOverflow
      ) {
        return prev;
      }
      return { scrollWidth: sw, clientWidth: cw, scrollLeft: wrap.scrollLeft, hasOverflow };
    });
  }, []);

  useEffect(() => {
    updateScrollMetrics();
    const wrap = tableWrapRef.current;
    const table = tableElRef.current;
    if (!wrap || typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateScrollMetrics);
      return () => window.removeEventListener("resize", updateScrollMetrics);
    }
    const ro = new ResizeObserver(updateScrollMetrics);
    ro.observe(wrap);
    if (table) ro.observe(table);
    return () => ro.disconnect();
  }, [updateScrollMetrics, activeTab, data, denseMode]);

  function handleTopScroll() {
    const top = topScrollRef.current;
    const wrap = tableWrapRef.current;
    if (!top || !wrap || syncingRef.current === "bottom") return;
    syncingRef.current = "top";
    wrap.scrollLeft = top.scrollLeft;
    setScrollMetrics((prev) => ({ ...prev, scrollLeft: top.scrollLeft }));
    window.requestAnimationFrame(() => {
      if (syncingRef.current === "top") syncingRef.current = null;
    });
  }

  function handleBottomScroll() {
    const top = topScrollRef.current;
    const wrap = tableWrapRef.current;
    if (!wrap || syncingRef.current === "top") return;
    syncingRef.current = "bottom";
    if (top) top.scrollLeft = wrap.scrollLeft;
    setScrollMetrics((prev) => ({ ...prev, scrollLeft: wrap.scrollLeft }));
    window.requestAnimationFrame(() => {
      if (syncingRef.current === "bottom") syncingRef.current = null;
    });
  }

  function openProfileFromRanking(item: {
    creatorId: string;
    accountId: string;
    name: string;
    handle: string;
    platform: Platform;
    profileUrl: string;
    avatarUrl: string | null;
    category: string;
    country: string | null;
    language: string | null;
    contentType?: string | null;
    channelAgeLabel?: string | null;
    verifiedAudienceCountry?: VerifiedAudienceSlice | null;
    verifiedAudienceAge?: VerifiedAudienceSlice | null;
    businessEmail?: string | null;
    followers: number | null;
    reach: number | null;
    reachMetric: "avg_live_viewers" | "avg_video_views";
    source: string;
    fetchedAt: string;
    isLive: boolean;
  }) {
    try {
      const transientInsights: Creator["audienceInsights"] = [];
      if (item.verifiedAudienceCountry) {
        transientInsights.push({
          dimension: "country",
          value: item.verifiedAudienceCountry.label,
          amount: item.verifiedAudienceCountry.sharePercent,
          unit: "%",
          collectedAt: item.fetchedAt,
          source: item.verifiedAudienceCountry.source,
          status: "creator_authorized",
          confidence: 1,
        });
      }
      if (item.verifiedAudienceAge) {
        transientInsights.push({
          dimension: "demographic",
          value: item.verifiedAudienceAge.label,
          amount: item.verifiedAudienceAge.sharePercent,
          unit: "%",
          collectedAt: item.fetchedAt,
          source: item.verifiedAudienceAge.source,
          status: "creator_authorized",
          confidence: 1,
        });
      }

      const transientRecord: Creator = {
        id: item.creatorId,
        name: item.name,
        category: item.category || "General",
        contentType: item.contentType ?? null,
        channelAgeLabel: item.channelAgeLabel ?? null,
        language: item.language,
        creatorCountry: item.country,
        creatorCountrySource: item.country ? "Public Channel Profile" : null,
        bio: `${item.name} (${item.handle}) on ${item.platform}`,
        avatar: item.avatarUrl || "",
        businessContact: item.businessEmail
          ? {
              email: item.businessEmail,
              sourceUrl: item.profileUrl,
              lastChecked: item.fetchedAt,
            }
          : null,
        audienceInsights: transientInsights,
        accounts: [
          {
            id: item.accountId,
            platform: item.platform,
            handle: item.handle,
            profileUrl: item.profileUrl,
            activity: item.isLive ? "Live Now" : "Active",
            snapshots: [
              ...(item.followers !== null
                ? [
                    {
                      id: `snap-${item.creatorId}-f`,
                      metricName: "followers",
                      value: item.followers,
                      unit: "count" as const,
                      collectedAt: item.fetchedAt,
                      windowStart: null,
                      windowEnd: null,
                      periodLabel: null,
                      sampleSize: null,
                      source: item.source,
                      status: "public" as const,
                    },
                  ]
                : []),
              ...(item.reach !== null
                ? [
                    {
                      id: `snap-${item.creatorId}-r`,
                      metricName: item.reachMetric,
                      value: item.reach,
                      unit: (item.reachMetric === "avg_live_viewers" ? "count" : "views") as
                        | "count"
                        | "views",
                      collectedAt: item.fetchedAt,
                      windowStart: null,
                      windowEnd: null,
                      periodLabel:
                        item.reachMetric === "avg_live_viewers"
                          ? "Current live stream"
                          : "Channel lifetime average (total views ÷ videos)",
                      sampleSize: null,
                      source: item.source,
                      status: "public" as const,
                    },
                  ]
                : []),
            ],
          },
        ],
      };
      const raw = window.sessionStorage.getItem("gv_recent_live_creators_v1");
      const existing = raw ? (JSON.parse(raw) as Creator[]) : [];
      const merged = [transientRecord, ...existing.filter((c) => c.id !== item.creatorId)].slice(
        0,
        80,
      );
      window.sessionStorage.setItem("gv_recent_live_creators_v1", JSON.stringify(merged));
    } catch {}

    router.push(
      `/creators/${encodeURIComponent(item.creatorId)}?platform=${encodeURIComponent(
        item.platform,
      )}&handle=${encodeURIComponent(item.handle)}`,
    );
  }

  const availableCategories = useMemo(() => {
    const names = new Set<string>(["All categories"]);
    for (const cat of data?.topCategories ?? []) {
      names.add(cat.category);
    }
    return Array.from(names);
  }, [data]);

  const categoryChartData = useMemo(
    () =>
      (data?.topCategories ?? []).slice(0, 8).map((c) => ({
        name: c.category,
        count: c.totalLiveViewers > 0 ? c.totalLiveViewers : c.trackedChannelsCount,
      })),
    [data],
  );

  const categoryViewersShareData = useMemo(() => {
    const total = (data?.topCategories ?? []).reduce((acc, c) => acc + c.totalLiveViewers, 0);
    if (total <= 0) return [];
    return (data?.topCategories ?? [])
      .filter((c) => c.totalLiveViewers > 0)
      .slice(0, 8)
      .map((c) => ({
        name: c.category,
        value: Number(((c.totalLiveViewers / total) * 100).toFixed(1)),
      }));
  }, [data]);

  const showTable = activeTab === "live" || activeTab === "channels";

  const maxLiveCcv = useMemo(
    () => Math.max(1, ...(data?.liveStreams ?? []).map((s) => s.concurrentViewers || 0)),
    [data],
  );
  const maxChannelFollowers = useMemo(
    () =>
      Math.max(
        1,
        ...(data?.liveStreams ?? []).map((s) => s.subscribers ?? 0),
        ...(data?.topChannels ?? []).map((c) => c.followers ?? 0),
      ),
    [data],
  );

  return (
    <div className="rankings-hub-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">
            <Radio size={11} className="inline-icon" /> LIVE STREAMING &amp; CREATOR RANKINGS
          </span>
          <h1>Channels, Live Broadcasts &amp; Categories</h1>
          <p className="page-subtitle">
            Cross-platform live viewer leaderboards, category dynamics, and session watch-time tracking
            across connected streaming providers.
          </p>
        </div>

        <div className="page-heading-actions">
          <Link href="/discover" className="button button-secondary button-sm">
            Discover &amp; Filters
          </Link>
          <button
            type="button"
            className="button button-primary button-sm"
            onClick={() => void handlePollNow()}
            disabled={polling}
          >
            <RefreshCw size={13} className={polling ? "spin-icon" : ""} />
            {polling ? "Capturing Snapshot…" : "Capture Live Snapshot"}
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <section className="rankings-kpi-grid" aria-label="Streaming ecosystem summary">
        <article className="card rankings-kpi-card">
          <span className="rankings-kpi-label">
            <Flame size={13} className="text-coral" /> Live Broadcasts Now
          </span>
          <strong className="tabular-nums">
            {loading && !data ? (
              <span className="skeleton-pill" style={{ width: 64, height: 26 }} />
            ) : (
              formatExactNumber(data?.summary.liveBroadcastsNow ?? 0)
            )}
          </strong>
          <small>
            {data
              ? `${formatCompactNumber(data.summary.totalLiveViewers)} concurrent viewers tracked`
              : "Scanning active live feeds…"}
          </small>
        </article>

        <article className="card rankings-kpi-card">
          <span className="rankings-kpi-label">
            <Trophy size={13} className="text-green" /> Peak Live Stream
          </span>
          <strong className="tabular-nums">
            {loading && !data ? (
              <span className="skeleton-pill" style={{ width: 88, height: 26 }} />
            ) : data?.summary.peakStreamViewers ? (
              <CompactMetric value={data.summary.peakStreamViewers} suffix="concurrent viewers" />
            ) : (
              "—"
            )}
          </strong>
          <small>
            {data?.summary.peakStreamName
              ? `${data.summary.peakStreamName} (${data.summary.peakStreamPlatform})`
              : "Waiting for live stream data"}
          </small>
        </article>

        <article className="card rankings-kpi-card">
          <span className="rankings-kpi-label">
            <Gamepad2 size={13} className="text-violet" /> Top Live Category
          </span>
          <strong>
            {loading && !data ? (
              <span className="skeleton-pill" style={{ width: 96, height: 26 }} />
            ) : (
              data?.summary.topCategory ?? "—"
            )}
          </strong>
          <small>
            {data
              ? `${data.topCategories.length} active categories across ${data.summary.trackedChannels} channels`
              : "Aggregating live categories…"}
          </small>
        </article>

        <article className="card rankings-kpi-card">
          <span className="rankings-kpi-label">
            <Clock size={13} className="text-amber" /> Session Telemetry
          </span>
          <strong className="tabular-nums">
            {loading && !data ? (
              <span className="skeleton-pill" style={{ width: 72, height: 26 }} />
            ) : data?.historyReady && (data?.summary.recordedHoursWatchedTotal ?? 0) > 0 ? (
              `${formatCompactNumber(data.summary.recordedHoursWatchedTotal)} HW`
            ) : (
              `Poll #${data?.pollCount ?? 1}`
            )}
          </strong>
          <small>
            {data?.retrievedAt ? `Retrieved ${formatTimestamp(data.retrievedAt)}` : "Live snapshot telemetry"}
          </small>
        </article>
      </section>

      {data && (
        <div className="rankings-history-banner" role="status">
          <Info size={15} className="text-green" style={{ flexShrink: 0 }} />
          <span>{data.historyNote}</span>
        </div>
      )}

      {/* Navigation Tabs + Filter Controls */}
      <section className="card rankings-main-card">
        <div className="rankings-controls-header">
          <div className="rankings-tabs" role="tablist" aria-label="Rankings views">
            {(
              [
                { id: "live", label: "Live Streams Now", icon: Radio },
                { id: "channels", label: "Top Channels", icon: Trophy },
                { id: "categories", label: "Top Categories & Games", icon: Gamepad2 },
                { id: "platforms", label: "Platforms Overview", icon: Globe },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={activeTab === id}
                className={`rankings-tab-btn ${activeTab === id ? "active" : ""}`}
                onClick={() => setActiveTab(id)}
              >
                <Icon size={14} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="rankings-filters-bar">
            <select
              className="filter-select rankings-select"
              aria-label="Filter by platform"
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value)}
            >
              <option value="All platforms">All platforms</option>
              <option value="YouTube">YouTube</option>
              <option value="Kick">Kick</option>
              <option value="Twitch">Twitch</option>
            </select>

            {activeTab !== "platforms" && (
              <select
                className="filter-select rankings-select"
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
              >
                {availableCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            )}

            {activeTab === "channels" && (
              <select
                className="filter-select rankings-select"
                aria-label="Sort leaderboard"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
              >
                <option value="viewers">Sort: Live Concurrent Viewers</option>
                <option value="followers">Sort: Subscribers / Followers</option>
                <option value="hours_watched">Sort: Recorded Hours Watched</option>
                <option value="reach">Sort: Reach Metric</option>
              </select>
            )}

            {showTable && (
              <div className="density-toggle-pill" role="group" aria-label="Table density">
                <button
                  type="button"
                  className={denseMode ? "active" : ""}
                  onClick={() => setDenseMode(true)}
                >
                  Dense Enterprise
                </button>
                <button
                  type="button"
                  className={!denseMode ? "active" : ""}
                  onClick={() => setDenseMode(false)}
                >
                  Standard
                </button>
              </div>
            )}
          </div>
        </div>

        {errorMsg ? (
          <div className="empty-state" style={{ padding: "40px 18px" }}>
            <strong>Rankings Temporarily Unavailable</strong>
            <p>{errorMsg}</p>
            <button
              type="button"
              className="button button-secondary button-sm"
              onClick={() => void fetchRankings(platformFilter, categoryFilter, sortBy)}
            >
              Retry Live Query
            </button>
          </div>
        ) : loading && !data ? (
          <div className="empty-state" style={{ padding: "48px 18px" }}>
            <RefreshCw size={22} className="spin-icon text-green" />
            <strong>Polling Live Streaming Leaderboards…</strong>
            <p>Collecting active broadcasts, concurrent viewers, and category breakdowns.</p>
          </div>
        ) : showTable ? (
          <>
            {/* Top 3 Live Podium Cards when viewing Live Streams */}
            {activeTab === "live" && (data?.liveStreams.length ?? 0) > 0 && (
              <div className="rankings-podium-grid">
                {data!.liveStreams.slice(0, 3).map((stream) => (
                  <button
                    key={stream.streamId}
                    type="button"
                    className="rankings-podium-card"
                    onClick={() =>
                      openProfileFromRanking({
                        creatorId: stream.creatorId,
                        accountId: stream.accountId,
                        name: stream.name,
                        handle: stream.handle,
                        platform: stream.platform,
                        profileUrl: stream.profileUrl,
                        avatarUrl: stream.avatarUrl,
                        category: stream.category,
                        country: stream.country,
                        language: stream.language,
                        contentType: stream.contentType,
                        channelAgeLabel: stream.channelAgeLabel,
                        verifiedAudienceCountry: stream.verifiedAudienceCountry,
                        verifiedAudienceAge: stream.verifiedAudienceAge,
                        businessEmail: stream.businessEmail,
                        followers: stream.subscribers,
                        reach: stream.concurrentViewers,
                        reachMetric: "avg_live_viewers",
                        source: stream.source,
                        fetchedAt: stream.fetchedAt,
                        isLive: true,
                      })
                    }
                  >
                    <div className="rankings-podium-top">
                      <span className={`rankings-rank-badge rank-${stream.rank}`}>#{stream.rank}</span>
                      <span className="rankings-live-pill">
                        <i /> LIVE
                      </span>
                      <span className={`platform-badge platform-${stream.platform.toLowerCase()}`}>
                        {stream.platform}
                      </span>
                    </div>
                    <div className="rankings-podium-identity">
                      <div className="rankings-avatar">
                        {stream.avatarUrl ? (
                          <img src={stream.avatarUrl} alt="" referrerPolicy="no-referrer" />
                        ) : (
                          <span>{stream.name.slice(0, 2).toUpperCase()}</span>
                        )}
                      </div>
                      <div className="rankings-podium-meta">
                        <strong>{stream.name}</strong>
                        <small>
                          {stream.contentType &&
                          stream.contentType.toLowerCase().includes(stream.category.toLowerCase())
                            ? stream.contentType
                            : stream.contentType
                              ? `${stream.category} · ${stream.contentType}`
                              : stream.category}
                          {stream.channelAgeLabel ? ` · ${stream.channelAgeLabel}` : ""}
                        </small>
                      </div>
                    </div>
                    <p className="rankings-podium-title">{stream.title}</p>
                    <div className="rankings-podium-stats tabular-nums">
                      <span>
                        <strong>{formatCompactNumber(stream.concurrentViewers)}</strong> watching
                      </span>
                      <span>
                        {stream.recordedHoursWatched !== null
                          ? `${formatCompactNumber(stream.recordedHoursWatched)} HW`
                          : formatAirtime(stream.airtimeMinutes)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {/* Reused Sticky Top Horizontal Scrollbar + Table */}
            {(activeTab === "live" ? data?.liveStreams.length ?? 0 : data?.topChannels.length ?? 0) ===
            0 ? (
              <div className="empty-state" style={{ padding: "40px 18px" }}>
                <strong>No Live Channels Match Current Filters</strong>
                <p>
                  {platformFilter === "Twitch"
                    ? "Twitch live stream telemetry requires Twitch developer activation on the server. Try YouTube or Kick, or clear your category filter."
                    : "Try switching back to All platforms or clearing the category filter."}
                </p>
              </div>
            ) : (
              <div className="discovery-table-wrap rankings-table-shell">
                {scrollMetrics.hasOverflow && (
                  <div className="table-top-scroll-sticky" role="region" aria-label="Rankings table scroll controls">
                    <div className="table-top-scroll-meta">
                      <span className="table-top-scroll-label">
                        Leaderboard Columns · Drag bar or click arrows to see all metrics
                      </span>
                      <div className="table-top-pan-buttons">
                        <button
                          type="button"
                          className="table-pan-btn"
                          onClick={() => tableWrapRef.current?.scrollBy({ left: -320, behavior: "smooth" })}
                          disabled={scrollMetrics.scrollLeft <= 2}
                        >
                          <ChevronLeft size={14} /> Left
                        </button>
                        <button
                          type="button"
                          className="table-pan-btn"
                          onClick={() => tableWrapRef.current?.scrollBy({ left: 320, behavior: "smooth" })}
                          disabled={
                            scrollMetrics.scrollLeft >=
                            Math.max(0, scrollMetrics.scrollWidth - scrollMetrics.clientWidth - 2)
                          }
                        >
                          Right <ChevronRight size={14} />
                        </button>
                      </div>
                    </div>
                    <div
                      ref={topScrollRef}
                      className="table-top-scrollbar"
                      onScroll={handleTopScroll}
                    >
                      <div
                        className="table-top-scrollbar-spacer"
                        style={{ width: scrollMetrics.scrollWidth }}
                      />
                    </div>
                  </div>
                )}

                <div ref={tableWrapRef} className="table-wrap" onScroll={handleBottomScroll}>
                  <table
                    ref={tableElRef}
                    className={`data-table discovery-table rankings-table ${denseMode ? "enterprise-dense" : ""}`}
                  >
                    <thead>
                      <tr>
                        <th>Rank &amp; Creator</th>
                        <th>Platform</th>
                        <th>Content Type</th>
                        <th>Category / Game</th>
                        <th>{activeTab === "live" ? "Broadcast & Origin" : "Origin & Language"}</th>
                        <th>Channel Age</th>
                        <th>Audience Geo</th>
                        <th>Audience Age</th>
                        <th>Live CCV</th>
                        <th>Followers / Subs</th>
                        <th>{activeTab === "live" ? "Peak & Hours Watched" : "Hours Watched / Reach"}</th>
                        <th>Contact &amp; Profile</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeTab === "live"
                        ? data!.liveStreams.map((stream) => (
                            <tr
                              key={stream.streamId}
                              className="clickable-row"
                              onClick={() =>
                                openProfileFromRanking({
                                  creatorId: stream.creatorId,
                                  accountId: stream.accountId,
                                  name: stream.name,
                                  handle: stream.handle,
                                  platform: stream.platform,
                                  profileUrl: stream.profileUrl,
                                  avatarUrl: stream.avatarUrl,
                                  category: stream.category,
                                  country: stream.country,
                                  language: stream.language,
                                  contentType: stream.contentType,
                                  channelAgeLabel: stream.channelAgeLabel,
                                  verifiedAudienceCountry: stream.verifiedAudienceCountry,
                                  verifiedAudienceAge: stream.verifiedAudienceAge,
                                  businessEmail: stream.businessEmail,
                                  followers: stream.subscribers,
                                  reach: stream.concurrentViewers,
                                  reachMetric: "avg_live_viewers",
                                  source: stream.source,
                                  fetchedAt: stream.fetchedAt,
                                  isLive: true,
                                })
                              }
                            >
                              <td>
                                <div className="creator-cell">
                                  <span className="rankings-row-num tabular-nums">#{stream.rank}</span>
                                  <span className="creator-avatar">
                                    {stream.avatarUrl ? (
                                      <img
                                        src={stream.avatarUrl}
                                        alt=""
                                        className="avatar-table-img"
                                        referrerPolicy="no-referrer"
                                      />
                                    ) : null}
                                    <span>{stream.name.slice(0, 2).toUpperCase()}</span>
                                  </span>
                                  <span>
                                    <span className="creator-name">{stream.name}</span>
                                    <span className="creator-handle">{stream.handle}</span>
                                  </span>
                                </div>
                              </td>
                              <td>
                                <span
                                  className={`platform-badge platform-${stream.platform.toLowerCase()}`}
                                >
                                  <i
                                    className="platform-dot"
                                    style={{ background: platformColors[stream.platform] }}
                                  />
                                  {stream.platform}
                                </span>
                              </td>
                              <td>
                                <span className="enterprise-content-pill">
                                  {stream.contentType ?? "Live Stream"}
                                </span>
                              </td>
                              <td>
                                <span className="meta-tag">{stream.category}</span>
                              </td>
                              <td className="rankings-title-cell">
                                <strong>{stream.title}</strong>
                                <small>
                                  {getCountryFlag(stream.country)} {stream.country ?? "Global"}
                                  {stream.language ? ` · ${stream.language}` : ""} ·{" "}
                                  {formatAirtime(stream.airtimeMinutes)}
                                </small>
                              </td>
                              <td className="tabular-nums">
                                {stream.channelAgeLabel ? (
                                  <span className="enterprise-age-text">{stream.channelAgeLabel}</span>
                                ) : (
                                  <span className="muted">—</span>
                                )}
                              </td>
                              <td>
                                {stream.verifiedAudienceCountry ? (
                                  <span
                                    className="enterprise-verified-pill"
                                    title={`Authorized: ${stream.verifiedAudienceCountry.source}`}
                                  >
                                    <ShieldCheck size={11} />
                                    {getCountryFlag(stream.verifiedAudienceCountry.label)}{" "}
                                    {stream.verifiedAudienceCountry.label} ·{" "}
                                    {stream.verifiedAudienceCountry.sharePercent}%
                                  </span>
                                ) : (
                                  <div className="enterprise-oauth-stack">
                                    <span>
                                      {getCountryFlag(stream.country)} {stream.country ?? "Global"} origin
                                    </span>
                                    <span
                                      className="enterprise-oauth-pill"
                                      title="Exact viewer country splits require creator YouTube Analytics OAuth"
                                    >
                                      <Lock size={9} /> OAuth Req
                                    </span>
                                  </div>
                                )}
                              </td>
                              <td>
                                {stream.verifiedAudienceAge ? (
                                  <span
                                    className="enterprise-verified-pill"
                                    title={`Authorized: ${stream.verifiedAudienceAge.source}`}
                                  >
                                    <ShieldCheck size={11} />
                                    {stream.verifiedAudienceAge.label} ·{" "}
                                    {stream.verifiedAudienceAge.sharePercent}%
                                  </span>
                                ) : (
                                  <span
                                    className="enterprise-oauth-pill"
                                    title="Viewer age and gender demographics require creator OAuth"
                                  >
                                    <Lock size={9} /> OAuth Req
                                  </span>
                                )}
                              </td>
                              <td className="tabular-nums">
                                <div className="enterprise-metric-stack">
                                  <span className="rankings-live-inline">
                                    <i /> <CompactMetric value={stream.concurrentViewers} suffix="live viewers" />
                                  </span>
                                  <div className="enterprise-cell-bar-wrap" aria-hidden="true">
                                    <div
                                      className="enterprise-cell-bar-fill is-coral"
                                      style={{
                                        width: `${scalePercentBar(stream.concurrentViewers, maxLiveCcv)}%`,
                                      }}
                                    />
                                  </div>
                                </div>
                              </td>
                              <td className="tabular-nums">
                                {stream.subscribers !== null ? (
                                  <div className="enterprise-metric-stack">
                                    <CompactMetric value={stream.subscribers} suffix="subscribers" />
                                    <div className="enterprise-cell-bar-wrap" aria-hidden="true">
                                      <div
                                        className="enterprise-cell-bar-fill"
                                        style={{
                                          width: `${scalePercentBar(stream.subscribers, maxChannelFollowers)}%`,
                                        }}
                                      />
                                    </div>
                                  </div>
                                ) : (
                                  <span className="muted">—</span>
                                )}
                              </td>
                              <td className="tabular-nums">
                                {stream.recordedHoursWatched !== null ? (
                                  <div className="enterprise-metric-stack">
                                    <span>
                                      <strong>{formatCompactNumber(stream.recordedHoursWatched)}</strong> HW
                                    </span>
                                    <small className="muted">
                                      Peak {formatCompactNumber(stream.peakViewers)} · {stream.sampleCount}p
                                    </small>
                                  </div>
                                ) : (
                                  <div className="enterprise-metric-stack">
                                    <span>Peak {formatCompactNumber(stream.peakViewers)}</span>
                                    <small className="muted">1 checkpoint</small>
                                  </div>
                                )}
                              </td>
                              <td>
                                <div className="enterprise-action-cell">
                                  {stream.businessEmail && (
                                    <a
                                      href={`mailto:${stream.businessEmail}`}
                                      className="enterprise-mail-pill"
                                      title={`Public contact: ${stream.businessEmail}`}
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <Mail size={10} /> Email
                                    </a>
                                  )}
                                  <span className="button button-secondary button-sm">
                                    Profile <ArrowUpRight size={12} />
                                  </span>
                                </div>
                              </td>
                            </tr>
                          ))
                        : data!.topChannels.map((ch) => (
                            <tr
                              key={ch.accountId}
                              className="clickable-row"
                              onClick={() => openProfileFromRanking(ch)}
                            >
                              <td>
                                <div className="creator-cell">
                                  <span className="rankings-row-num tabular-nums">#{ch.rank}</span>
                                  <span className="creator-avatar">
                                    {ch.avatarUrl ? (
                                      <img
                                        src={ch.avatarUrl}
                                        alt=""
                                        className="avatar-table-img"
                                        referrerPolicy="no-referrer"
                                      />
                                    ) : null}
                                    <span>{ch.name.slice(0, 2).toUpperCase()}</span>
                                  </span>
                                  <span>
                                    <span className="creator-name">{ch.name}</span>
                                    <span className="creator-handle">{ch.handle}</span>
                                  </span>
                                </div>
                              </td>
                              <td>
                                <span
                                  className={`platform-badge platform-${ch.platform.toLowerCase()}`}
                                >
                                  <i
                                    className="platform-dot"
                                    style={{ background: platformColors[ch.platform] }}
                                  />
                                  {ch.platform}
                                </span>
                              </td>
                              <td>
                                <span className="enterprise-content-pill">
                                  {ch.contentType ?? "Channel"}
                                </span>
                              </td>
                              <td>
                                <span className="meta-tag">{ch.category}</span>
                              </td>
                              <td>
                                <span>
                                  {getCountryFlag(ch.country)} {ch.country ?? "Global"}
                                </span>
                                {ch.language && (
                                  <div className="freshness-meta">{ch.language}</div>
                                )}
                              </td>
                              <td className="tabular-nums">
                                {ch.channelAgeLabel ? (
                                  <span className="enterprise-age-text">{ch.channelAgeLabel}</span>
                                ) : (
                                  <span className="muted">—</span>
                                )}
                              </td>
                              <td>
                                {ch.verifiedAudienceCountry ? (
                                  <span
                                    className="enterprise-verified-pill"
                                    title={`Authorized: ${ch.verifiedAudienceCountry.source}`}
                                  >
                                    <ShieldCheck size={11} />
                                    {getCountryFlag(ch.verifiedAudienceCountry.label)}{" "}
                                    {ch.verifiedAudienceCountry.label} ·{" "}
                                    {ch.verifiedAudienceCountry.sharePercent}%
                                  </span>
                                ) : (
                                  <div className="enterprise-oauth-stack">
                                    <span>
                                      {getCountryFlag(ch.country)} {ch.country ?? "Global"} origin
                                    </span>
                                    <span
                                      className="enterprise-oauth-pill"
                                      title="Exact viewer country splits require creator YouTube Analytics OAuth"
                                    >
                                      <Lock size={9} /> OAuth Req
                                    </span>
                                  </div>
                                )}
                              </td>
                              <td>
                                {ch.verifiedAudienceAge ? (
                                  <span
                                    className="enterprise-verified-pill"
                                    title={`Authorized: ${ch.verifiedAudienceAge.source}`}
                                  >
                                    <ShieldCheck size={11} />
                                    {ch.verifiedAudienceAge.label} ·{" "}
                                    {ch.verifiedAudienceAge.sharePercent}%
                                  </span>
                                ) : (
                                  <span
                                    className="enterprise-oauth-pill"
                                    title="Viewer age and gender demographics require creator OAuth"
                                  >
                                    <Lock size={9} /> OAuth Req
                                  </span>
                                )}
                              </td>
                              <td className="tabular-nums">
                                {ch.isLive && ch.concurrentViewers !== null ? (
                                  <div className="enterprise-metric-stack">
                                    <span className="rankings-live-inline">
                                      <i /> <CompactMetric value={ch.concurrentViewers} suffix="live viewers" />
                                    </span>
                                    <div className="enterprise-cell-bar-wrap" aria-hidden="true">
                                      <div
                                        className="enterprise-cell-bar-fill is-coral"
                                        style={{
                                          width: `${scalePercentBar(ch.concurrentViewers, maxLiveCcv)}%`,
                                        }}
                                      />
                                    </div>
                                  </div>
                                ) : (
                                  <span className="muted">Offline</span>
                                )}
                              </td>
                              <td className="tabular-nums">
                                {ch.followers !== null ? (
                                  <div className="enterprise-metric-stack">
                                    <CompactMetric value={ch.followers} suffix="followers" />
                                    <div className="enterprise-cell-bar-wrap" aria-hidden="true">
                                      <div
                                        className="enterprise-cell-bar-fill"
                                        style={{
                                          width: `${scalePercentBar(ch.followers, maxChannelFollowers)}%`,
                                        }}
                                      />
                                    </div>
                                  </div>
                                ) : (
                                  <span className="muted">Unavailable</span>
                                )}
                              </td>
                              <td className="tabular-nums">
                                {ch.recordedHoursWatched !== null ? (
                                  <span>
                                    <strong>{formatCompactNumber(ch.recordedHoursWatched)}</strong> HW
                                  </span>
                                ) : ch.reach !== null ? (
                                  <span>
                                    <CompactMetric value={ch.reach} /> avg
                                  </span>
                                ) : (
                                  <span className="muted">—</span>
                                )}
                              </td>
                              <td>
                                <div className="enterprise-action-cell">
                                  {ch.businessEmail && (
                                    <a
                                      href={`mailto:${ch.businessEmail}`}
                                      className="enterprise-mail-pill"
                                      title={`Public contact: ${ch.businessEmail}`}
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <Mail size={10} /> Email
                                    </a>
                                  )}
                                  <span className="button button-secondary button-sm">
                                    Profile <ArrowUpRight size={12} />
                                  </span>
                                </div>
                              </td>
                            </tr>
                          ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        ) : activeTab === "categories" ? (
          <div className="rankings-categories-layout">
            <div className="grid-2">
              <div className="rankings-chart-box">
                <div className="card-head">
                  <div>
                    <h2 className="card-title">Top Categories by Live Viewers</h2>
                    <p className="card-caption">Click any category bar to discover creators in that niche</p>
                  </div>
                </div>
                <CategoryChart
                  data={categoryChartData}
                  itemLabel="concurrent viewers / channels"
                  onSelect={(catName) =>
                    router.push(`/discover?category=${encodeURIComponent(catName)}`)
                  }
                />
              </div>

              <div className="rankings-chart-box">
                <div className="card-head">
                  <div>
                    <h2 className="card-title">Live Audience Share by Category</h2>
                    <p className="card-caption">Percentage of concurrent viewers across live broadcasts</p>
                  </div>
                </div>
                <HorizontalValueChart
                  data={categoryViewersShareData}
                  suffix="%"
                  onSelect={(catName) =>
                    router.push(`/discover?category=${encodeURIComponent(catName)}`)
                  }
                />
              </div>
            </div>

            <div className="rankings-category-cards">
              {(data?.topCategories ?? []).map((cat) => (
                <div className="rankings-category-row" key={cat.category}>
                  <div className="rankings-category-left">
                    <span className="rankings-row-num tabular-nums">#{cat.rank}</span>
                    <div>
                      <strong>{cat.category}</strong>
                      <div className="rankings-category-platforms">
                        {cat.platforms.join(" · ")} · Top channel: {cat.peakChannelName}
                      </div>
                    </div>
                  </div>
                  <div className="rankings-category-metrics tabular-nums">
                    <span>
                      <strong>{formatCompactNumber(cat.totalLiveViewers)}</strong> live viewers
                    </span>
                    <span>
                      <strong>{cat.liveStreamsCount}</strong> live / {cat.trackedChannelsCount} tracked
                    </span>
                    <Link
                      href={`/discover?category=${encodeURIComponent(cat.category)}`}
                      className="button button-secondary button-sm"
                    >
                      Explore <ArrowUpRight size={12} />
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="rankings-platform-grid">
            {(data?.platformOverview ?? []).map((plat) => (
              <article className="rankings-platform-card" key={plat.platform}>
                <div className="rankings-platform-head">
                  <div className="rankings-platform-title">
                    <i
                      className="platform-dot"
                      style={{ background: platformColors[plat.platform] }}
                    />
                    <strong>{plat.platform}</strong>
                  </div>
                  <span
                    className={`live-verified-badge ${
                      plat.connected
                        ? "capability-badge-live"
                        : plat.mode === "requires_oauth"
                        ? "capability-badge-oauth"
                        : "capability-badge-pending"
                    }`}
                  >
                    {plat.connected ? (
                      <>
                        <Activity size={11} /> Active Feed
                      </>
                    ) : plat.mode === "requires_oauth" ? (
                      <>
                        <Lock size={11} /> OAuth Required
                      </>
                    ) : (
                      <>
                        <Clock size={11} /> Pending Activation
                      </>
                    )}
                  </span>
                </div>

                <p className="rankings-platform-desc">{plat.statusSummary}</p>

                <div className="rankings-platform-stats tabular-nums">
                  <div>
                    <span>Live Viewers</span>
                    <strong>
                      {plat.connected ? formatCompactNumber(plat.totalLiveViewers) : "—"}
                    </strong>
                  </div>
                  <div>
                    <span>Live / Tracked</span>
                    <strong>
                      {plat.connected
                        ? `${plat.liveStreamsCount} / ${plat.trackedChannelsCount}`
                        : "0 / 0"}
                    </strong>
                  </div>
                  <div>
                    <span>Top Category</span>
                    <strong>{plat.topCategory ?? "—"}</strong>
                  </div>
                </div>

                <div className="rankings-platform-footer">
                  {plat.connected ? (
                    <button
                      type="button"
                      className="button button-secondary button-sm"
                      onClick={() => {
                        setPlatformFilter(plat.platform);
                        setActiveTab(plat.liveStreamsCount > 0 ? "live" : "channels");
                      }}
                    >
                      Filter Leaderboard <ArrowUpRight size={12} />
                    </button>
                  ) : (
                    <Link href="/settings" className="button button-secondary button-sm">
                      Check Settings <ExternalLink size={12} />
                    </Link>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <div className="rankings-footnote">
        <Sparkles size={13} className="inline-icon text-green" />
        <span>
          <strong>Real Telemetry Guarantee:</strong> Metrics display only live platform observations
          (concurrent viewers, subscriber counts, lifetime/recent averages, and recorded session hours
          when 2+ checkpoints exist). Platforms awaiting credentials or creator OAuth are labeled
          explicitly with zero synthetic estimates.
        </span>
      </div>
    </div>
  );
}
