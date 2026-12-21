"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bookmark, ChevronLeft, ChevronRight, Download, Search, SlidersHorizontal, UserPlus, UserRoundSearch, X,
  Check, Sparkles, RefreshCw, Zap, Info, AlertCircle, Lock, ShieldCheck
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useProspects } from "@/components/data-provider";
import { platformColors } from "@/lib/platforms";
import type { Creator, Platform, PlatformAccount } from "@/lib/model";
import {
  currentFollowers,
  currentReach,
  getVerifiedAudienceSlices,
  latestMetric,
  reachMetricName,
  scalePercentBar,
} from "@/lib/metrics";
import { formatChannelAgeLabel } from "@/lib/creator-metadata";
import { COMMON_COUNTRIES, detectCreatorCountry, getCountryFlag } from "@/lib/country-detector";
import { sanitizePublicSourceLabel } from "@/lib/public-labels";
import { useDialogAccessibility } from "@/lib/use-dialog-accessibility";
import { SearchHintsDropdown, useSearchHints } from "@/components/search-hints-menu";
import { CompactMetric } from "@/components/compact-metric";
import { formatCompactNumber } from "@/lib/format";

type Filters = {
  query: string;
  platform: string;
  category: string;
  language: string;
  country: string;
  audienceCountry: string;
  minFollowers: string;
  maxFollowers: string;
  minLive: string;
  maxLive: string;
  minViews: string;
  maxViews: string;
  activity: string;
  hasContact: boolean;
};

type Result = { creator: Creator; account: PlatformAccount };

const initialFilters: Filters = {
  query: "",
  platform: "All platforms",
  category: "All categories",
  language: "All languages",
  audienceCountry: "",
  country: "",
  minFollowers: "",
  maxFollowers: "",
  minLive: "",
  maxLive: "",
  minViews: "",
  maxViews: "",
  activity: "Any activity",
  hasContact: false,
};

const platformsList = ["All platforms", "YouTube", "Twitch", "Kick", "TikTok", "Instagram"];

const BASELINE_CATEGORIES = [
  "Comedy",
  "Education",
  "Entertainment",
  "Finance",
  "Gaming",
  "Just Chatting",
  "Lifestyle",
  "Music",
  "News & Politics",
  "Sports",
  "Technology",
];

const BASELINE_LANGUAGES = [
  "Arabic",
  "English",
  "French",
  "German",
  "Hindi",
  "Japanese",
  "Korean",
  "Portuguese",
  "Spanish",
];

function getEmptyFilterGuidance(
  filters: Filters,
  providerSummary?: {
    succeeded: string[];
    failed: string[];
    unconfigured: string[];
    unsupported: string[];
  } | null,
): string {
  // If broad discovery connectors (YouTube & Twitch) are unconfigured in server env
  const isBroadSearchUnconfigured =
    providerSummary &&
    providerSummary.succeeded.length === 0 &&
    providerSummary.unconfigured.includes("YouTube") &&
    providerSummary.unconfigured.includes("Twitch");

  if (isBroadSearchUnconfigured) {
    return 'Live keyword discovery across YouTube and Twitch is pending activation. Meanwhile, look up Kick creators directly by exact @handle (e.g. @adinross or @xqc) or use Direct Handle Lookup below.';
  }

  const suggestions: string[] = [];

  if (filters.minFollowers || filters.maxFollowers) {
    suggestions.push("widening your follower range");
  }
  if (filters.minLive || filters.maxLive) {
    suggestions.push("adjusting the concurrent live viewer threshold");
  }
  if (filters.minViews || filters.maxViews) {
    suggestions.push("adjusting the minimum video views count");
  }
  if (filters.country) {
    suggestions.push(`clearing the country filter (${filters.country})`);
  }
  if (filters.category && filters.category !== "All categories") {
    suggestions.push(`selecting another category instead of "${filters.category}"`);
  }
  if (filters.language && filters.language !== "All languages") {
    suggestions.push(`clearing the language filter (${filters.language})`);
  }
  if (filters.hasContact) {
    suggestions.push("unchecking 'Public business email only'");
  }
  if (filters.platform && filters.platform !== "All platforms") {
    suggestions.push(`switching from ${filters.platform} to "All platforms"`);
  }
  if (filters.query.trim()) {
    suggestions.push(`checking for typos in "${filters.query.trim()}"`);
  }

  if (suggestions.length === 0) {
    return "Try adjusting your search query or exploring popular searches below.";
  }

  if (suggestions.length === 1) {
    return `Try ${suggestions[0]}.`;
  }

  return `Try ${suggestions.slice(0, 2).join(" or ")}.`;
}

const DISCOVER_SESSION_KEY = "gv_discover_state_v1";

type SavedDiscoverSession = {
  searchInput: string;
  filters: Filters;
  sort: string;
  currentPage: number;
  liveSearchResults: Creator[] | null;
  isBrowseFeed: boolean;
  connectorStatuses: Record<string, { status: string; itemCount?: number; count?: number; message?: string }>;
  searchProvenance: { source: string; isLive: boolean; retrievedAt?: string } | null;
  providerSummary: {
    succeeded: string[];
    failed: string[];
    unconfigured: string[];
    unsupported: string[];
    chargeSearch: boolean;
  } | null;
  scrollY: number;
  savedAt: number;
};

function buildCreatorApiQuery(f: Filters): string {
  const sp = new URLSearchParams();
  if (f.platform !== "All platforms") sp.set("platform", f.platform);
  if (f.category !== "All categories") sp.set("category", f.category);
  if (f.country) sp.set("country", f.country);
  if (f.language !== "All languages") sp.set("language", f.language);
  if (f.minFollowers) sp.set("minFollowers", f.minFollowers);
  if (f.maxFollowers) sp.set("maxFollowers", f.maxFollowers);
  if (f.minLive) sp.set("minLive", f.minLive);
  if (f.maxLive) sp.set("maxLive", f.maxLive);
  if (f.minViews) sp.set("minViews", f.minViews);
  if (f.maxViews) sp.set("maxViews", f.maxViews);
  return sp.toString();
}

function buildDiscoverBrowserUrl(f: Filters): string {
  const sp = new URLSearchParams();
  if (f.query.trim()) sp.set("q", f.query.trim());
  if (f.platform !== initialFilters.platform) sp.set("platform", f.platform);
  if (f.category !== initialFilters.category) sp.set("category", f.category);
  if (f.country) sp.set("country", f.country);
  if (f.language !== initialFilters.language) sp.set("language", f.language);
  if (f.minFollowers) sp.set("minFollowers", f.minFollowers);
  if (f.maxFollowers) sp.set("maxFollowers", f.maxFollowers);
  if (f.minLive) sp.set("minLive", f.minLive);
  if (f.maxLive) sp.set("maxLive", f.maxLive);
  if (f.minViews) sp.set("minViews", f.minViews);
  if (f.maxViews) sp.set("maxViews", f.maxViews);
  if (f.hasContact) sp.set("hasContact", "true");
  const qs = sp.toString();
  return qs ? `/discover?${qs}` : "/discover";
}

function readDiscoverSession(): SavedDiscoverSession | null {
  try {
    const raw = window.sessionStorage.getItem(DISCOVER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedDiscoverSession;
    if (!parsed || Date.now() - (parsed.savedAt || 0) > 2 * 60 * 60 * 1000) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveDiscoverSession(state: Omit<SavedDiscoverSession, "savedAt">) {
  try {
    window.sessionStorage.setItem(
      DISCOVER_SESSION_KEY,
      JSON.stringify({ ...state, savedAt: Date.now() }),
    );
    if (Array.isArray(state.liveSearchResults)) {
      window.sessionStorage.setItem("gv_recent_live_creators_v1", JSON.stringify(state.liveSearchResults));
    }
  } catch {}
}

function formatCollectedTimestamp(iso?: string | null): string {
  if (!iso) return "Unknown time";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function DiscoverPage() {
  const router = useRouter();
  const [filters, setFilters] = useState(initialFilters);
  const [sort, setSort] = useState("followers");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 100;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [refreshingCreatorId, setRefreshingCreatorId] = useState<string | null>(null);

  // Live federated search & browse state
  const [isSearching, setIsSearching] = useState(false);
  const [isBrowseFeed, setIsBrowseFeed] = useState(false);
  const [liveSearchResults, setLiveSearchResults] = useState<Creator[] | null>(null);
  const [connectorStatuses, setConnectorStatuses] = useState<
    Record<string, { status: string; itemCount?: number; count?: number; message?: string }>
  >({});
  const [searchProvenance, setSearchProvenance] = useState<{
    source: string;
    isLive: boolean;
    retrievedAt?: string;
  } | null>(null);
  const [providerSummary, setProviderSummary] = useState<{
    succeeded: string[];
    failed: string[];
    unconfigured: string[];
    unsupported: string[];
    chargeSearch: boolean;
  } | null>(null);

  const browseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeqRef = useRef(0);
  const didMountRef = useRef(false);
  const skipNextPageResetRef = useRef(false);
  const [denseMode, setDenseMode] = useState(true);
  const topScrollRef = useRef<HTMLDivElement>(null);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const tableElRef = useRef<HTMLTableElement>(null);
  const syncingScrollSourceRef = useRef<"top" | "bottom" | null>(null);
  const [tableScrollMetrics, setTableScrollMetrics] = useState({
    scrollWidth: 1220,
    clientWidth: 1000,
    scrollLeft: 0,
    hasOverflow: false,
  });

  // Direct handle lookup modal state
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importPlatform, setImportPlatform] = useState<Platform>("YouTube");
  const [importHandle, setImportHandle] = useState("");
  const [importLoading, setImportLoading] = useState(false);
  const [importError, setImportError] = useState("");
  const [importResult, setImportResult] = useState<Partial<Creator> | null>(null);
  const [activePlatforms, setActivePlatforms] = useState<Record<string, boolean>>({ Kick: true });
  const importDialogRef = useRef<HTMLDivElement>(null);
  const importSelectRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    fetch("/api/integrations")
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data?.integrations)) {
          const map: Record<string, boolean> = {};
          for (const item of data.integrations as Array<{ platform: string; connected: boolean }>) {
            map[item.platform] = Boolean(item.connected);
          }
          setActivePlatforms(map);
        }
      })
      .catch(() => {});
  }, []);

  useDialogAccessibility(
    importModalOpen,
    () => setImportModalOpen(false),
    importDialogRef,
    importSelectRef,
  );

  const {
    creators: savedCreators,
    lists,
    hydrated,
    storageError,
    isGuest,
    addCreator,
    removeCreator,
    createList,
    addCustomCreator,
    showToast,
    isSyncing,
    syncAllPlatforms,
    subscription,
    syncServerQuota,
    hasAvailableQuota,
    deductSearch,
    setPricingModalOpen,
  } = useProspects();

  const [searchInput, setSearchInput] = useState(filters.query);
  const hintPoolNames = useMemo(
    () => (liveSearchResults ?? savedCreators).map((c) => c.name),
    [liveSearchResults, savedCreators],
  );
  const discoverHints = useSearchHints(searchInput, hintPoolNames);

  // Execute zero-quota server-cached live channel directory browse
  const executeBrowseFeed = useCallback(
    async (overrideFilters?: Filters) => {
      const activeFilters = overrideFilters ?? filters;
      const reqId = ++requestSeqRef.current;
      setIsSearching(true);

      try {
        const qs = buildCreatorApiQuery(activeFilters);
        const res = await fetch(`/api/creators?browse=1${qs ? `&${qs}` : ""}`);
        const data = await res.json();
        if (reqId !== requestSeqRef.current) return;

        if (data?.subscription) {
          syncServerQuota(data.subscription);
        }

        if (Array.isArray(data.creators)) {
          setIsBrowseFeed(true);
          setLiveSearchResults(data.creators);
          if (data.connectorStatuses) {
            setConnectorStatuses(data.connectorStatuses);
          }
          setSearchProvenance({
            source: data.source || "Live Channel Directory",
            isLive: Boolean(data.isLive),
          });
          setProviderSummary({
            succeeded: data.succeededProviders || [],
            failed: data.failedProviders || [],
            unconfigured: data.unconfiguredProviders || [],
            unsupported: data.unsupportedProviders || [],
            chargeSearch: false,
          });
        } else {
          setIsBrowseFeed(true);
          setLiveSearchResults([]);
        }
      } catch {
        if (reqId === requestSeqRef.current) {
          setIsBrowseFeed(true);
          setLiveSearchResults([]);
        }
      } finally {
        if (reqId === requestSeqRef.current) {
          setIsSearching(false);
        }
      }
    },
    [filters, syncServerQuota],
  );

  // Execute quota-checked federated search
  const executeSearch = useCallback(
    async (queryToSearch?: string, overrideFilters?: Filters) => {
      const activeFilters = overrideFilters ?? filters;
      const val = (queryToSearch !== undefined ? queryToSearch : searchInput).trim();
      discoverHints.setOpen(false);
      if (!val) {
        const cleared = { ...activeFilters, query: "" };
        setFilters(cleared);
        window.history.replaceState(null, "", buildDiscoverBrowserUrl(cleared));
        void executeBrowseFeed(cleared);
        return;
      }

      const allowed = hasAvailableQuota();
      if (!allowed) return;

      if (browseTimerRef.current) {
        clearTimeout(browseTimerRef.current);
        browseTimerRef.current = null;
      }
      const reqId = ++requestSeqRef.current;
      const updatedFilters = { ...activeFilters, query: val };
      setIsSearching(true);
      setIsBrowseFeed(false);
      setFilters(updatedFilters);
      window.history.replaceState(null, "", buildDiscoverBrowserUrl(updatedFilters));

      try {
        const qs = buildCreatorApiQuery(updatedFilters);
        const res = await fetch(`/api/creators?q=${encodeURIComponent(val)}${qs ? `&${qs}` : ""}`);
        const data = await res.json();
        if (reqId !== requestSeqRef.current) return;

        if (data?.subscription) {
          syncServerQuota(data.subscription);
        }

        if (res.status === 429 || data?.quotaExhausted) {
          setLiveSearchResults([]);
          setPricingModalOpen(true);
          return;
        }

        if (Array.isArray(data.creators)) {
          setIsBrowseFeed(false);
          setLiveSearchResults(data.creators);
          if (data.connectorStatuses) {
            setConnectorStatuses(data.connectorStatuses);
          }
          setSearchProvenance({
            source: data.source || "Live Channel Discovery",
            isLive: Boolean(data.isLive),
          });
          setProviderSummary({
            succeeded: data.succeededProviders || [],
            failed: data.failedProviders || [],
            unconfigured: data.unconfiguredProviders || [],
            unsupported: data.unsupportedProviders || [],
            chargeSearch: Boolean(data.chargeSearch),
          });

          if (data.chargeSearch && !data.subscription) {
            deductSearch();
          }
        } else {
          setLiveSearchResults([]);
        }
      } catch {
        if (reqId === requestSeqRef.current) {
          setLiveSearchResults([]);
        }
      } finally {
        if (reqId === requestSeqRef.current) {
          setIsSearching(false);
        }
      }
    },
    [
      filters,
      searchInput,
      discoverHints,
      hasAvailableQuota,
      deductSearch,
      syncServerQuota,
      setPricingModalOpen,
      executeBrowseFeed,
    ],
  );

  const scheduleBrowseRefresh = useCallback(
    (nextFilters: Filters, debounceMs: number) => {
      if (browseTimerRef.current) {
        clearTimeout(browseTimerRef.current);
      }
      if (debounceMs <= 0) {
        void executeBrowseFeed(nextFilters);
        return;
      }
      browseTimerRef.current = setTimeout(() => {
        browseTimerRef.current = null;
        void executeBrowseFeed(nextFilters);
      }, debounceMs);
    },
    [executeBrowseFeed],
  );

  const update = useCallback(
    <K extends keyof Filters>(key: K, value: Filters[K]) => {
      setFilters((current) => {
        const nextFilters = { ...current, [key]: value };
        window.history.replaceState(null, "", buildDiscoverBrowserUrl(nextFilters));

        if (!nextFilters.query.trim()) {
          if (key === "platform" || key === "category" || key === "country" || key === "language") {
            scheduleBrowseRefresh(nextFilters, 0);
          } else if (
            key === "minFollowers" ||
            key === "maxFollowers" ||
            key === "minLive" ||
            key === "maxLive" ||
            key === "minViews" ||
            key === "maxViews"
          ) {
            scheduleBrowseRefresh(nextFilters, 350);
          }
        }
        return nextFilters;
      });
    },
    [scheduleBrowseRefresh],
  );

  const applyRangePreset = useCallback(
    (
      minKey: "minFollowers" | "minLive" | "minViews",
      maxKey: "maxFollowers" | "maxLive" | "maxViews",
      minVal: string,
      maxVal: string,
    ) => {
      setFilters((current) => {
        const nextFilters = { ...current, [minKey]: minVal, [maxKey]: maxVal };
        window.history.replaceState(null, "", buildDiscoverBrowserUrl(nextFilters));
        if (!nextFilters.query.trim()) {
          scheduleBrowseRefresh(nextFilters, 0);
        }
        return nextFilters;
      });
    },
    [scheduleBrowseRefresh],
  );

  const resetAllFiltersAndBrowse = useCallback(() => {
    setFilters(initialFilters);
    setSearchInput("");
    try {
      window.sessionStorage.removeItem(DISCOVER_SESSION_KEY);
    } catch {}
    window.history.replaceState(null, "", "/discover");
    void executeBrowseFeed(initialFilters);
  }, [executeBrowseFeed]);

  // Parse initial query params OR restore prior discovery session after Back navigation
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const isRestoreParam = params.get("restore") === "1";
    const navEntry = performance.getEntriesByType?.("navigation")?.[0] as
      | PerformanceNavigationTiming
      | undefined;
    const isBackForward = navEntry?.type === "back_forward";
    const saved = readDiscoverSession();
    const qParam = params.get("q");

    const shouldRestore =
      Boolean(saved && Array.isArray(saved.liveSearchResults)) &&
      (isRestoreParam || (isBackForward && (!qParam || qParam === saved?.filters.query)));

    if (shouldRestore && saved) {
      setSearchInput(saved.searchInput);
      setFilters(saved.filters);
      setSort(saved.sort || "followers");
      skipNextPageResetRef.current = true;
      setCurrentPage(saved.currentPage || 1);
      setLiveSearchResults(saved.liveSearchResults);
      setIsBrowseFeed(saved.isBrowseFeed);
      setConnectorStatuses(saved.connectorStatuses || {});
      setSearchProvenance(saved.searchProvenance || null);
      setProviderSummary(saved.providerSummary || null);
      didMountRef.current = true;
      window.history.replaceState(null, "", buildDiscoverBrowserUrl(saved.filters));
      if (saved.scrollY) {
        window.requestAnimationFrame(() => {
          window.scrollTo(0, saved.scrollY);
        });
      }
      return;
    }

    const parsedFilters: Filters = {
      ...initialFilters,
      query: qParam ?? "",
      platform: platformsList.includes(params.get("platform") ?? "")
        ? params.get("platform")!
        : initialFilters.platform,
      category: params.get("category") ?? initialFilters.category,
      country: params.get("country") ?? "",
      audienceCountry: params.get("audienceCountry") ?? "",
      language: params.get("language") ?? initialFilters.language,
      minFollowers: params.get("minFollowers") ?? "",
      maxFollowers: params.get("maxFollowers") ?? "",
      minLive: params.get("minLive") ?? "",
      maxLive: params.get("maxLive") ?? "",
      minViews: params.get("minViews") ?? "",
      maxViews: params.get("maxViews") ?? "",
      hasContact: params.get("hasContact") === "true",
    };

    setFilters(parsedFilters);
    didMountRef.current = true;

    if (qParam) {
      setSearchInput(qParam);
      void executeSearch(qParam, parsedFilters);
    } else {
      void executeBrowseFeed(parsedFilters);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep sessionStorage synchronized so Back navigation preserves filters, results, and scroll
  useEffect(() => {
    if (!didMountRef.current || liveSearchResults === null) return;
    saveDiscoverSession({
      searchInput,
      filters,
      sort,
      currentPage,
      liveSearchResults,
      isBrowseFeed,
      connectorStatuses,
      searchProvenance,
      providerSummary,
      scrollY: typeof window !== "undefined" ? window.scrollY : 0,
    });
  }, [
    searchInput,
    filters,
    sort,
    currentPage,
    liveSearchResults,
    isBrowseFeed,
    connectorStatuses,
    searchProvenance,
    providerSummary,
  ]);

  // Determine active creators dataset: live search results take precedence; otherwise saved prospects
  const activeDataset: Creator[] = useMemo(() => {
    if (liveSearchResults !== null) {
      return liveSearchResults;
    }
    return savedCreators;
  }, [liveSearchResults, savedCreators]);

  // Refresh single creator from live platform API
  async function refreshCreatorLive(platform: Platform, handle: string, creatorId: string) {
    setRefreshingCreatorId(creatorId);
    try {
      const res = await fetch(`/api/lookup?platform=${encodeURIComponent(platform)}&handle=${encodeURIComponent(handle)}`);
      const data = await res.json();
      if (res.ok && data.success && data.creator) {
        const fresh = data.creator;
        setLiveSearchResults((prev) => {
          if (!prev) return prev;
          return prev.map((c) => {
            if (c.id !== creatorId) return c;
            return {
              ...c,
              accounts: c.accounts.map((a) => {
                if (a.platform !== platform) return a;
                return {
                  ...a,
                  snapshots: [
                    ...(fresh.followers !== null
                      ? [
                          {
                            id: `snap-${creatorId}-fresh-f`,
                            metricName: "followers" as const,
                            value: fresh.followers,
                            unit: "count" as const,
                            collectedAt: data.fetchedAt || new Date().toISOString(),
                            windowStart: null,
                            windowEnd: null,
                            periodLabel: null,
                            sampleSize: null,
                            source: sanitizePublicSourceLabel(platform, data.source),
                            status: "public" as const,
                          },
                        ]
                      : []),
                    ...(fresh.reach !== null
                      ? [
                          {
                            id: `snap-${creatorId}-fresh-r`,
                            metricName: (fresh.reachMetric === "avg_live_viewers"
                              ? "avg_live_viewers"
                              : "avg_video_views") as "avg_video_views" | "avg_live_viewers",
                            value: fresh.reach,
                            unit: fresh.reachMetric === "avg_live_viewers" ? ("count" as const) : ("views" as const),
                            collectedAt: data.fetchedAt || new Date().toISOString(),
                            windowStart: null,
                            windowEnd: null,
                            periodLabel:
                              platform === "Twitch" || platform === "Kick"
                                ? fresh.isLiveStream
                                  ? "Current live stream"
                                  : "Channel snapshot"
                                : "Channel lifetime average (total views ÷ videos)",
                            sampleSize: null,
                            source: sanitizePublicSourceLabel(platform, data.source),
                            status: "public" as const,
                          },
                        ]
                      : []),
                  ],
                };
              }),
            };
          });
        });
        showToast(`Refreshed metrics for @${handle} (${platform})!`, "success");
      } else {
        showToast(data.error || `Could not refresh @${handle}`, "error");
      }
    } catch {
      showToast(`Network error refreshing @${handle}`, "error");
    } finally {
      setRefreshingCreatorId(null);
    }
  }

  // Filter and sort active results
  const results = useMemo(() => {
    const all: Result[] = activeDataset.flatMap((creator) =>
      creator.accounts.map((account) => ({ creator, account })),
    );

    const filtered = all.filter(({ creator, account }) => {
      const q = filters.query.trim().toLowerCase();
      const qNormalized = q.replace(/^@+/, "");
      const matchesText =
        !q ||
        liveSearchResults !== null ||
        [creator.name, account.handle, creator.bio, creator.category ?? ""].some((value) => {
          const lower = value.toLowerCase();
          return lower.includes(q) || (Boolean(qNormalized) && lower.includes(qNormalized));
        });
      const followers = currentFollowers(account);
      const reach = currentReach(account);
      const live = reachMetricName(account) === "avg_live_viewers" ? reach : null;
      const views = reachMetricName(account) === "avg_video_views" ? reach : null;

      const rangeMatches = (value: number | null, min: string, max: string) =>
        (!min && !max) ||
        (value !== null && (!min || value >= Number(min)) && (!max || value <= Number(max)));

      return (
        matchesText &&
        (filters.platform === "All platforms" || account.platform === filters.platform) &&
        (filters.category === "All categories" ||
          (creator.category || "").toLowerCase() === filters.category.toLowerCase()) &&
        (filters.language === "All languages" ||
          (creator.language || "").toLowerCase() === filters.language.toLowerCase()) &&
        (!filters.country ||
          creator.creatorCountry?.toLowerCase().includes(filters.country.toLowerCase())) &&
        rangeMatches(followers, filters.minFollowers, filters.maxFollowers) &&
        rangeMatches(live, filters.minLive, filters.maxLive) &&
        rangeMatches(views, filters.minViews, filters.maxViews) &&
        (!filters.hasContact || Boolean(creator.businessContact?.email))
      );
    });

    return filtered.sort((a, b) => {
      if (sort === "followers")
        return (currentFollowers(b.account) ?? -1) - (currentFollowers(a.account) ?? -1);
      if (sort === "reach") return (currentReach(b.account) ?? -1) - (currentReach(a.account) ?? -1);
      if (sort === "platform")
        return (
          a.account.platform.localeCompare(b.account.platform) ||
          a.creator.name.localeCompare(b.creator.name)
        );
      if (sort === "name") return a.creator.name.localeCompare(b.creator.name);
      return 0;
    });
  }, [activeDataset, filters, sort, liveSearchResults]);

  const uniqueCreatorCount = useMemo(
    () => new Set(results.map((r) => r.creator.id)).size,
    [results],
  );

  const displayedCountByPlatform = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const { account } of results) {
      counts[account.platform] = (counts[account.platform] ?? 0) + 1;
    }
    return counts;
  }, [results]);

  useEffect(() => {
    if (skipNextPageResetRef.current) {
      skipNextPageResetRef.current = false;
      return;
    }
    setCurrentPage(1);
  }, [filters, sort]);

  const totalPages = Math.max(1, Math.ceil(results.length / pageSize));
  const paginatedResults = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return results.slice(start, start + pageSize);
  }, [results, currentPage, pageSize]);

  const maxFollowersInPage = useMemo(
    () =>
      Math.max(
        1,
        ...paginatedResults.map(({ account }) => currentFollowers(account) ?? 0),
      ),
    [paginatedResults],
  );

  const maxReachInPage = useMemo(
    () =>
      Math.max(
        1,
        ...paginatedResults.map(({ account }) => currentReach(account) ?? 0),
      ),
    [paginatedResults],
  );

  const updateTableScrollMetrics = useCallback(() => {
    const wrap = tableWrapRef.current;
    if (!wrap) return;
    const sw = tableElRef.current?.scrollWidth ?? wrap.scrollWidth;
    const cw = wrap.clientWidth;
    setTableScrollMetrics((prev) => {
      const hasOverflow = sw - cw > 4;
      if (
        prev.scrollWidth === sw &&
        prev.clientWidth === cw &&
        prev.scrollLeft === wrap.scrollLeft &&
        prev.hasOverflow === hasOverflow
      ) {
        return prev;
      }
      return {
        scrollWidth: sw,
        clientWidth: cw,
        scrollLeft: wrap.scrollLeft,
        hasOverflow,
      };
    });
  }, []);

  useEffect(() => {
    updateTableScrollMetrics();
    const wrap = tableWrapRef.current;
    const table = tableElRef.current;
    if (!wrap || typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateTableScrollMetrics);
      return () => window.removeEventListener("resize", updateTableScrollMetrics);
    }
    const ro = new ResizeObserver(updateTableScrollMetrics);
    ro.observe(wrap);
    if (table) ro.observe(table);
    return () => ro.disconnect();
  }, [updateTableScrollMetrics, paginatedResults.length, isSearching, denseMode]);

  function handleTopScroll() {
    const top = topScrollRef.current;
    const wrap = tableWrapRef.current;
    if (!top || !wrap) return;
    if (syncingScrollSourceRef.current === "bottom") return;
    syncingScrollSourceRef.current = "top";
    wrap.scrollLeft = top.scrollLeft;
    setTableScrollMetrics((prev) =>
      prev.scrollLeft === top.scrollLeft ? prev : { ...prev, scrollLeft: top.scrollLeft },
    );
    window.requestAnimationFrame(() => {
      if (syncingScrollSourceRef.current === "top") {
        syncingScrollSourceRef.current = null;
      }
    });
  }

  function handleBottomScroll() {
    const top = topScrollRef.current;
    const wrap = tableWrapRef.current;
    if (!wrap) return;
    if (syncingScrollSourceRef.current === "top") return;
    syncingScrollSourceRef.current = "bottom";
    if (top && Math.abs(top.scrollLeft - wrap.scrollLeft) > 1) {
      top.scrollLeft = wrap.scrollLeft;
    }
    setTableScrollMetrics((prev) =>
      prev.scrollLeft === wrap.scrollLeft ? prev : { ...prev, scrollLeft: wrap.scrollLeft },
    );
    window.requestAnimationFrame(() => {
      if (syncingScrollSourceRef.current === "bottom") {
        syncingScrollSourceRef.current = null;
      }
    });
  }

  function scrollTableBy(delta: number) {
    const wrap = tableWrapRef.current;
    if (!wrap) return;
    wrap.scrollBy({ left: delta, behavior: "smooth" });
  }

  const appliedFilters: { label: string; clear: () => void }[] = [];
  if (filters.query.trim())
    appliedFilters.push({
      label: `Search: ${filters.query.trim()}`,
      clear: () => {
        setSearchInput("");
        const nextFilters = { ...filters, query: "" };
        setFilters(nextFilters);
        window.history.replaceState(null, "", buildDiscoverBrowserUrl(nextFilters));
        void executeBrowseFeed(nextFilters);
      },
    });
  if (filters.platform !== initialFilters.platform)
    appliedFilters.push({
      label: filters.platform,
      clear: () => update("platform", initialFilters.platform),
    });
  if (filters.category !== initialFilters.category)
    appliedFilters.push({
      label: filters.category,
      clear: () => update("category", initialFilters.category),
    });
  if (filters.language !== initialFilters.language)
    appliedFilters.push({
      label: `Language: ${filters.language}`,
      clear: () => update("language", initialFilters.language),
    });
  if (filters.country)
    appliedFilters.push({ label: `Country: ${filters.country}`, clear: () => update("country", "") });
  if (filters.minFollowers)
    appliedFilters.push({
      label: `Followers ≥ ${formatNumber(Number(filters.minFollowers))}`,
      clear: () => update("minFollowers", ""),
    });
  if (filters.maxFollowers)
    appliedFilters.push({
      label: `Followers ≤ ${formatNumber(Number(filters.maxFollowers))}`,
      clear: () => update("maxFollowers", ""),
    });
  if (filters.minLive)
    appliedFilters.push({
      label: `Avg. Viewers ≥ ${formatNumber(Number(filters.minLive))}`,
      clear: () => update("minLive", ""),
    });
  if (filters.maxLive)
    appliedFilters.push({
      label: `Avg. Viewers ≤ ${formatNumber(Number(filters.maxLive))}`,
      clear: () => update("maxLive", ""),
    });
  if (filters.minViews)
    appliedFilters.push({
      label: `Avg. Views ≥ ${formatNumber(Number(filters.minViews))}`,
      clear: () => update("minViews", ""),
    });
  if (filters.maxViews)
    appliedFilters.push({
      label: `Avg. Views ≤ ${formatNumber(Number(filters.maxViews))}`,
      clear: () => update("maxViews", ""),
    });
  if (filters.hasContact)
    appliedFilters.push({
      label: "Public Email Available",
      clear: () => update("hasContact", false),
    });

  function openCreatorProfile(creator: Creator, account: PlatformAccount) {
    if (liveSearchResults !== null) {
      saveDiscoverSession({
        searchInput,
        filters,
        sort,
        currentPage,
        liveSearchResults,
        isBrowseFeed,
        connectorStatuses,
        searchProvenance,
        providerSummary,
        scrollY: typeof window !== "undefined" ? window.scrollY : 0,
      });
    }
    router.push(
      `/creators/${creator.id}?platform=${encodeURIComponent(
        account.platform,
      )}&handle=${encodeURIComponent(account.handle)}`,
    );
  }

  function toggleSaveCreator(creatorId: string) {
    if (!hydrated) return;
    if (isGuest) {
      showToast("Sign in required: Guest preview sessions cannot save creators to CRM shortlists.", "error");
      return;
    }
    const targetList = lists[0] || { id: createList("Priority Shortlist") };
    if (targetList.creatorIds.includes(creatorId)) {
      removeCreator(targetList.id, creatorId);
    } else {
      addCreator(targetList.id, creatorId);
      // Also ensure creator is saved in workspace state if it came from live search
      const searched = liveSearchResults?.find((c) => c.id === creatorId);
      if (searched) {
        addCustomCreator(searched);
      }
    }
  }

  function exportResults() {
    const headers = [
      "Creator",
      "Platform",
      "Handle",
      "Profile URL",
      "Category",
      "Language",
      "Country",
      "Followers / Subscribers",
      "Follower Unit",
      "Average Live Viewers",
      "Average Video Views",
      "Recent Activity",
      "Public Business Email",
      "Contact Source URL",
      "Data Source",
      "Fetched Timestamp",
    ];

    const lines = results.map(({ creator, account }) => [
      creator.name,
      account.platform,
      account.handle,
      account.profileUrl,
      creator.category ?? "General",
      creator.language ?? "Unknown",
      creator.creatorCountry ?? "Global",
      currentFollowers(account),
      account.platform === "YouTube" ? "subscribers" : "followers",
      reachMetricName(account) === "avg_live_viewers" ? currentReach(account) : "",
      reachMetricName(account) === "avg_video_views" ? currentReach(account) : "",
      account.activity ?? "Active",
      creator.businessContact?.email ?? "",
      creator.businessContact?.sourceUrl ?? "",
      sanitizePublicSourceLabel(account.platform, account.snapshots[0]?.source),
      account.snapshots[0]?.collectedAt || "",
    ]);

    const csv = [headers, ...lines].map((row) => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `getviral-creators-${filters.platform.toLowerCase().replace(/\s+/g, "-")}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Exported creators CSV successfully!", "success");
  }

  // Exact Handle Lookup Modal handler
  async function handleLiveLookup(e: React.FormEvent) {
    e.preventDefault();
    if (!importHandle.trim()) return;
    if (!hasAvailableQuota()) return;
    setImportLoading(true);
    setImportError("");
    setImportResult(null);

    try {
      const res = await fetch(
        `/api/lookup?mode=discover&platform=${encodeURIComponent(importPlatform)}&handle=${encodeURIComponent(
          importHandle.trim(),
        )}`,
      );
      const data = await res.json();
      if (data?.subscription) {
        syncServerQuota(data.subscription);
      }
      if (res.status === 429 || data?.quotaExhausted) {
        setPricingModalOpen(true);
        throw new Error(data?.error || "Search quota exhausted (0 searches remaining).");
      }
      if (!res.ok || !data.success) {
        throw new Error(data.error || `Failed to look up channel on ${importPlatform}.`);
      }

      const pCreator = data.creator;
      const detectedCountry =
        pCreator.country ||
        detectCreatorCountry(pCreator.handle, pCreator.name || pCreator.displayName, pCreator.bio) ||
        null;

      const detectedLanguage = pCreator.language ?? null;
      const parsedFollowers =
        pCreator.followers !== null && pCreator.followers !== undefined
          ? Number(pCreator.followers)
          : null;
      const parsedReach =
        pCreator.reach !== null && pCreator.reach !== undefined
          ? Number(pCreator.reach)
          : null;

      setImportResult({
        id: pCreator.id || `creator-${importPlatform.toLowerCase()}-${Date.now()}`,
        name: pCreator.name || pCreator.displayName || pCreator.handle,
        category: pCreator.category || "General",
        language: detectedLanguage,
        creatorCountry: detectedCountry,
        bio: pCreator.bio || `Content creator on ${importPlatform}.`,
        avatar: pCreator.avatarUrl || "",
        accounts: [
          {
            id: `acc-${Date.now()}`,
            platform: importPlatform,
            handle: pCreator.handle,
            profileUrl: pCreator.profileUrl,
            activity: pCreator.isLiveStream ? "Live Now" : "Active",
            snapshots: [
              ...(parsedFollowers !== null && !Number.isNaN(parsedFollowers)
                ? [
                    {
                      id: `snap-${Date.now()}-1`,
                      metricName: "followers",
                      value: parsedFollowers,
                      unit: "count" as const,
                      collectedAt: data.fetchedAt || new Date().toISOString(),
                      windowStart: null,
                      windowEnd: null,
                      periodLabel: "Point-in-time",
                      sampleSize: null,
                      source: sanitizePublicSourceLabel(importPlatform, data.source),
                      status: "public" as const,
                    },
                  ]
                : []),
              ...(parsedReach !== null && !Number.isNaN(parsedReach)
                ? [
                    {
                      id: `snap-${Date.now()}-2`,
                      metricName:
                        importPlatform === "Twitch" || importPlatform === "Kick"
                          ? "avg_live_viewers"
                          : "avg_video_views",
                      value: parsedReach,
                      unit: (importPlatform === "Twitch" || importPlatform === "Kick"
                        ? "count"
                        : "views") as "count" | "views",
                      collectedAt: data.fetchedAt || new Date().toISOString(),
                      windowStart: null,
                      windowEnd: null,
                      periodLabel:
                        importPlatform === "Twitch" || importPlatform === "Kick"
                          ? pCreator.isLiveStream
                            ? "Current live stream"
                            : "Channel snapshot"
                          : "Channel lifetime average (total views ÷ videos)",
                      sampleSize: null,
                      source: sanitizePublicSourceLabel(importPlatform, data.source),
                      status: "public" as const,
                    },
                  ]
                : []),
            ],
          },
        ],
        audienceInsights: [],
        businessContact: pCreator.businessContact || null,
      });
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "Failed to look up channel.");
    } finally {
      setImportLoading(false);
    }
  }

  function handleConfirmImport() {
    if (!importResult) return;
    if (isGuest) {
      showToast("Sign in required: Guest preview sessions cannot save creators to workspace.", "error");
      return;
    }
    const finalCountry = importResult.creatorCountry || null;
    const newCreator: Creator = {
      id: importResult.id || `creator-${Date.now()}`,
      name: importResult.name || "New Creator",
      category: importResult.category || "General",
      language: importResult.language ?? null,
      creatorCountry: finalCountry,
      creatorCountrySource: "Public Channel Profile",
      bio: importResult.bio || "",
      avatar: importResult.avatar || "",
      accounts: importResult.accounts || [],
      audienceInsights: [],
      businessContact: importResult.businessContact || null,
    };
    addCustomCreator(newCreator);
    setImportModalOpen(false);
    setImportResult(null);
    setImportHandle("");
  }

  const categories = [
    ...new Set([
      ...BASELINE_CATEGORIES,
      ...activeDataset.map((creator) => creator.category).filter((value): value is string => !!value),
    ]),
  ].sort();
  const languages = [
    ...new Set([
      ...BASELINE_LANGUAGES,
      ...activeDataset.map((creator) => creator.language).filter((value): value is string => !!value),
    ]),
  ].sort();
  const savedAccountIds = new Set(lists.flatMap((list) => list.creatorIds));
  const isQuotaExhausted = subscription.totalQuota !== -1 && subscription.searchesRemaining <= 0;

  return (
    <>
      {/* Page Heading */}
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <Sparkles size={12} className="inline-icon" /> LIVE CREATOR DISCOVERY
          </div>
          <h1>Find creators across live platforms.</h1>
          <p className="page-subtitle">
            {activePlatforms.Twitch
              ? "Search YouTube & Twitch creators by keyword, look up Kick channels by @handle, and inspect live metrics with retrieval timestamps."
              : "Search YouTube creators by keyword or filter, look up Kick channels by @handle, and inspect live metrics with retrieval timestamps."}
          </p>
        </div>
        <div className="page-heading-actions">
          <button
            className="button button-secondary sync-live-button"
            onClick={() => {
              if (isGuest) {
                showToast("Sign in required: Guest preview sessions cannot refresh saved workspace metrics.", "error");
                return;
              }
              void syncAllPlatforms();
            }}
            disabled={isGuest || isSyncing}
            title={
              isGuest
                ? "Sign in to refresh saved creator metrics"
                : "Refresh live metrics for your saved creators"
            }
            type="button"
            style={isGuest ? { opacity: 0.65, cursor: "not-allowed" } : undefined}
          >
            <RefreshCw size={14} className={isSyncing ? "spin-icon" : ""} />
            <span>{isSyncing ? "Refreshing…" : "Refresh Saved"}</span>
          </button>
          <button
            className="button button-primary"
            onClick={() => setImportModalOpen(true)}
            type="button"
          >
            <UserPlus size={14} /> Direct Handle Lookup
          </button>
          <button
            className="button button-secondary"
            onClick={exportResults}
            disabled={!results.length}
            type="button"
          >
            <Download size={14} /> Export CSV ({results.length})
          </button>
        </div>
      </div>

      {storageError && (
        <div className="storage-error" role="alert">
          {storageError}
        </div>
      )}

      {/* Discovery Controls */}
      <div className="discovery-controls">
        <form
          className="search-field discovery-search"
          onSubmit={(e) => {
            e.preventDefault();
            discoverHints.setOpen(false);
            void executeSearch();
          }}
        >
          <Search size={16} />
          <input
            type="text"
            aria-label="Search creators"
            autoComplete="off"
            spellCheck={false}
            placeholder="Search live creators by name, topic, channel handle, or niche..."
            value={searchInput}
            onFocus={() => discoverHints.setOpen(true)}
            onChange={(e) => {
              setSearchInput(e.target.value);
              discoverHints.setOpen(true);
            }}
            onKeyDown={(e) => {
              if (!discoverHints.isOpen || discoverHints.hints.length === 0) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                discoverHints.setActiveIndex((prev) => (prev + 1) % discoverHints.hints.length);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                discoverHints.setActiveIndex((prev) =>
                  prev <= 0 ? discoverHints.hints.length - 1 : prev - 1,
                );
              } else if (e.key === "Escape") {
                discoverHints.setOpen(false);
              } else if (
                e.key === "Enter" &&
                discoverHints.activeIndex >= 0 &&
                discoverHints.hints[discoverHints.activeIndex]
              ) {
                e.preventDefault();
                const chosen = discoverHints.hints[discoverHints.activeIndex];
                discoverHints.setOpen(false);
                setSearchInput(chosen);
                void executeSearch(chosen);
              }
            }}
          />
          {searchInput && (
            <button
              className="clear-search"
              onClick={() => {
                discoverHints.setOpen(false);
                setSearchInput("");
                const cleared = { ...filters, query: "" };
                setFilters(cleared);
                window.history.replaceState(null, "", buildDiscoverBrowserUrl(cleared));
                void executeBrowseFeed(cleared);
              }}
              aria-label="Clear search"
              type="button"
            >
              <X size={14} />
            </button>
          )}

          <button
            type="submit"
            className="search-submit-btn"
            disabled={isSearching || isQuotaExhausted}
            title={
              isQuotaExhausted
                ? "Search quota exhausted — sign in or upgrade plan"
                : "Search creators across active platforms"
            }
          >
            {isSearching ? <RefreshCw size={13} className="spin-icon" /> : <Search size={13} />}
            <span>{isSearching ? "Searching…" : isQuotaExhausted ? "Limit Reached" : "Search"}</span>
          </button>

          {/* Search Quota Pill */}
          <button
            type="button"
            className="search-quota-pill"
            onClick={() => setPricingModalOpen(true)}
            title="Click to view subscription tiers & upgrade search quota"
            aria-label="Search Quota remaining"
          >
            <Zap size={12} className="text-amber" />
            <span>
              {subscription.totalQuota === -1
                ? "Unlimited"
                : isGuest
                  ? `Guest Preview: ${subscription.searchesRemaining} / ${subscription.totalQuota}`
                  : `${subscription.searchesRemaining} / ${subscription.totalQuota} searches`}
            </span>
          </button>

          <SearchHintsDropdown
            query={searchInput}
            hints={discoverHints.hints}
            isOpen={discoverHints.isOpen}
            activeIndex={discoverHints.activeIndex}
            onClose={() => discoverHints.setOpen(false)}
            onSelect={(hint) => {
              discoverHints.setOpen(false);
              setSearchInput(hint);
              void executeSearch(hint);
            }}
          />
        </form>

        <label className="platform-select-wrap">
          <span>Platform</span>
          <select
            className="filter-select"
            aria-label="Filter by platform"
            value={filters.platform}
            onChange={(e) => update("platform", e.target.value)}
          >
            {platformsList.map((platform) => (
              <option key={platform}>{platform}</option>
            ))}
          </select>
        </label>

        <button
          className="button button-secondary mobile-filter-toggle"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((open) => !open)}
          type="button"
        >
          <SlidersHorizontal size={15} />
          Filters
          {appliedFilters.length > 0 && <span className="filter-count">{appliedFilters.length}</span>}
        </button>
      </div>

      {/* Zero-Quota Exhaustion Notice Banner */}
      {isQuotaExhausted && (
        <div className="quota-limit-banner" role="status">
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Lock size={14} style={{ flexShrink: 0 }} />
            <span>
              {isGuest
                ? "Guest preview limit reached (0 of 5 searches remaining). Sign in with a free account to unlock 50 monthly searches."
                : "Monthly search quota exhausted (0 searches remaining). Upgrade your plan to continue running live queries."}
            </span>
          </span>
          <div className="quota-limit-actions">
            {isGuest && (
              <Link href="/auth" className="button button-primary button-sm">
                Sign In Free (50 Searches)
              </Link>
            )}
            <button
              type="button"
              className="button button-secondary button-sm"
              onClick={() => setPricingModalOpen(true)}
            >
              View Plans
            </button>
          </div>
        </div>
      )}

      {/* Applied Filters Chips */}
      {appliedFilters.length > 0 && (
        <div className="applied-filters" aria-label="Applied filters">
          <span className="applied-filters-label">Active:</span>
          {appliedFilters.map((filter) => (
            <button
              key={filter.label}
              className="filter-chip"
              onClick={filter.clear}
              type="button"
            >
              {filter.label}
              <X size={12} />
            </button>
          ))}
          <button
            className="clear-all-filters"
            onClick={resetAllFiltersAndBrowse}
            type="button"
          >
            Reset all
          </button>
        </div>
      )}

      {/* Layout */}
      <div className="filters-layout">
        <aside className={`card filter-card ${filtersOpen ? "filters-open" : ""}`}>
          <div className="filter-head">
            <strong>
              <SlidersHorizontal size={13} style={{ verticalAlign: "-2px", marginRight: 6 }} />
              Filters
            </strong>
            <button onClick={resetAllFiltersAndBrowse} type="button">
              Clear all
            </button>
          </div>

          <div className="filter-groups">
            <FilterGroup label="Category">
              <select
                className="filter-select"
                aria-label="Filter by category"
                value={filters.category}
                onChange={(e) => update("category", e.target.value)}
              >
                <option>All categories</option>
                {categories.map((category) => (
                  <option key={category}>{category}</option>
                ))}
              </select>
              <span className="filter-hint">
                Live-queries matching channels on selection (or filters active search results).
              </span>
            </FilterGroup>

            <FilterGroup label="Creator Country">
              <select
                className="filter-select"
                aria-label="Filter by creator country"
                value={filters.country}
                onChange={(e) => update("country", e.target.value)}
              >
                <option value="">All countries</option>
                {COMMON_COUNTRIES.map((c) => (
                  <option key={c} value={c}>
                    {getCountryFlag(c)} {c}
                  </option>
                ))}
              </select>
            </FilterGroup>

            <FilterGroup label="Followers / Subscribers">
              <span className="filter-hint">Minimum & maximum audience size</span>
              <div className="range-inputs">
                <input
                  aria-label="Minimum followers"
                  type="number"
                  min="0"
                  className="filter-input"
                  value={filters.minFollowers}
                  onChange={(e) => update("minFollowers", e.target.value)}
                  placeholder="Min"
                />
                <input
                  aria-label="Maximum followers"
                  type="number"
                  min="0"
                  className="filter-input"
                  value={filters.maxFollowers}
                  onChange={(e) => update("maxFollowers", e.target.value)}
                  placeholder="Max"
                />
              </div>
              <div className="slider-presets" style={{ marginTop: 6 }}>
                {[
                  { label: "All", min: "", max: "" },
                  { label: "≤ 50K", min: "", max: "50000" },
                  { label: "≤ 100K", min: "", max: "100000" },
                  { label: "≤ 500K", min: "", max: "500000" },
                  { label: "1M+", min: "1000000", max: "" },
                ].map((preset) => {
                  const isActive =
                    filters.minFollowers === preset.min && filters.maxFollowers === preset.max;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      className={`slider-preset-pill ${isActive ? "active" : ""}`}
                      onClick={() => applyRangePreset("minFollowers", "maxFollowers", preset.min, preset.max)}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </FilterGroup>

            <FilterGroup label="Average Concurrent Viewers">
              <span className="filter-hint">Any custom min &amp; max (Twitch &amp; Kick live average)</span>
              <div className="range-inputs">
                <input
                  aria-label="Minimum average concurrent viewers"
                  type="number"
                  min="0"
                  className="filter-input"
                  value={filters.minLive}
                  onChange={(e) => update("minLive", e.target.value)}
                  placeholder="Min"
                />
                <input
                  aria-label="Maximum average concurrent viewers"
                  type="number"
                  min="0"
                  className="filter-input"
                  value={filters.maxLive}
                  onChange={(e) => update("maxLive", e.target.value)}
                  placeholder="Max"
                />
              </div>
              <div className="slider-presets" style={{ marginTop: 6 }}>
                {[
                  { label: "All", min: "", max: "" },
                  { label: "≤ 1K", min: "", max: "1000" },
                  { label: "≤ 10K", min: "", max: "10000" },
                  { label: "5K+", min: "5000", max: "" },
                  { label: "15K+", min: "15000", max: "" },
                ].map((preset) => {
                  const isActive =
                    filters.minLive === preset.min && filters.maxLive === preset.max;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      className={`slider-preset-pill ${isActive ? "active" : ""}`}
                      onClick={() => applyRangePreset("minLive", "maxLive", preset.min, preset.max)}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </FilterGroup>

            <FilterGroup label="Average Video Views">
              <span className="filter-hint">Any custom min &amp; max (YouTube views per post)</span>
              <div className="range-inputs">
                <input
                  aria-label="Minimum average video views"
                  type="number"
                  min="0"
                  className="filter-input"
                  value={filters.minViews}
                  onChange={(e) => update("minViews", e.target.value)}
                  placeholder="Min"
                />
                <input
                  aria-label="Maximum average video views"
                  type="number"
                  min="0"
                  className="filter-input"
                  value={filters.maxViews}
                  onChange={(e) => update("maxViews", e.target.value)}
                  placeholder="Max"
                />
              </div>
              <div className="slider-presets" style={{ marginTop: 6 }}>
                {[
                  { label: "All", min: "", max: "" },
                  { label: "≤ 50K", min: "", max: "50000" },
                  { label: "≤ 250K", min: "", max: "250000" },
                  { label: "250K+", min: "250000", max: "" },
                  { label: "1M+", min: "1000000", max: "" },
                ].map((preset) => {
                  const isActive =
                    filters.minViews === preset.min && filters.maxViews === preset.max;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      className={`slider-preset-pill ${isActive ? "active" : ""}`}
                      onClick={() => applyRangePreset("minViews", "maxViews", preset.min, preset.max)}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </FilterGroup>

            <FilterGroup label="Language">
              <select
                className="filter-select"
                aria-label="Filter by language"
                value={filters.language}
                onChange={(e) => update("language", e.target.value)}
              >
                <option>All languages</option>
                {languages.map((language) => (
                  <option key={language}>{language}</option>
                ))}
              </select>
              <span className="filter-hint">
                Live-queries matching channels (including Hindi) or filters current search results.
              </span>
            </FilterGroup>

            {/* Audience Geography Info Box */}
            <div className="audience-info-box">
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 600, color: "var(--accent-dark)", marginBottom: 4 }}>
                <Info size={12} /> Audience Demographics
              </div>
              <p style={{ fontSize: 10, color: "var(--muted)", margin: 0, lineHeight: 1.4 }}>
                Audience geography requires creator-authorized OAuth tokens; public channel directories do not include private audience country metrics.
              </p>
            </div>

            <FilterGroup label="Public Business Email">
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={filters.hasContact}
                  onChange={(e) => update("hasContact", e.target.checked)}
                />
                Public business email only
              </label>
            </FilterGroup>

            <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 6 }}>
              <button
                type="button"
                className="button button-primary button-sm"
                style={{ width: "100%", justifyContent: "center" }}
                disabled={isSearching || (Boolean(filters.query.trim()) && isQuotaExhausted)}
                onClick={() => {
                  if (filters.query.trim()) {
                    void executeSearch(filters.query.trim(), filters);
                  } else {
                    void executeBrowseFeed(filters);
                  }
                }}
              >
                <RefreshCw size={12} className={isSearching ? "spin-icon" : ""} />
                <span>{filters.query.trim() ? "Re-run Live Search" : "Apply Filters"}</span>
              </button>
              <span className="filter-hint" style={{ margin: 0 }}>
                {filters.query.trim()
                  ? "Searches matching channels using your active filters."
                  : "Loads matching live profiles for your active filters (0 search quota)."}
              </span>
            </div>
          </div>
        </aside>

        {/* Results Area */}
        <section>
          <div className="results-toolbar">
            <span className="results-count">
              <strong>{uniqueCreatorCount}</strong> unique {uniqueCreatorCount === 1 ? "creator" : "creators"} · <strong>{results.length}</strong> platform {results.length === 1 ? "account" : "accounts"}
              {liveSearchResults !== null && Object.keys(displayedCountByPlatform).length > 0 && (
                <span style={{ marginLeft: 6, color: "#166534", fontWeight: 600 }}>
                  (
                  {Object.entries(displayedCountByPlatform)
                    .map(([plat, count]) => `${plat}: ${count}`)
                    .join(" · ")}
                  )
                </span>
              )}
              {liveSearchResults === null && savedCreators.length > 0 && (
                <span style={{ marginLeft: 6, color: "#547359" }}>
                  (Saved Creators)
                </span>
              )}
              {totalPages > 1 && (
                <span style={{ marginLeft: 8, color: "var(--text-muted)", fontSize: "12px", fontWeight: 500 }}>
                  · Page {currentPage} of {totalPages}
                </span>
              )}
            </span>
            <div className="results-actions">
              <button
                className="icon-button sync-quick-btn"
                onClick={() => {
                  if (isGuest) {
                    showToast("Sign in required: Guest preview sessions cannot refresh saved workspace metrics.", "error");
                    return;
                  }
                  void syncAllPlatforms();
                }}
                disabled={isGuest || isSyncing}
                title={
                  isGuest
                    ? "Sign in to refresh saved creator metrics"
                    : "Refresh live metrics for your saved creators"
                }
                type="button"
                aria-label="Sync all platform data"
                style={isGuest ? { opacity: 0.65, cursor: "not-allowed" } : undefined}
              >
                <RefreshCw size={13} className={isSyncing ? "spin-icon" : ""} />
              </button>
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
              <label className="sort-label">Sort by</label>
              <select
                className="sort-select"
                aria-label="Sort results"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
              >
                <option value="followers">Followers / Subscribers</option>
                <option value="reach">Platform Reach</option>
                <option value="name">Creator Name</option>
                <option value="platform">Platform</option>
              </select>
            </div>
          </div>

          <div className="card results-card">
            {isSearching ? (
              <div style={{ textAlign: "center", padding: "64px 20px" }}>
                <RefreshCw size={28} className="spin-icon" style={{ color: "var(--accent-primary)", margin: "0 auto 16px" }} />
                <h3 style={{ fontSize: 16, color: "var(--ink)", marginBottom: 6 }}>
                  {filters.query.trim() ? "Searching live creators…" : "Loading creator profiles…"}
                </h3>
                <p style={{ color: "var(--muted)", fontSize: 13, margin: 0 }}>
                  Checking live creator directories and reconciling duplicate channel entries.
                </p>
              </div>
            ) : results.length ? (
              <>
                {/* Desktop Results Table (>= 769px) */}
                <div className="discovery-table-wrap">
                  {tableScrollMetrics.hasOverflow && (
                    <div
                      className="table-top-scroll-sticky"
                      role="region"
                      aria-label="Table horizontal scroll controls"
                    >
                      <div className="table-top-scroll-meta">
                        <span className="table-top-scroll-label">
                          Columns View · Drag bar or click arrows to see all columns
                        </span>
                        <div className="table-top-pan-buttons">
                          <button
                            type="button"
                            className="table-pan-btn"
                            onClick={() => scrollTableBy(-320)}
                            disabled={tableScrollMetrics.scrollLeft <= 2}
                            aria-label="Scroll table columns left"
                          >
                            <ChevronLeft size={14} /> Left
                          </button>
                          <button
                            type="button"
                            className="table-pan-btn"
                            onClick={() => scrollTableBy(320)}
                            disabled={
                              tableScrollMetrics.scrollLeft >=
                              Math.max(
                                0,
                                tableScrollMetrics.scrollWidth - tableScrollMetrics.clientWidth - 2,
                              )
                            }
                            aria-label="Scroll table columns right"
                          >
                            Right <ChevronRight size={14} />
                          </button>
                        </div>
                      </div>
                      <div
                        ref={topScrollRef}
                        className="table-top-scrollbar"
                        onScroll={handleTopScroll}
                        aria-label="Top horizontal table scrollbar"
                      >
                        <div
                          className="table-top-scrollbar-spacer"
                          style={{ width: tableScrollMetrics.scrollWidth }}
                        />
                      </div>
                    </div>
                  )}
                  <div
                    ref={tableWrapRef}
                    className="table-wrap"
                    onScroll={handleBottomScroll}
                  >
                    <table
                      ref={tableElRef}
                      className={`data-table discovery-table ${denseMode ? "enterprise-dense" : ""}`}
                    >
                      <thead>
                        <tr>
                          <th>Creator</th>
                          <th>Platform</th>
                          <th>Content Type</th>
                          <th>Category</th>
                          <th>Country / Lang</th>
                          <th>Channel Age</th>
                          <th>Audience Geo (OAuth)</th>
                          <th>Audience Age (OAuth)</th>
                          <th>Followers / Subs</th>
                          <th>Reach Metric</th>
                          <th>Source & Retrieved</th>
                          <th>Business Email</th>
                          <th aria-label="Save creator">Save</th>
                        </tr>
                      </thead>
                      <tbody>
                        {paginatedResults.map(({ creator, account }) => {
                          const saved = savedAccountIds.has(creator.id);
                          const followers = currentFollowers(account);
                          const reach = currentReach(account);
                          const reachMetric = reachMetricName(account);
                          const reachSnapshot = reachMetric ? latestMetric(account, reachMetric) : undefined;
                          const reachLabel =
                            reachMetric === "avg_live_viewers"
                              ? "Avg. live viewers"
                              : reachMetric === "avg_video_views"
                              ? "Avg. video views"
                              : "Reach unavailable";

                          const isRefreshing = refreshingCreatorId === creator.id;
                          const collectedAt =
                            reachSnapshot?.collectedAt || account.snapshots[0]?.collectedAt || null;
                          const contentTypeLabel =
                            creator.contentType ??
                            (reachMetric === "avg_live_viewers" ? "Live Stream" : "Creator Channel");
                          const channelAge =
                            creator.channelAgeLabel ??
                            formatChannelAgeLabel(creator.channelCreatedAt) ??
                            null;
                          const { topCountry, topDemographic } = getVerifiedAudienceSlices(
                            creator.audienceInsights,
                          );

                          return (
                            <tr
                              key={`${creator.id}:${account.id}`}
                              className="clickable-row"
                              onClick={() => openCreatorProfile(creator, account)}
                              style={{ cursor: "pointer" }}
                            >
                              <td>
                                <div className="creator-cell">
                                  <span className="creator-avatar">
                                    {creator.avatar && creator.avatar.startsWith("http") ? (
                                      <img
                                        src={creator.avatar}
                                        alt={creator.name}
                                        className="avatar-table-img"
                                        referrerPolicy="no-referrer"
                                        onError={(e) => {
                                          e.currentTarget.style.display = "none";
                                        }}
                                      />
                                    ) : null}
                                    <span>{creator.name.slice(0, 2).toUpperCase()}</span>
                                  </span>
                                  <span>
                                    <span className="creator-name">{creator.name}</span>
                                    <span className="creator-handle">{account.handle}</span>
                                  </span>
                                </div>
                              </td>
                              <td>
                                <span
                                  className={`platform-label platform-badge platform-${account.platform.toLowerCase()}`}
                                >
                                  <i
                                    className="platform-dot"
                                    style={{ background: platformColors[account.platform] }}
                                  />
                                  {account.platform}
                                </span>
                              </td>
                              <td>
                                <span className="enterprise-content-pill">{contentTypeLabel}</span>
                              </td>
                              <td>
                                <span className="creator-name">{creator.category ?? "General"}</span>
                              </td>
                              <td>
                                <span>
                                  {getCountryFlag(creator.creatorCountry)} {creator.creatorCountry ?? "Global"}
                                </span>
                                {creator.language && (
                                  <div className="freshness-meta">{creator.language}</div>
                                )}
                              </td>
                              <td className="tabular-nums">
                                {channelAge ? (
                                  <span className="enterprise-age-text">{channelAge}</span>
                                ) : (
                                  <span className="muted">—</span>
                                )}
                              </td>
                              <td>
                                {topCountry ? (
                                  <span
                                    className="enterprise-verified-pill"
                                    title={`Creator-authorized analytics (${topCountry.source})`}
                                  >
                                    <ShieldCheck size={11} />
                                    {getCountryFlag(topCountry.label)} {topCountry.label} ·{" "}
                                    {topCountry.sharePercent}%
                                  </span>
                                ) : (
                                  <div className="enterprise-oauth-stack">
                                    <span>
                                      {getCountryFlag(creator.creatorCountry)}{" "}
                                      {creator.creatorCountry ?? "Global"} origin
                                    </span>
                                    <span
                                      className="enterprise-oauth-pill"
                                      title="Private viewer geography percentages require creator OAuth"
                                    >
                                      <Lock size={9} /> OAuth Req
                                    </span>
                                  </div>
                                )}
                              </td>
                              <td>
                                {topDemographic ? (
                                  <span
                                    className="enterprise-verified-pill"
                                    title={`Creator-authorized demographics (${topDemographic.source})`}
                                  >
                                    <ShieldCheck size={11} />
                                    {topDemographic.label} · {topDemographic.sharePercent}%
                                  </span>
                                ) : (
                                  <span
                                    className="enterprise-oauth-pill"
                                    title="Viewer age and gender breakdown requires creator OAuth"
                                  >
                                    <Lock size={9} /> OAuth Req
                                  </span>
                                )}
                              </td>
                              <td className="tabular-nums">
                                {followers === null ? (
                                  unavailable()
                                ) : (
                                  <div className="enterprise-metric-stack">
                                    <strong>
                                      <CompactMetric
                                        value={followers}
                                        suffix={account.platform === "YouTube" ? "subscribers" : "followers"}
                                      />
                                    </strong>
                                    <div className="enterprise-cell-bar-wrap" aria-hidden="true">
                                      <div
                                        className="enterprise-cell-bar-fill"
                                        style={{
                                          width: `${scalePercentBar(followers, maxFollowersInPage)}%`,
                                        }}
                                      />
                                    </div>
                                    <span className="creator-handle">
                                      {account.platform === "YouTube" ? "subscribers" : "followers"}
                                    </span>
                                  </div>
                                )}
                              </td>
                              <td className="tabular-nums">
                                {reach === null ? (
                                  unavailable()
                                ) : (
                                  <div className="enterprise-metric-stack">
                                    <strong>
                                      <CompactMetric
                                        value={reach}
                                        suffix={reachLabel.toLowerCase()}
                                      />
                                    </strong>
                                    <div className="enterprise-cell-bar-wrap" aria-hidden="true">
                                      <div
                                        className="enterprise-cell-bar-fill is-coral"
                                        style={{
                                          width: `${scalePercentBar(reach, maxReachInPage)}%`,
                                        }}
                                      />
                                    </div>
                                    <span className="creator-handle">
                                      {reachLabel} ·{" "}
                                      {liveSearchResults !== null
                                        ? (reachSnapshot?.periodLabel ?? "Live snapshot")
                                        : `Saved (${formatCollectedTimestamp(reachSnapshot?.collectedAt)})`}
                                    </span>
                                  </div>
                                )}
                              </td>
                              <td>
                                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                                  <span style={{ fontSize: 10, color: liveSearchResults !== null ? "#166534" : "#475569", fontWeight: 600 }}>
                                    {liveSearchResults !== null
                                      ? sanitizePublicSourceLabel(account.platform, account.snapshots[0]?.source)
                                      : "Saved Workspace"}
                                  </span>
                                  {collectedAt && (
                                    <small style={{ fontSize: 9, color: "var(--muted, #64748b)" }}>
                                      Retrieved: {formatCollectedTimestamp(collectedAt)}
                                    </small>
                                  )}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void refreshCreatorLive(account.platform, account.handle, creator.id);
                                    }}
                                    disabled={isRefreshing}
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      gap: 3,
                                      fontSize: 9,
                                      padding: "2px 5px",
                                      borderRadius: 4,
                                      border: "1px solid rgba(80, 140, 80, 0.2)",
                                      background: "rgba(255, 255, 255, 0.6)",
                                      color: "#285d38",
                                      cursor: "pointer",
                                      width: "fit-content",
                                    }}
                                    title="Refresh channel metrics now"
                                  >
                                    <RefreshCw size={9} className={isRefreshing ? "spin-icon" : ""} />
                                    <span>{isRefreshing ? "Refreshing…" : "Refresh"}</span>
                                  </button>
                                </div>
                              </td>
                              <td>
                                {creator.businessContact?.email ? (
                                  <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                                    <a
                                      href={`mailto:${creator.businessContact.email}`}
                                      onClick={(e) => e.stopPropagation()}
                                      title={`Public listing source: ${creator.businessContact.sourceUrl || "Public channel listing"}`}
                                      className="contact-badge"
                                    >
                                      {creator.businessContact.email}
                                    </a>
                                    <small style={{ fontSize: 9, color: "var(--muted, #64748b)" }}>
                                      Source: {creator.businessContact.sourceUrl || "Public Channel About Page"}
                                    </small>
                                  </div>
                                ) : (
                                  <span className="contact-missing">Unavailable</span>
                                )}
                              </td>
                              <td>
                                <button
                                  className={`save-button ${saved ? "saved" : ""}`}
                                  disabled={isGuest}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (isGuest) {
                                      showToast("Sign in required: Guest preview sessions cannot save creators to CRM shortlists.", "error");
                                      return;
                                    }
                                    toggleSaveCreator(creator.id);
                                  }}
                                  title={
                                    isGuest
                                      ? "Sign in required to save creators to CRM shortlists"
                                      : saved
                                      ? "Remove from shortlist"
                                      : "Save to shortlist"
                                  }
                                  aria-label={
                                    isGuest
                                      ? "Sign in to save creator"
                                      : saved
                                      ? `Saved ${creator.name}`
                                      : `Save ${creator.name}`
                                  }
                                  style={isGuest ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                                  type="button"
                                >
                                  <Bookmark size={15} fill={saved ? "currentColor" : "none"} />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Mobile Results Cards View (< 769px) */}
                <div className="discovery-mobile-cards">
                  {paginatedResults.map(({ creator, account }) => {
                    const saved = savedAccountIds.has(creator.id);
                    const followers = currentFollowers(account);
                    const reach = currentReach(account);
                    const reachMetric = reachMetricName(account);
                    const reachSnapshot = reachMetric ? latestMetric(account, reachMetric) : undefined;
                    const isRefreshing = refreshingCreatorId === creator.id;

                    return (
                      <div key={`m-${creator.id}:${account.id}`} className="creator-mobile-card">
                        <div className="mobile-card-header">
                          <div
                            className="creator-cell"
                            onClick={() => openCreatorProfile(creator, account)}
                            style={{ cursor: "pointer" }}
                          >
                            <span className="creator-avatar">
                              {creator.avatar && creator.avatar.startsWith("http") ? (
                                <img
                                  src={creator.avatar}
                                  alt={creator.name}
                                  className="avatar-table-img"
                                  referrerPolicy="no-referrer"
                                  onError={(e) => {
                                    e.currentTarget.style.display = "none";
                                  }}
                                />
                              ) : null}
                              <span>{creator.name.slice(0, 2).toUpperCase()}</span>
                            </span>
                            <div>
                              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                <strong className="creator-name">{creator.name}</strong>
                                {creator.creatorCountry && (
                                  <span style={{ fontSize: 11 }}>
                                    {getCountryFlag(creator.creatorCountry)}
                                  </span>
                                )}
                              </div>
                              <span className="creator-handle">{account.handle}</span>
                            </div>
                          </div>

                          <button
                            className={`save-button ${saved ? "saved" : ""}`}
                            disabled={isGuest}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isGuest) {
                                showToast("Sign in required: Guest preview sessions cannot save creators to CRM shortlists.", "error");
                                return;
                              }
                              toggleSaveCreator(creator.id);
                            }}
                            type="button"
                            title={
                              isGuest
                                ? "Sign in required to save creators to CRM shortlists"
                                : saved
                                ? "Remove from shortlist"
                                : "Save to shortlist"
                            }
                            aria-label={
                              isGuest
                                ? "Sign in to save creator"
                                : saved
                                ? `Remove ${creator.name}`
                                : `Save ${creator.name}`
                            }
                            style={isGuest ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                          >
                            <Bookmark size={15} fill={saved ? "currentColor" : "none"} />
                          </button>
                        </div>

                        <div className="mobile-card-meta">
                          <span
                            className={`platform-label platform-badge platform-${account.platform.toLowerCase()}`}
                          >
                            <i
                              className="platform-dot"
                              style={{ background: platformColors[account.platform] }}
                            />
                            {account.platform}
                          </span>
                          <span className="enterprise-content-pill">
                            {creator.contentType ??
                              (reachMetric === "avg_live_viewers" ? "Live Stream" : "Channel")}
                          </span>
                          <span className="category-pill" style={{ fontSize: 10, padding: "2px 6px", borderRadius: 4, background: "rgba(80,140,80,0.1)", color: "#1d472b" }}>
                            {creator.category ?? "General"}
                          </span>
                          {(creator.channelAgeLabel || creator.channelCreatedAt) && (
                            <span className="activity-pill" style={{ fontSize: 10, padding: "2px 6px", borderRadius: 4, background: "rgba(80,140,80,0.08)", color: "#285d38", fontWeight: 600 }}>
                              {creator.channelAgeLabel ?? formatChannelAgeLabel(creator.channelCreatedAt)}
                            </span>
                          )}
                        </div>

                        <div className="mobile-card-metrics-grid">
                          <div className="mobile-metric-item">
                            <span className="mobile-metric-label">Followers / Subs</span>
                            <strong className="mobile-metric-value tabular-nums">
                              {followers !== null ? (
                                <>
                                  <CompactMetric
                                    value={followers}
                                    suffix={account.platform === "YouTube" ? "subscribers" : "followers"}
                                  />{" "}
                                  {account.platform === "YouTube" ? "subs" : "followers"}
                                </>
                              ) : (
                                "Unavailable"
                              )}
                            </strong>
                          </div>
                          <div className="mobile-metric-item">
                            <span className="mobile-metric-label">
                              {reachMetric === "avg_live_viewers" ? "Avg. Live Viewers" : "Avg. Video Views"}
                            </span>
                            <strong className="mobile-metric-value tabular-nums">
                              {reach !== null ? (
                                <CompactMetric
                                  value={reach}
                                  suffix={reachMetric === "avg_live_viewers" ? "avg live viewers" : "avg video views"}
                                />
                              ) : (
                                "Unavailable"
                              )}
                            </strong>
                          </div>
                          {(() => {
                            const { topCountry, topDemographic } = getVerifiedAudienceSlices(
                              creator.audienceInsights,
                            );
                            return (
                              <>
                                <div className="mobile-metric-item">
                                  <span className="mobile-metric-label">Audience Geo</span>
                                  <strong className="mobile-metric-value">
                                    {topCountry
                                      ? `${getCountryFlag(topCountry.label)} ${topCountry.label} · ${topCountry.sharePercent}%`
                                      : `${getCountryFlag(creator.creatorCountry)} ${creator.creatorCountry ?? "Global"} · OAuth Req`}
                                  </strong>
                                </div>
                                <div className="mobile-metric-item">
                                  <span className="mobile-metric-label">Audience Age</span>
                                  <strong className="mobile-metric-value">
                                    {topDemographic
                                      ? `${topDemographic.label} · ${topDemographic.sharePercent}%`
                                      : "Requires OAuth"}
                                  </strong>
                                </div>
                              </>
                            );
                          })()}
                        </div>

                        <div className="mobile-card-provenance">
                          <div className="provenance-row">
                            <span className="provenance-label">Data Source:</span>
                            <span className="provenance-val">
                              {liveSearchResults !== null
                                ? `${sanitizePublicSourceLabel(account.platform, reachSnapshot?.source || account.snapshots[0]?.source)} (Retrieved: ${formatCollectedTimestamp(reachSnapshot?.collectedAt || account.snapshots[0]?.collectedAt)})`
                                : `Saved Workspace (Retrieved: ${formatCollectedTimestamp(account.snapshots[0]?.collectedAt)})`}
                            </span>
                          </div>
                          <div className="provenance-row">
                            <span className="provenance-label">Public Email:</span>
                            <span className="provenance-val">
                              {creator.businessContact?.email ? (
                                <span>
                                  <a href={`mailto:${creator.businessContact.email}`} className="email-link">
                                    {creator.businessContact.email}
                                  </a>
                                  <small style={{ display: "block", color: "var(--muted)", fontSize: 9 }}>
                                    Source: {creator.businessContact.sourceUrl || "Channel About Page"}
                                  </small>
                                </span>
                              ) : (
                                <span className="text-muted">Unavailable</span>
                              )}
                            </span>
                          </div>
                        </div>

                        <div className="mobile-card-actions">
                          <button
                            className="button button-secondary button-sm"
                            onClick={() => openCreatorProfile(creator, account)}
                            type="button"
                          >
                            View Profile
                          </button>
                          <button
                            className="button button-secondary button-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              void refreshCreatorLive(account.platform, account.handle, creator.id);
                            }}
                            disabled={isRefreshing}
                            type="button"
                          >
                            <RefreshCw size={11} className={isRefreshing ? "spin-icon" : ""} />
                            <span>{isRefreshing ? "Refreshing…" : "Refresh Live"}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Pagination Controls */}
                {totalPages > 1 && (
                  <div className="pagination-bar">
                    <div className="pagination-info">
                      Showing {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, results.length)} of {results.length} creators
                    </div>
                    <div className="pagination-actions">
                      <button
                        className="button button-secondary button-sm"
                        disabled={currentPage === 1}
                        onClick={() => {
                          setCurrentPage((p) => Math.max(1, p - 1));
                          window.scrollTo({ top: 220, behavior: "smooth" });
                        }}
                        type="button"
                      >
                        Previous
                      </button>
                      <span className="page-indicator">
                        Page <strong>{currentPage}</strong> of <strong>{totalPages}</strong>
                      </span>
                      <button
                        className="button button-secondary button-sm"
                        disabled={currentPage === totalPages}
                        onClick={() => {
                          setCurrentPage((p) => Math.min(totalPages, p + 1));
                          window.scrollTo({ top: 220, behavior: "smooth" });
                        }}
                        type="button"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              /* Empty Search State */
              <div className="empty-state" style={{ padding: "48px 24px" }}>
                <span className="empty-icon">
                  {isQuotaExhausted && filters.query ? <Lock size={24} /> : <UserRoundSearch size={24} />}
                </span>
                <strong style={{ fontSize: 16, marginTop: 12 }}>
                  {isQuotaExhausted && filters.query
                    ? isGuest
                      ? "Guest Preview Limit Reached (0 / 5)"
                      : "Monthly Search Quota Reached"
                    : filters.query
                      ? `No creators found for "${filters.query}"`
                      : appliedFilters.length > 0
                        ? "No creators match your current filters"
                        : "Discover Creators Across Live Platforms"}
                </strong>
                <p style={{ maxWidth: 480, margin: "8px auto 20px" }}>
                  {isQuotaExhausted && filters.query
                    ? isGuest
                      ? `You have used all 5 preview searches before querying "${filters.query}". Sign in free to unlock 50 monthly creator searches.`
                      : `Your monthly search quota is exhausted (0 remaining), so "${filters.query}" could not run live. Upgrade your plan to continue.`
                    : filters.query || appliedFilters.length > 0
                      ? getEmptyFilterGuidance(filters, providerSummary)
                      : activePlatforms.Twitch
                        ? "Search YouTube & Twitch by keyword, look up Kick creators by exact @handle, or select a category, language, or follower size filter to browse live creator profiles."
                        : "Search YouTube by keyword, look up Kick creators by exact @handle, or select a category, language, or follower size filter to browse live creator profiles."}
                </p>

                {!isQuotaExhausted && filters.query.trim() && (
                  <div style={{ display: "flex", justifyContent: "center", gap: 10, flexWrap: "wrap", marginBottom: 16 }}>
                    <button
                      type="button"
                      className="button button-primary button-sm"
                      onClick={() => void executeSearch(filters.query.trim(), filters)}
                    >
                      <RefreshCw size={13} /> Search Live with Current Filters
                    </button>
                  </div>
                )}

                {isQuotaExhausted && filters.query && (
                  <div style={{ display: "flex", justifyContent: "center", gap: 10, flexWrap: "wrap", marginBottom: 16 }}>
                    {isGuest && (
                      <Link href="/auth" className="button button-primary button-sm">
                        Sign In Free (50 Searches)
                      </Link>
                    )}
                    <button
                      type="button"
                      className="button button-secondary button-sm"
                      onClick={() => setPricingModalOpen(true)}
                    >
                      View Plans
                    </button>
                  </div>
                )}

                {/* Quick suggestions separated by Kick @handle vs Keyword */}
                <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap", marginBottom: 20 }}>
                  {[
                    { term: "@adinross", hint: "Kick @handle" },
                    { term: "@xqc", hint: "Kick @handle" },
                    { term: "Gaming streamers", hint: "Keyword" },
                    { term: "Tech reviews", hint: "Keyword" },
                    { term: "Kai Cenat", hint: "Keyword" },
                  ].map((item) => (
                    <button
                      key={item.term}
                      className="button button-secondary button-sm"
                      disabled={isQuotaExhausted || isSearching}
                      onClick={() => {
                        setSearchInput(item.term);
                        void executeSearch(item.term);
                      }}
                      type="button"
                      title={
                        isQuotaExhausted
                          ? "Search quota exhausted — sign in or view plans"
                          : item.hint
                      }
                    >
                      <Search size={12} /> {item.term}
                      <span style={{ fontSize: 10, color: "var(--muted)", fontWeight: 500 }}>· {item.hint}</span>
                    </button>
                  ))}
                </div>

                <div style={{ display: "flex", justifyContent: "center", gap: 10, flexWrap: "wrap" }}>
                  {appliedFilters.length > 0 && !(isQuotaExhausted && filters.query) && (
                    <button
                      className="button button-primary button-sm"
                      onClick={() => {
                        if (filters.query.trim()) {
                          void executeSearch(filters.query.trim(), filters);
                        } else {
                          void executeBrowseFeed(filters);
                        }
                      }}
                      type="button"
                    >
                      <RefreshCw size={13} />{" "}
                      {filters.query.trim() ? "Re-run Live Search" : "Apply Active Filters"}
                    </button>
                  )}
                  <button
                    className="button button-primary button-sm"
                    onClick={() => setImportModalOpen(true)}
                    type="button"
                  >
                    <UserPlus size={13} /> Direct Handle Lookup
                  </button>
                  {(filters.query || appliedFilters.length > 0) && (
                    <button
                      className="button button-secondary button-sm"
                      onClick={resetAllFiltersAndBrowse}
                      type="button"
                    >
                      Reset Filters
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Direct Handle Lookup via Live API Modal */}
      {importModalOpen && (
        <div
          className="modal-backdrop"
          onClick={() => setImportModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="direct-lookup-dialog-title"
        >
          <div
            ref={importDialogRef}
            tabIndex={-1}
            className="import-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div className="modal-title-wrap">
                <UserPlus size={18} className="modal-icon-green" />
                <h3 id="direct-lookup-dialog-title">Direct Channel Handle Lookup</h3>
              </div>
              <button
                className="icon-button"
                onClick={() => setImportModalOpen(false)}
                aria-label="Close dialog"
                type="button"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleLiveLookup} className="import-modal-body">
              <p className="modal-desc">
                Look up any creator channel directly by exact @handle or username across active platform integrations.
              </p>

              {isQuotaExhausted && (
                <div className="quota-limit-banner" role="status" style={{ marginTop: 4, marginBottom: 4 }}>
                  <span>
                    {isGuest
                      ? "Guest preview limit reached (0/5 searches left). Sign in free for 50 searches."
                      : "Search quota exhausted (0 remaining). Upgrade plan to continue."}
                  </span>
                  <div className="quota-limit-actions">
                    {isGuest ? (
                      <Link
                        href="/auth"
                        className="button button-primary button-sm"
                        onClick={() => setImportModalOpen(false)}
                      >
                        Sign In Free
                      </Link>
                    ) : (
                      <button
                        type="button"
                        className="button button-primary button-sm"
                        onClick={() => {
                          setImportModalOpen(false);
                          setPricingModalOpen(true);
                        }}
                      >
                        View Plans
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="import-form-row">
                <label className="import-label">
                  Platform
                  <select
                    ref={importSelectRef}
                    className="filter-select"
                    aria-label="Platform to query"
                    value={importPlatform}
                    onChange={(e) => setImportPlatform(e.target.value as Platform)}
                  >
                    <option value="YouTube">
                      {activePlatforms.YouTube
                        ? "YouTube (Channel @handle Lookup — Active)"
                        : "YouTube (Channel Lookup — Service Pending)"}
                    </option>
                    <option value="Twitch">
                      {activePlatforms.Twitch
                        ? "Twitch (Channel Lookup — Active)"
                        : "Twitch (Channel Lookup — Service Pending)"}
                    </option>
                    <option value="Kick">Kick (Exact @handle Lookup — Active)</option>
                    <option value="TikTok">TikTok (Requires Creator OAuth)</option>
                    <option value="Instagram">Instagram (Requires Meta Professional OAuth)</option>
                  </select>
                </label>

                <label className="import-label" style={{ flex: 1 }}>
                  Channel Handle / Username
                  <input
                    className="filter-input"
                    placeholder={
                      importPlatform === "YouTube"
                        ? "@MrBeast or channel handle"
                        : importPlatform === "Twitch"
                        ? "kaicenat"
                        : importPlatform === "Kick"
                        ? "adinross"
                        : "handle"
                    }
                    value={importHandle}
                    onChange={(e) => setImportHandle(e.target.value)}
                    disabled={
                      isQuotaExhausted ||
                      importPlatform === "TikTok" ||
                      importPlatform === "Instagram"
                    }
                    required
                  />
                </label>
              </div>

              {(importPlatform === "TikTok" || importPlatform === "Instagram") && (
                <div className="auth-error" role="status" style={{ marginTop: 10 }}>
                  <AlertCircle size={14} style={{ flexShrink: 0 }} />
                  <span>
                    {importPlatform} lookup requires explicit creator or professional account authorization and is unavailable for public handle queries.
                  </span>
                </div>
              )}

              <div className="import-actions-row">
                <button
                  className="button button-primary"
                  type="submit"
                  disabled={
                    importLoading ||
                    isQuotaExhausted ||
                    !importHandle.trim() ||
                    importPlatform === "TikTok" ||
                    importPlatform === "Instagram"
                  }
                  title={isQuotaExhausted ? "Search quota exhausted" : undefined}
                >
                  {importLoading ? (
                    <>
                      <RefreshCw size={14} className="spin-icon" /> Looking Up Channel…
                    </>
                  ) : isQuotaExhausted ? (
                    <>
                      <Lock size={14} /> Search Limit Reached
                    </>
                  ) : (
                    <>
                      <Search size={14} /> Look Up Handle
                    </>
                  )}
                </button>
              </div>

              {importError && (
                <div className="auth-error" role="alert" style={{ marginTop: 12 }}>
                  <AlertCircle size={14} style={{ flexShrink: 0 }} />
                  <span>{importError}</span>
                </div>
              )}

              {importResult && (
                <div className="import-preview-box">
                  <div className="preview-header">
                    <div className="preview-avatar">
                      {importResult.avatar ? (
                        <img
                          src={importResult.avatar}
                          alt=""
                          className="avatar-img"
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.style.display = "none";
                          }}
                        />
                      ) : null}
                      <span>{importResult.name?.slice(0, 2).toUpperCase()}</span>
                    </div>
                    <div className="preview-info">
                      <strong>{importResult.name}</strong>
                      <small>
                        {importResult.accounts?.[0]?.handle} · {importResult.category}
                        {importResult.creatorCountry ? ` · ${importResult.creatorCountry}` : ""}
                      </small>
                    </div>
                    <span className="status-label status-connected">
                      <Check size={12} /> Live Channel
                    </span>
                  </div>

                  <p className="preview-bio">{importResult.bio}</p>
                  <div className="preview-metrics">
                    <div>
                      <span>Followers / Subs</span>
                      <strong>
                        {formatNumber(
                          importResult.accounts?.[0]?.snapshots?.[0]?.value ?? 0,
                        )}
                      </strong>
                    </div>
                    {typeof importResult.accounts?.[0]?.snapshots?.[1]?.value === "number" && (
                      <div>
                        <span>
                          {importResult.accounts[0].snapshots[1].metricName === "avg_live_viewers"
                            ? "Avg. Live Viewers"
                            : "Avg. Video Views"}
                        </span>
                        <strong>
                          {formatNumber(importResult.accounts[0].snapshots[1].value as number)}
                        </strong>
                      </div>
                    )}
                  </div>
                  <div
                    style={{
                      fontSize: 11,
                      color: "var(--muted)",
                      marginBottom: 10,
                      display: "flex",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 6,
                    }}
                  >
                    <span>
                      Source:{" "}
                      {sanitizePublicSourceLabel(
                        importPlatform,
                        importResult.accounts?.[0]?.snapshots?.[0]?.source,
                      )}
                    </span>
                    <span>
                      Retrieved: {formatCollectedTimestamp(importResult.accounts?.[0]?.snapshots?.[0]?.collectedAt)}
                    </span>
                  </div>
                  <button
                    className="button button-primary button-full"
                    onClick={handleConfirmImport}
                    disabled={isGuest}
                    title={
                      isGuest
                        ? "Sign in required: Guest preview sessions cannot save creators to workspace"
                        : undefined
                    }
                    type="button"
                  >
                    <Check size={14} />{" "}
                    {isGuest
                      ? `Sign In to Save ${importResult.name} to Workspace`
                      : `Save ${importResult.name} to Saved Creators`}
                  </button>
                </div>
              )}
            </form>
          </div>
        </div>
      )}
    </>
  );
}

function FilterGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="filter-group">
      <label className="filter-label">{label}</label>
      {children}
    </div>
  );
}

function formatNumber(value: number) {
  return formatCompactNumber(value);
}

function unavailable() {
  return <span className="metric-unavailable">Unavailable</span>;
}

function csvCell(value: unknown) {
  const text = String(value ?? "");
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}
