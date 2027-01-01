"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, MonitorSmartphone, Plus, RefreshCw, WifiOff, X } from "lucide-react";
import type { components } from "@overhaul/api-client";
import { Button, Card } from "@overhaul/ui";
import {
  scannableLoops,
  type ScanScope,
  type SyncOverview,
} from "@/features/sync/sync-model";
import { useSyncExtension } from "@/features/sync/use-sync-extension";
import { requestScan, type SyncActionResult } from "./actions";
import { AccountCard } from "./account-card";
import { Marketplaces } from "./marketplaces";
import { PhotoSync } from "./photo-sync";
import { Requests } from "./requests";
import { SyncIssues } from "./sync-issues";

type IssueGroup = components["schemas"]["SyncIssueGroupDto"];

export function SyncHub({
  overview: initial,
  issueGroups,
  unmatchedOrders = 0,
  unresolvedCancellations = 0,
}: {
  overview: SyncOverview;
  issueGroups: IssueGroup[];
  unmatchedOrders?: number;
  unresolvedCancellations?: number;
}) {
  const { status: extension, wake } = useSyncExtension();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<SyncActionResult | null>(null);
  const [overview, setOverview] = useState(initial);
  const now = useNow();

  const accounts = overview.accounts ?? [];
  const requests = overview.requests ?? [];
  const agents = (overview.agents ?? []).filter((agent) => !agent.revoked);
  const onlineAgents = agents.filter((agent) => agent.online);
  const anyOnline = onlineAgents.length > 0;
  const readyAccounts = accounts.filter((account) => account.health === "Ready").length;
  const boundAccounts = accounts.filter((account) => account.boundUsername).length;
  const openIssueCount = issueGroups.reduce((total, entry) => total + (entry.count ?? 0), 0);
  const activelyRunning =
    requests.some((request) => request.status === "Running") ||
    accounts.some((account) => (account.loops ?? []).some((loop) => loop.runningOn));
  const busy =
    activelyRunning ||
    requests.some((request) => {
      if (request.status !== "Queued") return false;
      const account = accounts.find((entry) => entry.channelAccountId === request.channelAccountId);
      return !account || account.health === "Ready";
    });

  const lastRefresh = useRef(0);
  useEffect(() => {
    setOverview(initial);
  }, [initial]);

  useEffect(() => {
    const refresh = async () => {
      if (document.visibilityState !== "visible" || Date.now() - lastRefresh.current < 2000) return;
      lastRefresh.current = Date.now();
      try {
        const response = await fetch("/api/sync/status", { cache: "no-store" });
        if (!response.ok) return;
        setOverview((await response.json()) as SyncOverview);
      } catch {
        // Keep the last good overview; the next poll will try again.
      }
    };
    const timer = setInterval(refresh, busy ? 5000 : 30_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [busy]);

  useEffect(() => {
    if (!message?.ok) return;
    const timer = setTimeout(() => setMessage(null), 6000);
    return () => clearTimeout(timer);
  }, [message]);

  const run = (action: () => Promise<SyncActionResult>, wakeAfter = false) =>
    startTransition(async () => {
      const outcome = await action();
      setMessage(outcome);
      if (outcome.ok && wakeAfter) wake();
      try {
        const response = await fetch("/api/sync/status", { cache: "no-store" });
        if (response.ok) setOverview((await response.json()) as SyncOverview);
      } catch {
        // The action result is already on screen.
      }
    });

  const scan = (scope: ScanScope, accountId: string | null, from: string | null = null) =>
    run(() => requestScan(scope, accountId, from), true);
  const syncable = accounts.some((account) => account.health !== "Unsupported" && account.boundUsername);
  const anySales = accounts.some((account) => account.boundUsername && scannableLoops(account).includes("Sales"));

  return (
    <div className="space-y-6">
      {/* 1. Hero Connection & System Readiness Strip */}
      <ConnectionBar
        extension={extension}
        totalAgents={agents.length}
        onlineCount={onlineAgents.length}
        readyAccounts={readyAccounts}
        boundAccounts={boundAccounts}
        totalAccounts={accounts.length}
        openIssueCount={openIssueCount}
        unmatchedOrders={unmatchedOrders}
        unresolvedCancellations={unresolvedCancellations}
        busy={busy}
      />

      {/* Live Action Feedback */}
      <div aria-live="polite">
        {message ? (
          <div
            className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
              message.ok
                ? "border-success-border bg-success-surface text-success"
                : "border-warning-border bg-warning-surface text-warning"
            }`}
          >
            <p>{message.message}</p>
            <button
              type="button"
              className="focus-visible:ring-ring shrink-0 rounded opacity-70 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2"
              aria-label="Dismiss"
              onClick={() => setMessage(null)}
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        ) : null}
      </div>

      {/* 2. Compact Attention Queue (only rendered when open issues exist) */}
      <SyncIssues
        groups={issueGroups}
        requests={requests}
        onRetryQueued={() => {
          wake();
          void fetch("/api/sync/status", { cache: "no-store" })
            .then((response) => (response.ok ? response.json() : null))
            .then((next) => {
              if (next) setOverview(next as SyncOverview);
            })
            .catch(() => {});
        }}
      />

      {/* 3. Main Stage: Marketplace Accounts Control Matrix */}
      <section aria-labelledby="accounts-heading">
        <Card className="overflow-hidden">
          <div className="bg-muted/30 flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <h2 id="accounts-heading" className="text-sm font-semibold">
                Marketplace accounts
              </h2>
              <span className="bg-card text-muted-foreground rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums">
                {accounts.length}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {syncable ? (
                <>
                  {anySales ? (
                    <Button variant="outline" size="sm" disabled={pending} onClick={() => scan("Sales", null)}>
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                      Scan all sales
                    </Button>
                  ) : null}
                  <Button variant="outline" size="sm" disabled={pending} onClick={() => scan("Everything", null)}>
                    Scan everything
                  </Button>
                </>
              ) : null}
              <Button asChild variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground">
                <Link href="/channels">
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                  Manage channels
                </Link>
              </Button>
            </div>
          </div>

          {accounts.length === 0 ? (
            <div className="text-muted-foreground p-8 text-center text-sm">
              No marketplace accounts connected yet.{" "}
              <Link className="font-medium text-foreground underline underline-offset-4" href="/channels">
                Add eBay, Poshmark, Depop, Vinted, or Facebook Marketplace
              </Link>{" "}
              in Channels.
            </div>
          ) : (
            <div className="divide-y">
              {accounts.map((account) => (
                <AccountCard
                  key={account.channelAccountId}
                  account={account}
                  settings={overview.platforms?.find((platform) => platform.platform === account.platform)}
                  requests={requests}
                  now={now}
                  pending={pending}
                  onScan={scan}
                  onRun={run}
                />
              ))}
            </div>
          )}
        </Card>
      </section>

      {/* 4. Active & Recent Scan Queue */}
      {requests.length > 0 ? (
        <Requests requests={requests} accounts={accounts} anyOnline={anyOnline} now={now} pending={pending} onRun={run} />
      ) : null}

      {/* 5. Compact Sync Preferences & Platform Capabilities */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <PhotoSync photos={overview.photos} pending={pending} onRun={run} />
        <Marketplaces platforms={overview.platforms ?? []} />
      </div>
    </div>
  );
}

function ConnectionBar({
  extension,
  totalAgents,
  onlineCount,
  readyAccounts,
  boundAccounts,
  totalAccounts,
  openIssueCount,
  unmatchedOrders,
  unresolvedCancellations,
  busy,
}: {
  extension: { installed: boolean; paired: boolean; agentName: string | null };
  totalAgents: number;
  onlineCount: number;
  readyAccounts: number;
  boundAccounts: number;
  totalAccounts: number;
  openIssueCount: number;
  unmatchedOrders: number;
  unresolvedCancellations: number;
  busy: boolean;
}) {
  // Priority 1: Extension is installed in THIS browser right now, but not connected yet.
  if (extension.installed && !extension.paired) {
    return (
      <Card className="border-info-border bg-info-surface/70 flex flex-col justify-between gap-4 px-5 py-4 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3">
          <div className="bg-card text-info mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-info-border shadow-sm">
            <MonitorSmartphone className="h-4 w-4" aria-hidden />
          </div>
          <div>
            <p className="text-sm font-semibold text-foreground">HaulScout Sync is installed in this browser</p>
            <p className="text-muted-foreground mt-0.5 text-xs">
              Pair this browser to bring your marketplace accounts online and run scans or listing updates.
            </p>
          </div>
        </div>
        <Button asChild size="sm" className="shrink-0">
          <Link href="/sync/browsers?connect=1">
            Connect this browser
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </Button>
      </Card>
    );
  }

  // Priority 2: No browsers paired at all yet.
  if (totalAgents === 0) {
    return (
      <Card className="flex flex-col justify-between gap-4 px-5 py-4 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3">
          <div className="bg-muted text-foreground mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg">
            <MonitorSmartphone className="h-4 w-4" aria-hidden />
          </div>
          <div>
            <p className="text-sm font-semibold text-foreground">Connect the browser you sell in</p>
            <p className="text-muted-foreground mt-0.5 text-xs">
              1. Install HaulScout Sync in your marketplace browser · 2. Pair with a one-time code · 3. Bind each account below.
            </p>
          </div>
        </div>
        <Button asChild size="sm" className="shrink-0">
          <Link href="/sync/browsers?connect=1">
            Connect a browser
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </Button>
      </Card>
    );
  }

  // Priority 3: Browsers paired — crisp live telemetry strip.
  const isOnline = onlineCount > 0;
  return (
    <Card className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
        <div className="flex items-center gap-2">
          {isOnline ? (
            <span className="relative flex h-2.5 w-2.5" aria-hidden>
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
            </span>
          ) : (
            <WifiOff className="text-muted-foreground h-3.5 w-3.5" aria-hidden />
          )}
          <span className="text-sm font-semibold text-foreground">
            {isOnline
              ? `${onlineCount} browser${onlineCount === 1 ? "" : "s"} online`
              : "Paired browsers offline"}
          </span>
          {extension.paired && extension.agentName ? (
            <span className="text-muted-foreground">· this browser: {extension.agentName}</span>
          ) : !isOnline ? (
            <span className="text-muted-foreground">· open your browser with HaulScout Sync to resume</span>
          ) : null}
        </div>

        <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="tabular-nums">
            <strong className="text-foreground">{readyAccounts}</strong>/{totalAccounts} ready
          </span>
          <span className="tabular-nums">
            <strong className="text-foreground">{boundAccounts}</strong> bound
          </span>
          {openIssueCount === 0 ? (
            <span className="text-success inline-flex items-center gap-1 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> All clear
            </span>
          ) : (
            <span className="text-warning font-medium tabular-nums">
              {openIssueCount} issue{openIssueCount === 1 ? "" : "s"}
            </span>
          )}
          {unresolvedCancellations > 0 ? (
            <Link
              href="/imports/orders"
              className="text-destructive font-medium underline underline-offset-4 hover:opacity-80 tabular-nums"
            >
              {unresolvedCancellations} cancellation{unresolvedCancellations === 1 ? "" : "s"} to settle
            </Link>
          ) : null}
          {unmatchedOrders > 0 ? (
            <Link
              href="/imports/orders"
              className="text-foreground/80 font-medium underline underline-offset-4 hover:text-foreground tabular-nums"
            >
              {unmatchedOrders} order{unmatchedOrders === 1 ? "" : "s"} to match
            </Link>
          ) : null}
          {busy ? <span className="text-info font-medium">Sync active</span> : null}
        </div>
      </div>

      {!isOnline ? (
        <Button asChild variant="outline" size="sm">
          <Link href="/sync/browsers?connect=1">Pair another browser</Link>
        </Button>
      ) : null}
    </Card>
  );
}

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
