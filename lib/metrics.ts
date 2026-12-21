import type {
  Creator,
  MetricSnapshot,
  PlatformAccount,
  ReachMetricName,
} from "@/lib/model";

export function latestMetric(
  account: PlatformAccount,
  metricName: string,
): MetricSnapshot | undefined {
  return account.snapshots
    .filter((snapshot) => snapshot.metricName === metricName)
    .sort(
      (a, b) =>
        new Date(b.collectedAt).getTime() - new Date(a.collectedAt).getTime(),
    )[0];
}

export function reachMetricName(
  account: PlatformAccount,
): ReachMetricName | null {
  if (account.platform === "Twitch" || account.platform === "Kick") {
    return "avg_live_viewers";
  }
  if (
    account.platform === "YouTube" ||
    account.platform === "TikTok"
  ) {
    return "avg_video_views";
  }
  return null;
}

export function currentFollowers(account: PlatformAccount): number | null {
  return latestMetric(account, "followers")?.value ?? null;
}

export function currentReach(account: PlatformAccount): number | null {
  const metric = reachMetricName(account);
  if (!metric) return null;
  const primary = latestMetric(account, metric)?.value;
  if (primary !== undefined && primary !== null) return primary;
  if (metric === "avg_video_views") {
    return latestMetric(account, "avg_views")?.value ?? null;
  }
  return null;
}

export function formatCompact(value: number | null | undefined): string {
  if (value === null || value === undefined) return "Unavailable";
  return Intl.NumberFormat("en", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

export function primaryAccount(creator: Creator) {
  return creator.accounts[0];
}

export function creatorPlatforms(creator: Creator) {
  return [...new Set(creator.accounts.map((account) => account.platform))];
}

export function mostRecentCollection(creator: Creator): string | null {
  const timestamps = creator.accounts.flatMap((account) =>
    account.snapshots.map((snapshot) => snapshot.collectedAt),
  );
  return timestamps.sort().at(-1) ?? null;
}

export function relativeDate(value: string | null): string {
  if (!value) return "Unavailable";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unavailable";
  const days = Math.max(
    0,
    Math.floor((Date.now() - date.getTime()) / 86_400_000),
  );
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return `${days} days ago`;
}

export function rangeStart(days: number) {
  return Date.now() - days * 86_400_000;
}

export function getVerifiedAudienceSlices(
  insights: Creator["audienceInsights"] | undefined,
) {
  const authorized = (insights ?? []).filter(
    (item) => item.status === "creator_authorized",
  );
  const topCountry = authorized
    .filter((item) => item.dimension === "country" && item.amount !== null)
    .sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0))[0];
  const topDemographic = authorized
    .filter((item) => item.dimension === "demographic" && item.amount !== null)
    .sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0))[0];

  return {
    topCountry: topCountry
      ? {
          label: topCountry.value,
          sharePercent: Math.round((topCountry.amount ?? 0) * 10) / 10,
          source: topCountry.source,
        }
      : null,
    topDemographic: topDemographic
      ? {
          label: topDemographic.value,
          sharePercent: Math.round((topDemographic.amount ?? 0) * 10) / 10,
          source: topDemographic.source,
        }
      : null,
  };
}

export function scalePercentBar(
  value: number | null | undefined,
  maxValue: number,
): number {
  if (value === null || value === undefined || value <= 0 || maxValue <= 0) {
    return 0;
  }
  return Math.max(4, Math.min(100, Math.round((value / maxValue) * 100)));
}
