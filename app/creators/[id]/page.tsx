"use client";

import Link from "next/link";
import {
  Activity, AlertTriangle, ArrowLeft, ArrowUpRight, BarChart3, Bookmark, CircleHelp,
  Clock, Globe2, Mail, MessageSquare, RefreshCw, Check, CheckCircle2, Copy, ShieldCheck,
  Sparkles, ExternalLink, ThumbsUp, TrendingUp, Video
} from "lucide-react";
import { useParams, useSearchParams } from "next/navigation";
import { useProspects } from "@/components/data-provider";
import { RecentVideosBarChart, TrendChart } from "@/components/charts";
import { CompactMetric } from "@/components/compact-metric";
import { platformColors, platformMetricLabel } from "@/lib/platforms";
import { currentReach, latestMetric, reachMetricName } from "@/lib/metrics";
import type { Creator, MetricSnapshot, PlatformAccount } from "@/lib/model";
import { getCountryFlag } from "@/lib/country-detector";
import { formatCompactNumber, formatExactNumber } from "@/lib/format";
import { sanitizePublicSourceLabel } from "@/lib/public-labels";
import { useCallback, useEffect, useMemo, useState } from "react";

interface PublicYouTubeAuditResponse {
  available: boolean;
  unconfigured?: boolean;
  error?: string;
  audit?: {
    channelId: string;
    creatorId: string;
    title: string;
    handle: string;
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
    recentVideos: Array<{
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
    }>;
    commentSignals: {
      commentsSampled: number;
      videosSampled: number;
      commentsUnavailableReason: string | null;
      languages: Array<{
        language: string;
        count: number;
        sharePercent: number;
      }>;
    };
  };
}

export default function CreatorProfilePage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const { creators, lists, hydrated, isGuest, addCreator, removeCreator, createList, addCustomCreator, showToast } =
    useProspects();
  const [copied, setCopied] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [selectedObsPlatform, setSelectedObsPlatform] = useState<string>("All");
  const [transientCreator, setTransientCreator] = useState<Creator | null>(null);
  const [loadingTransient, setLoadingTransient] = useState(false);
  const [authorizedAnalytics, setAuthorizedAnalytics] = useState<{
    creatorId: string;
    rangeDays: number;
    retrievedAt: string;
    summary: {
      views: number;
      watchTimeHours: number;
      averageViewDurationSeconds: number;
      netSubscribers: number;
    };
    trafficSources: Array<{ sourceKey: string; label: string; views: number; sharePercent: number }>;
    audienceInsights: Creator["audienceInsights"];
  } | null>(null);
  const [publicAudit, setPublicAudit] = useState<PublicYouTubeAuditResponse["audit"] | null>(null);
  const [publicAuditLoading, setPublicAuditLoading] = useState(false);
  const [publicAuditError, setPublicAuditError] = useState<string | null>(null);

  const savedMatch = creators.find((item) => item.id === params.id);

  useEffect(() => {
    if (savedMatch) return;
    // Check transient live search session cache first
    try {
      const raw = window.sessionStorage.getItem("gv_recent_live_creators_v1");
      if (raw) {
        const parsed = JSON.parse(raw) as Creator[];
        const found = parsed.find((c) => c.id === params.id);
        if (found) {
          setTransientCreator(found);
          return;
        }
      }
    } catch {}

    const platformParam = searchParams.get("platform");
    const handleParam = searchParams.get("handle");
    if (platformParam && handleParam) {
      setLoadingTransient(true);
      fetch(`/api/lookup?platform=${encodeURIComponent(platformParam)}&handle=${encodeURIComponent(handleParam)}`)
        .then((r) => r.json())
        .then((data) => {
          if (data?.success && data.creator) {
            const p = data.creator;
            const resolved: Creator = {
              id: p.id || params.id,
              name: p.name || p.handle,
              category: p.category || "General",
              language: p.language ?? null,
              creatorCountry: p.country || null,
              creatorCountrySource: p.country ? "Public Channel Profile" : null,
              bio: p.bio || `${p.name || p.handle} on ${p.platform}`,
              avatar: p.avatarUrl || "",
              businessContact: p.businessContact || null,
              audienceInsights: [],
              accounts: [
                {
                  id: `acc-${p.id || params.id}`,
                  platform: p.platform,
                  handle: p.handle,
                  profileUrl: p.profileUrl,
                  activity: p.isLiveStream ? "Live Now" : "Active",
                  snapshots: [
                    ...(p.followers !== null && p.followers !== undefined
                      ? [
                          {
                            id: `snap-${p.id}-f`,
                            metricName: "followers",
                            value: Number(p.followers),
                            unit: "count" as const,
                            collectedAt: p.fetchedAt || data.fetchedAt || new Date().toISOString(),
                            windowStart: null,
                            windowEnd: null,
                            periodLabel: null,
                            sampleSize: null,
                            source: sanitizePublicSourceLabel(p.platform, data.source),
                            status: "public" as const,
                          },
                        ]
                      : []),
                    ...(p.reach !== null && p.reach !== undefined
                      ? [
                          {
                            id: `snap-${p.id}-r`,
                            metricName: p.reachMetric === "avg_live_viewers" ? "avg_live_viewers" : "avg_video_views",
                            value: Number(p.reach),
                            unit: (p.reachMetric === "avg_live_viewers" ? "count" : "views") as "count" | "views",
                            collectedAt: p.fetchedAt || data.fetchedAt || new Date().toISOString(),
                            windowStart: null,
                            windowEnd: null,
                            periodLabel: p.isLiveStream
                              ? "Current live stream"
                              : "Channel lifetime average (total views ÷ videos)",
                            sampleSize: null,
                            source: sanitizePublicSourceLabel(p.platform, data.source),
                            status: "public" as const,
                          },
                        ]
                      : []),
                  ],
                },
              ],
            };
            setTransientCreator(resolved);
          }
        })
        .catch(() => {})
        .finally(() => setLoadingTransient(false));
    }
  }, [savedMatch, params.id, searchParams]);

  const creator = savedMatch ?? transientCreator;

  useEffect(() => {
    const activeId = creator?.id;
    if (!activeId || !activeId.startsWith("yt-")) {
      setAuthorizedAnalytics(null);
      return;
    }

    let cancelled = false;
    fetch("/api/analytics/youtube?days=28", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.connected || data?.creatorRecord?.id !== activeId || !data?.report) {
          return;
        }
        setAuthorizedAnalytics({
          creatorId: activeId,
          rangeDays: data.report.rangeDays,
          retrievedAt: data.report.retrievedAt,
          summary: {
            views: data.report.summary.views,
            watchTimeHours: data.report.summary.watchTimeHours,
            averageViewDurationSeconds: data.report.summary.averageViewDurationSeconds,
            netSubscribers: data.report.summary.netSubscribers,
          },
          trafficSources: data.report.trafficSources ?? [],
          audienceInsights: data.creatorRecord.audienceInsights ?? [],
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [creator?.id]);

  const ytAccountForAudit = creator?.accounts.find((a) => a.platform === "YouTube");
  const auditCreatorId = creator?.id ?? null;
  const auditHandle = ytAccountForAudit?.handle ?? null;
  const loadPublicAudit = useCallback(
    async (bypassCache = false) => {
      if (!auditCreatorId || !auditHandle) {
        setPublicAudit(null);
        setPublicAuditError(null);
        return;
      }

      setPublicAuditLoading(true);
      setPublicAuditError(null);
      try {
        const sp = new URLSearchParams();
        if (auditCreatorId.startsWith("yt-")) {
          sp.set("id", auditCreatorId);
        }
        sp.set("handle", auditHandle);
        if (bypassCache) {
          sp.set("refresh", "1");
        }
        const res = await fetch(`/api/analytics/public-youtube?${sp.toString()}`, {
          cache: "no-store",
        });
        const data = (await res.json()) as PublicYouTubeAuditResponse;
        if (data.available && data.audit) {
          setPublicAudit(data.audit);
        } else {
          setPublicAudit(null);
          setPublicAuditError(data.error || "Unable to load recent upload analytics.");
        }
      } catch {
        setPublicAuditError("Network error while loading public channel audit.");
      } finally {
        setPublicAuditLoading(false);
      }
    },
    [auditCreatorId, auditHandle],
  );

  useEffect(() => {
    void loadPublicAudit(false);
  }, [loadPublicAudit]);

  if (!creator) {
    return (
      <div className="card">
        <div className="empty-state">
          <strong>{loadingTransient ? "Loading live creator profile…" : "Creator profile not found"}</strong>
          <p>
            {loadingTransient
              ? "Fetching latest public channel details."
              : "This profile is not currently in your active workspace catalog."}
          </p>
          <Link href="/discover?restore=1" className="button button-secondary button-sm">
            Back to discovery
          </Link>
        </div>
      </div>
    );
  }

  const creatorId = creator.id;
  const saved = lists.some((list) => list.creatorIds.includes(creatorId));

  function toggleSave() {
    if (!hydrated || !creator) return;
    if (isGuest) {
      showToast("Sign in required: Guest preview sessions cannot save creators to CRM shortlists.", "error");
      return;
    }
    const targetList = lists[0] || { id: createList("Priority Shortlist") };
    if (saved) {
      removeCreator(targetList.id, creatorId);
    } else {
      addCustomCreator(creator);
      addCreator(targetList.id, creatorId);
    }
  }

  function handleCopyLink() {
    if (typeof window !== "undefined") {
      navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      showToast("Profile URL copied to clipboard!", "success");
      setTimeout(() => setCopied(false), 2000);
    }
  }

  function handleCopyEmail(emailStr: string) {
    if (typeof window !== "undefined") {
      navigator.clipboard.writeText(emailStr);
      setCopiedEmail(true);
      showToast(`Copied ${emailStr} to clipboard!`, "success");
      setTimeout(() => setCopiedEmail(false), 2000);
    }
  }

  return (
    <>
      <div className="profile-top-nav">
        <Link href="/discover?restore=1" className="back-link">
          <ArrowLeft size={14} /> Back to discovery
        </Link>
        <button className="button button-secondary button-sm" onClick={handleCopyLink} type="button">
          {copied ? <Check size={13} className="text-green" /> : <Copy size={13} />}
          {copied ? "Copied" : "Share Profile"}
        </button>
      </div>

      {/* Main Profile Header Card */}
      <div className="card profile-card">
        <div className="profile-head">
          <div className="profile-avatar-wrapper">
            {creator.avatar && creator.avatar.startsWith("http") ? (
              <img
                src={creator.avatar}
                alt={creator.name}
                className="profile-avatar-img"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                }}
              />
            ) : null}
            <span className="profile-avatar-fallback">
              {creator.name.slice(0, 2).toUpperCase()}
            </span>
          </div>

          <div className="profile-main">
            <div className="eyebrow">
              <Sparkles size={11} className="inline-icon" /> CREATOR PROFILE
            </div>
            <h1>{creator.name}</h1>
            <div className="profile-meta">
              {creator.accounts.map((account) => (
                <a
                  key={account.id}
                  href={account.profileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={`profile-platform platform-badge platform-${account.platform.toLowerCase()}`}
                  title={`Open ${account.platform} profile`}
                >
                  <i
                    className="platform-dot"
                    style={{ background: platformColors[account.platform] }}
                  />
                  {account.platform} · {account.handle}
                  <ExternalLink size={10} className="badge-ext-icon" />
                </a>
              ))}
              <span className="meta-tag">{creator.category ?? "General"}</span>
              <span className="meta-tag">{creator.language ?? "Not specified"}</span>
              <Link
                href={`/discover?country=${encodeURIComponent(creator.creatorCountry ?? "")}`}
                className="meta-tag meta-country-tag"
                title={`Browse all creators from ${creator.creatorCountry ?? "Global"}`}
              >
                {getCountryFlag(creator.creatorCountry)} {creator.creatorCountry ?? "Global"}
              </Link>
            </div>
            <p className="profile-bio">{creator.bio}</p>

            {/* Direct Contact Email Display */}
            {creator.businessContact?.email ? (
              <div className="profile-email-card">
                <div className="profile-email-info">
                  <div className="profile-email-label">
                    <Mail size={13} className="inline-icon text-green" /> Direct Business Email:
                  </div>
                  <a
                    href={`mailto:${creator.businessContact.email}?subject=Partnership%20Inquiry%20via%20GetViral`}
                    className="profile-email-link"
                    title={`Send partnership email to ${creator.businessContact.email}`}
                  >
                    {creator.businessContact.email}
                  </a>
                </div>
                <div className="profile-email-actions">
                  <button
                    type="button"
                    className="button button-sm button-secondary copy-email-btn"
                    onClick={() => handleCopyEmail(creator.businessContact!.email)}
                    title="Copy email to clipboard"
                  >
                    {copiedEmail ? <Check size={13} className="text-green" /> : <Copy size={13} />}
                    <span>{copiedEmail ? "Copied" : "Copy Email"}</span>
                  </button>
                  <a
                    href={`mailto:${creator.businessContact.email}?subject=Partnership%20Inquiry%20via%20GetViral`}
                    className="button button-sm button-primary contact-send-btn"
                  >
                    <Mail size={13} /> Send Email
                  </a>
                </div>
              </div>
            ) : null}
          </div>

          <div className="profile-head-actions">
            {creator.businessContact?.email ? (
              <a
                href={`mailto:${creator.businessContact.email}?subject=Partnership%20Inquiry%20via%20GetViral`}
                className="button button-primary profile-email-cta"
                title={`Send email directly to ${creator.businessContact.email}`}
              >
                <Mail size={14} />
                <span>Email Creator</span>
              </a>
            ) : null}
            <button
              className={`button ${saved ? "button-secondary saved-btn" : "button-secondary"}`}
              disabled={!hydrated || isGuest}
              title={
                isGuest
                  ? "Sign in required: Guest preview sessions cannot save creators to CRM shortlists"
                  : undefined
              }
              onClick={toggleSave}
              type="button"
            >
              <Bookmark size={15} fill={saved ? "currentColor" : "none"} />
              {saved ? "Saved in Shortlist" : isGuest ? "Sign In to Save" : "Save to Shortlist"}
            </button>
          </div>
        </div>
      </div>

      {/* Account Metric Cards */}
      <div className="profile-stats">
        {creator.accounts.map((account) => (
          <AccountMetricCards key={account.id} account={account} />
        ))}
      </div>

      {/* Public Channel Audit — Works for Any YouTube Creator Without Login */}
      {ytAccountForAudit && (
        <section className="card public-audit-card" aria-label="Public Channel Video and Comment Audit">
          <div className="card-head public-audit-head">
            <div>
              <div className="public-audit-title-row">
                <h2 className="card-title">
                  <BarChart3 size={15} className="inline-icon text-green" /> Public Channel &amp; Recent Uploads Audit
                </h2>
                {publicAudit && (
                  <span className="live-verified-badge capability-badge-live">
                    {publicAudit.summary.sampledVideos} Recent Uploads
                  </span>
                )}
              </div>
              <p className="card-caption">
                {publicAudit
                  ? `Live analysis from public uploads & viewer comments · Retrieved ${formatDateTime(publicAudit.retrievedAt)}${publicAudit.cached ? " (cached)" : ""}`
                  : "Analyzes recent videos, engagement rate, Shorts mix, and public comment languages for any YouTube channel"}
              </p>
            </div>
            <button
              type="button"
              className="button button-secondary button-sm"
              onClick={() => void loadPublicAudit(true)}
              disabled={publicAuditLoading}
            >
              <RefreshCw size={13} className={publicAuditLoading ? "spin-icon" : ""} />
              {publicAuditLoading ? "Auditing…" : "Refresh Audit"}
            </button>
          </div>

          {publicAuditLoading && !publicAudit ? (
            <div className="analytics-threshold-empty" role="status">
              <RefreshCw size={16} className="spin-icon text-green" />
              <div>
                <strong>Auditing recent uploads and public comments…</strong>
                <p>Computing real engagement rate, median views, Shorts mix, and sampled viewer language signals.</p>
              </div>
            </div>
          ) : publicAuditError && !publicAudit ? (
            <div className="analytics-threshold-empty" role="status">
              <AlertTriangle size={16} className="text-muted" />
              <div>
                <strong>Public Channel Audit Unavailable</strong>
                <p>{publicAuditError}</p>
              </div>
            </div>
          ) : publicAudit ? (
            <>
              <div className="public-audit-kpis tabular-nums">
                <div className="public-audit-kpi">
                  <span>Recent Avg Views</span>
                  <strong>
                    <CompactMetric value={publicAudit.summary.recentAvgViews} suffix="avg recent views" />
                  </strong>
                  <small>
                    {publicAudit.lifetimeAvgViews !== null
                      ? `Lifetime avg: ${formatCompactNumber(publicAudit.lifetimeAvgViews)}`
                      : `Across ${publicAudit.summary.sampledVideos} uploads`}
                  </small>
                </div>

                <div className="public-audit-kpi">
                  <span>Median Views</span>
                  <strong>
                    <CompactMetric value={publicAudit.summary.medianViews} suffix="median views" />
                  </strong>
                  <small>
                    Range: {formatCompactNumber(publicAudit.summary.minViews)} –{" "}
                    {formatCompactNumber(publicAudit.summary.maxViews)}
                  </small>
                </div>

                <div className="public-audit-kpi">
                  <span>Engagement Rate</span>
                  <strong className="text-green">
                    {publicAudit.summary.engagementRatePercent.toFixed(2)}%
                  </strong>
                  <small>
                    {formatCompactNumber(publicAudit.summary.totalRecentLikes)} likes ·{" "}
                    {formatCompactNumber(publicAudit.summary.totalRecentComments)} comments
                  </small>
                </div>

                <div className="public-audit-kpi">
                  <span>Upload Cadence</span>
                  <strong>
                    {publicAudit.summary.uploadCadencePerWeek !== null
                      ? `${publicAudit.summary.uploadCadencePerWeek}/wk`
                      : "Sparse"}
                  </strong>
                  <small>
                    {publicAudit.totalVideos !== null
                      ? `${formatExactNumber(publicAudit.totalVideos)} total uploads`
                      : `Last ${publicAudit.summary.sampledVideos} videos`}
                  </small>
                </div>

                <div className="public-audit-kpi">
                  <span>Shorts / Long Mix</span>
                  <strong>
                    {publicAudit.summary.shortsCount} / {publicAudit.summary.longFormCount}
                  </strong>
                  <small>
                    {publicAudit.summary.longFormAvgViews !== null
                      ? `Long avg: ${formatCompactNumber(publicAudit.summary.longFormAvgViews)}`
                      : publicAudit.summary.shortsAvgViews !== null
                      ? `Shorts avg: ${formatCompactNumber(publicAudit.summary.shortsAvgViews)}`
                      : "Mix across recent uploads"}
                  </small>
                </div>
              </div>

              <div className="public-audit-split">
                <div className="public-audit-panel">
                  <div className="public-audit-panel-head">
                    <h3>Recent Upload Performance</h3>
                    <div className="public-audit-legend">
                      <span><i style={{ background: "#16834B" }} /> Long Video</span>
                      <span><i style={{ background: "#8B5CF6" }} /> Short (≤60s)</span>
                    </div>
                  </div>
                  <RecentVideosBarChart
                    data={[...publicAudit.recentVideos]
                      .reverse()
                      .map((v) => ({
                        label: v.publishedDateLabel,
                        title: v.title,
                        views: v.views,
                        likes: v.likes,
                        comments: v.comments,
                        engagementRate: v.engagementRate,
                        isShort: v.isShort,
                      }))}
                  />
                </div>

                <div className="public-audit-panel">
                  <div className="public-audit-panel-head">
                    <h3>
                      <MessageSquare size={14} className="inline-icon text-green" /> Sampled Audience Comment Languages
                    </h3>
                    <span className="freshness-meta">
                      {publicAudit.commentSignals.commentsSampled > 0
                        ? `${publicAudit.commentSignals.commentsSampled} comments across ${publicAudit.commentSignals.videosSampled} videos`
                        : "Public comment sample"}
                    </span>
                  </div>

                  {publicAudit.commentSignals.languages.length > 0 ? (
                    <div className="analytics-progress-list">
                      {publicAudit.commentSignals.languages.map((lang, idx) => (
                        <div className="analytics-progress-item" key={lang.language}>
                          <div className="analytics-progress-head">
                            <span className="analytics-progress-title">{lang.language}</span>
                            <span className="analytics-progress-stat tabular-nums">
                              {lang.count} comments · <strong>{lang.sharePercent.toFixed(1)}%</strong>
                            </span>
                          </div>
                          <div className="analytics-progress-track">
                            <div
                              className="analytics-progress-fill"
                              style={{
                                width: `${Math.min(100, Math.max(4, lang.sharePercent))}%`,
                                background:
                                  idx === 0 ? "#16834B" : idx === 1 ? "#8B5CF6" : "#E59A1A",
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="analytics-threshold-empty" role="status">
                      <MessageSquare size={16} className="text-muted" />
                      <div>
                        <strong>No Public Comment Language Sample</strong>
                        <p>
                          {publicAudit.commentSignals.commentsUnavailableReason ??
                            "Public comments were unavailable on recent uploads."}
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="public-audit-disclaimer">
                    <strong>Honest Data Boundary:</strong> Language mix is sampled from public
                    comments on recent uploads. Exact viewer age, gender, and country percentages
                    are private to the channel owner and require Creator OAuth consent.
                  </div>
                </div>
              </div>

              {publicAudit.recentVideos.length > 0 && (
                <div className="public-audit-videos-section">
                  <div className="public-audit-panel-head">
                    <h3>Latest {publicAudit.recentVideos.length} Uploads Breakdown</h3>
                    <span className="freshness-meta">Hover or click any video to open on YouTube</span>
                  </div>
                  <div className="public-audit-videos-list">
                    {publicAudit.recentVideos.map((video) => (
                      <a
                        key={video.videoId}
                        href={video.url}
                        target="_blank"
                        rel="noreferrer"
                        className="public-audit-video-row"
                      >
                        <div className="public-audit-video-main">
                          {video.thumbnailUrl ? (
                            <img
                              src={video.thumbnailUrl}
                              alt=""
                              className="public-audit-thumb"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <div className="public-audit-thumb-fallback">
                              <Video size={14} />
                            </div>
                          )}
                          <div className="public-audit-video-copy">
                            <strong>{video.title}</strong>
                            <div className="public-audit-video-meta">
                              <span className={`public-audit-format-pill ${video.isShort ? "is-short" : ""}`}>
                                {video.isShort ? "Short" : "Video"}
                              </span>
                              <span>{video.publishedDateLabel}</span>
                              {video.durationSeconds > 0 && (
                                <span className="tabular-nums">
                                  <Clock size={11} className="inline-icon" /> {formatShortDuration(video.durationSeconds)}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="public-audit-video-stats tabular-nums">
                          <span>
                            <strong>{formatCompactNumber(video.views)}</strong> views
                          </span>
                          <span>
                            <ThumbsUp size={11} className="inline-icon" /> {formatCompactNumber(video.likes)}
                          </span>
                          <span>
                            <MessageSquare size={11} className="inline-icon" /> {formatCompactNumber(video.comments)}
                          </span>
                          <span className="public-audit-eng-pill">
                            {video.engagementRate.toFixed(2)}% eng
                          </span>
                          <ExternalLink size={12} className="text-muted" />
                        </div>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </section>
      )}

      {/* Profile Details & Snapshot History */}
      <div className="profile-content-grid">
        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Dated Metric Observations</h2>
              <p className="card-caption">
                Historical snapshot timeline from connected channel sources
              </p>
            </div>
            <CircleHelp size={15} color="#97a29a" />
          </div>

          {/* Platform Selector Scroller */}
          <div
            className="observations-platform-scroller"
            role="tablist"
            aria-label="Filter observations by platform"
          >
            {["All", ...Array.from(new Set(creator.accounts.map((a) => a.platform)))].map(
              (plat) => {
                const isActive = selectedObsPlatform === plat;
                const count =
                  plat === "All"
                    ? creator.accounts.reduce((sum, a) => sum + a.snapshots.length, 0)
                    : creator.accounts.find((a) => a.platform === plat)?.snapshots.length ?? 0;
                const color =
                  plat === "All"
                    ? "#2d7544"
                    : platformColors[plat as keyof typeof platformColors] ?? "#2d7544";

                return (
                  <button
                    key={plat}
                    type="button"
                    className={`obs-platform-pill ${isActive ? "active" : ""}`}
                    style={isActive ? { borderColor: color, color: color } : {}}
                    onClick={() => setSelectedObsPlatform(plat)}
                  >
                    {plat !== "All" && (
                      <span className="obs-dot" style={{ background: color }} />
                    )}
                    <span>{plat}</span>
                    <span className="obs-count">{count}</span>
                  </button>
                );
              },
            )}
          </div>

          {/* Filtered Historical Trajectory & Account Snapshots */}
          {(() => {
            const obsAccounts =
              selectedObsPlatform === "All"
                ? creator.accounts
                : creator.accounts.filter((a) => a.platform === selectedObsPlatform);

            const byDate = new Map<string, Record<string, string | number | null>>();
            const activePlatforms = new Set<string>();

            for (const acc of obsAccounts) {
              for (const snap of acc.snapshots) {
                if (snap.value === null || !snap.collectedAt) continue;
                const d = new Date(snap.collectedAt);
                if (isNaN(d.getTime())) continue;
                const isoDay = d.toISOString().split("T")[0];
                if (snap.metricName !== "followers") continue;
                const entry = byDate.get(isoDay) ?? {
                  date: d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" }),
                  _ts: isoDay,
                };
                entry[acc.platform] = snap.value;
                activePlatforms.add(acc.platform);
                byDate.set(isoDay, entry);
              }
            }

            const trendRows = [...byDate.entries()]
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([, row]) => row);
            const trendSeries = [...activePlatforms];

            return trendRows.length >= 2 && trendSeries.length > 0 ? (
              <div className="trend-chart-panel" style={{ marginBottom: 18 }}>
                <TrendChart
                  data={trendRows}
                  label="Followers / Subscribers"
                  series={trendSeries}
                />
              </div>
            ) : (
              <div className="trend-empty-state" role="status">
                <TrendingUp size={18} className="text-green" style={{ flexShrink: 0 }} />
                <div>
                  <strong>Historical Trend Chart — Needs More History</strong>
                  <p>
                    {trendRows.length === 1
                      ? "Only 1 dated follower snapshot is stored so far. Re-check on future dates or use Refresh Live over time to plot a real trajectory without fabricated trends."
                      : "No multi-day follower history recorded yet. Save or refresh this creator across multiple dates to inspect real trajectory growth."}
                  </p>
                </div>
              </div>
            );
          })()}

          <div className="observations-scroll-container">
            {(selectedObsPlatform === "All"
              ? creator.accounts
              : creator.accounts.filter((a) => a.platform === selectedObsPlatform)
            ).map((account) => (
              <AccountSnapshots key={account.id} account={account} />
            ))}
          </div>

          <div className="definition">
            <strong>Data Provenance &amp; Calculation:</strong> Metrics come from connected public
            channels (not platform verification badges). YouTube Avg. Video Views equals{" "}
            <em>total channel views ÷ total uploaded videos</em> (lifetime channel stats). Kick &amp;
            Twitch reach shows real-time concurrent broadcast viewers when streaming live.
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Profile &amp; Audience Provenance</h2>
              <p className="card-caption">Channel sources and authorization status</p>
            </div>
          </div>

          <dl className="detail-list">
            <Detail
              label="Home Country / Market"
              value={`${getCountryFlag(creator.creatorCountry)} ${creator.creatorCountry ?? "Global"}`}
              source={creator.creatorCountrySource ?? "Platform Channel Profile"}
            />
            <Detail
              label="Content Format"
              value={
                creator.contentType ??
                (creator.accounts.some((a) =>
                  a.snapshots.some((s) => s.metricName === "avg_live_viewers"),
                )
                  ? "Live Stream & VOD"
                  : "Creator Channel")
              }
              source="Channel Profile & Content Mix"
            />
            <Detail
              label="Channel Age / Tenure"
              value={creator.channelAgeLabel ?? "Unavailable"}
              source={
                creator.channelCreatedAt
                  ? `Launched ${new Date(creator.channelCreatedAt).getFullYear()} · Channel Metadata`
                  : "Channel Registration Metadata"
              }
            />

            {(() => {
              const displayedInsights =
                authorizedAnalytics && authorizedAnalytics.audienceInsights.length > 0
                  ? authorizedAnalytics.audienceInsights
                  : creator.audienceInsights;
              const isYouTubeCreator = creator.accounts.some((a) => a.platform === "YouTube");
              const countryInsights = displayedInsights.filter((i) => i.dimension === "country");
              const demographicInsights = displayedInsights.filter(
                (i) => i.dimension === "demographic",
              );
              const otherInsights = displayedInsights.filter(
                (i) => i.dimension !== "country" && i.dimension !== "demographic",
              );

              return (
                <>
                  {countryInsights.length > 0 ? (
                    countryInsights.map((insight) => (
                      <Detail
                        key={`${insight.dimension}:${insight.value}`}
                        label={`Audience Geo · ${insight.value}${
                          insight.status === "estimated" ? " (Estimated)" : ""
                        }`}
                        value={`${insight.amount ?? 0}${insight.unit} audience share`}
                        source={`${insight.source} · ${formatDateTime(insight.collectedAt)}`}
                      />
                    ))
                  ) : (
                    <Detail
                      label="Audience Geography"
                      value={
                        <span className="creator-oauth-prompt">
                          <span>Unavailable (Creator OAuth required)</span>
                          {isYouTubeCreator && (
                            <Link href="/analytics" className="creator-oauth-link">
                              Own this channel? Connect in Creator Analytics Studio
                            </Link>
                          )}
                        </span>
                      }
                      source="Private viewer country analytics require creator OAuth"
                    />
                  )}

                  {demographicInsights.length > 0 ? (
                    demographicInsights.map((insight) => (
                      <Detail
                        key={`${insight.dimension}:${insight.value}`}
                        label={`Audience Age / Gender · ${insight.value}${
                          insight.status === "estimated" ? " (Estimated)" : ""
                        }`}
                        value={`${insight.amount ?? 0}${insight.unit} viewer share`}
                        source={`${insight.source} · ${formatDateTime(insight.collectedAt)}`}
                      />
                    ))
                  ) : (
                    <Detail
                      label="Audience Age & Gender"
                      value={
                        <span className="creator-oauth-prompt">
                          <span>Unavailable (Creator OAuth required)</span>
                          {isYouTubeCreator && (
                            <Link href="/analytics" className="creator-oauth-link">
                              Own this channel? Connect in Creator Analytics Studio
                            </Link>
                          )}
                        </span>
                      }
                      source="Private viewer age and gender breakdown requires creator OAuth"
                    />
                  )}

                  {otherInsights.map((insight) => (
                    <Detail
                      key={`${insight.dimension}:${insight.value}`}
                      label={`Audience · ${insight.value}`}
                      value={`${insight.amount ?? 0}${insight.unit} share`}
                      source={`${insight.source} · ${formatDateTime(insight.collectedAt)}`}
                    />
                  ))}
                </>
              );
            })()}

            <Detail
              label="Content Category"
              value={creator.category ?? "General"}
              source="Platform Taxonomy / Topic Metadata"
            />
            <Detail
              label="Primary Language"
              value={creator.language ?? "Not specified"}
              source="Channel Metadata & Script Analysis"
            />
          </dl>

          {authorizedAnalytics && (
            <div className="creator-authorized-panel">
              <div className="creator-authorized-head">
                <span className="live-verified-badge capability-badge-live">
                  <ShieldCheck size={11} /> Authorized Channel Analytics ({authorizedAnalytics.rangeDays}D)
                </span>
                <Link href="/analytics" className="creator-oauth-link">
                  <Activity size={12} /> Open Full Studio (7D / 90D)
                </Link>
              </div>
              <div className="creator-authorized-kpis tabular-nums">
                <div>
                  <span>Views</span>
                  <strong>
                    <CompactMetric value={authorizedAnalytics.summary.views} suffix="views" />
                  </strong>
                </div>
                <div>
                  <span>Watch Time</span>
                  <strong>{Math.round(authorizedAnalytics.summary.watchTimeHours).toLocaleString()} hrs</strong>
                </div>
                <div>
                  <span>Net Subs</span>
                  <strong>
                    {authorizedAnalytics.summary.netSubscribers >= 0 ? "+" : ""}
                    {authorizedAnalytics.summary.netSubscribers.toLocaleString()}
                  </strong>
                </div>
              </div>
            </div>
          )}

          <hr className="divider" />

          {/* Business Contact Section */}
          <div className="card-head profile-contact-head">
            <div>
              <h2 className="card-title">Public Business Contact</h2>
              <p className="card-caption">Direct inquiry and talent management channel</p>
            </div>
            <Mail size={14} color="#97a29a" />
          </div>

          {creator.businessContact?.email ? (
            <>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "5px 10px",
                  background: "#ecfdf5",
                  border: "1px solid #d1fae5",
                  borderRadius: 6,
                  fontSize: "11px",
                  color: "#065f46",
                  fontWeight: 600,
                  marginBottom: 12,
                }}
              >
                <CheckCircle2 size={12} className="text-green" />
                <span>Public Channel Bio Listing (unverified)</span>
              </div>

              <dl className="detail-list contact-details">
                <Detail
                  label="Direct Email"
                  value={
                    <a href={`mailto:${creator.businessContact.email}`} className="source-link">
                      {creator.businessContact.email}
                    </a>
                  }
                />
                <Detail
                  label="Contact Source URL"
                  value={
                    creator.businessContact.sourceUrl ? (
                      <a
                        className="source-link"
                        href={creator.businessContact.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {creator.businessContact.sourceUrl}
                        <ArrowUpRight size={11} />
                      </a>
                    ) : (
                      <span>Official Channel Bio</span>
                    )
                  }
                />
                <Detail
                  label="Verification Timestamp"
                  value={formatDateTime(creator.businessContact.lastChecked)}
                />
              </dl>

              <div
                style={{
                  marginTop: 10,
                  padding: "8px 10px",
                  background: "#fffbeb",
                  border: "1px solid rgba(229, 154, 26, 0.35)",
                  borderRadius: 10,
                  fontSize: "11px",
                  color: "#92400e",
                  lineHeight: 1.45,
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 8,
                }}
              >
                <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1, color: "#D97706" }} />
                <span>
                  <strong>Outreach Notice:</strong> Confirm this address on the creator&apos;s live channel page before initiating commercial agreements.
                </span>
              </div>
            </>
          ) : (
            <p className="profile-empty">
              No verified public email address on record. Please refer to official platform links below.
            </p>
          )}

          <hr className="divider" />

          {/* Verified Official Links */}
          <div className="verified-links-header">
            <strong>Official Platform Profiles</strong>
          </div>
          {creator.accounts.map((account) => (
            <div key={account.id} className="profile-link-row">
              <span>
                <Globe2 size={14} /> {account.platform} Channel ({account.handle})
              </span>
              <a
                className="source-link-btn"
                href={account.profileUrl}
                target="_blank"
                rel="noreferrer"
              >
                Open Official {account.platform} Profile <ArrowUpRight size={12} />
              </a>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}

function AccountMetricCards({ account }: { account: PlatformAccount }) {
  const unit = account.platform === "YouTube" ? "subscribers" : "followers";
  const followerSnapshot = latestMetric(account, "followers");
  const followers = followerSnapshot?.value ?? null;
  const reach = currentReach(account);
  const reachMetric = reachMetricName(account);
  const snapshot = reachMetric ? latestMetric(account, reachMetric) : undefined;

  return (
    <section className="card metric-card">
      <div className="metric-account-name">
        <i className="platform-dot" style={{ background: platformColors[account.platform] }} />
        {account.platform} Account ({account.handle})
      </div>
      <div className="metric-row-inline">
        <div>
          <div className="metric-label">Followers / Subscribers</div>
          <div className="metric-value tabular-nums">
            {followers === null ? "—" : <CompactMetric value={followers} suffix={unit} />}
          </div>
          <div className="metric-sub">
            {unit} · {sanitizePublicSourceLabel(account.platform, followerSnapshot?.source)} ({formatDate(followerSnapshot?.collectedAt ?? new Date().toISOString())})
          </div>
        </div>
        <div>
          <div className="metric-label">{platformMetricLabel(account.platform, "reach")}</div>
          <div className="metric-value tabular-nums">
            {reach === null ? (
              "—"
            ) : (
              <CompactMetric
                value={reach}
                suffix={reachMetric === "avg_live_viewers" ? "avg live viewers" : "avg video views"}
              />
            )}
          </div>
          <div className="metric-sub">
            {reachMetric === "avg_live_viewers"
              ? `Live viewers · ${snapshot?.periodLabel ?? "Current live stream"}`
              : reachMetric === "avg_video_views"
              ? `${snapshot?.periodLabel ?? "Channel lifetime average (total views ÷ videos)"}`
              : "Platform reach metric"}
          </div>
        </div>
      </div>
    </section>
  );
}

function AccountSnapshots({ account }: { account: PlatformAccount }) {
  // Sort descending and deduplicate by (metricName + observation date) so no conflicting same-day rows appear
  const sortedSnapshots = useMemo(() => {
    const sorted = [...account.snapshots].sort(
      (a, b) => new Date(b.collectedAt).getTime() - new Date(a.collectedAt).getTime()
    );
    const seen = new Set<string>();
    const deduplicated: MetricSnapshot[] = [];
    for (const snap of sorted) {
      const dateKey = `${snap.metricName}:${new Date(snap.collectedAt).toISOString().split("T")[0]}`;
      if (!seen.has(dateKey)) {
        seen.add(dateKey);
        deduplicated.push(snap);
      }
    }
    return deduplicated;
  }, [account.snapshots]);

  return (
    <div className="snapshot-section">
      <div className="snapshot-heading">
        <span className="platform-dot" style={{ background: platformColors[account.platform] }} />
        <strong>{account.platform}</strong>
        <span className="creator-handle">{account.handle}</span>
        <a href={account.profileUrl} target="_blank" rel="noreferrer" className="source-link">
          Open Channel <ArrowUpRight size={11} />
        </a>
      </div>
      <div className="table-wrap">
        <table className="snapshot-table">
          <thead>
            <tr>
              <th>Observation Timestamp</th>
              <th>Tracked Metric</th>
              <th>Recorded Value</th>
              <th>Measurement Window / Source</th>
            </tr>
          </thead>
          <tbody>
            {sortedSnapshots.map((snapshot: MetricSnapshot) => (
              <tr key={snapshot.id}>
                <td>{formatDateTime(snapshot.collectedAt)}</td>
                <td>{metricName(snapshot.metricName)}</td>
                <td className="tabular-nums">
                  <strong>
                    {snapshot.value === null ? (
                      "—"
                    ) : (
                      <CompactMetric value={snapshot.value} suffix={metricName(snapshot.metricName).toLowerCase()} />
                    )}
                  </strong>
                </td>
                <td>
                  {snapshot.periodLabel ?? "Point-in-time"} ·{" "}
                  {sanitizePublicSourceLabel(account.platform, snapshot.source)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Detail({
  label,
  value,
  source,
}: {
  label: string;
  value: React.ReactNode;
  source?: string;
}) {
  return (
    <div className="detail-row">
      <dt>
        {label}
        {source && <span className="detail-source"> · {source}</span>}
      </dt>
      <dd>{value}</dd>
    </div>
  );
}

function metricName(value: string) {
  if (value === "followers") return "Followers / Subscribers";
  if (value === "avg_live_viewers") return "Average Concurrent Viewers";
  if (value === "avg_video_views") return "Average Video Views";
  return value;
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatDateTime(value?: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

function formatShortDuration(totalSeconds: number) {
  const safe = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}
