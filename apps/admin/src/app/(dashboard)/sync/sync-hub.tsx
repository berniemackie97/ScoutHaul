"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { Button, Card } from "@overhaul/ui";
import {
  isOpen,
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

export function SyncHub({ overview: initial }: { overview: SyncOverview }) {
  const { status: extension, wake } = useSyncExtension();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<SyncActionResult | null>(null);
  const [overview, setOverview] = useState(initial);
  const now = useNow();

  const accounts = overview.accounts ?? [];
  const requests = overview.requests ?? [];
  const agents = (overview.agents ?? []).filter((agent) => !agent.revoked);
  const anyOnline = agents.some((agent) => agent.online);
  const busy = requests.some(isOpen) || accounts.some((account) => (account.loops ?? []).some((loop) => loop.runningOn));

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

  const scan = (scope: ScanScope, accountId: string | null, from: string | null = null) => run(() => requestScan(scope, accountId, from), true);
  const syncable = accounts.some((account) => account.health !== "Unsupported" && account.boundUsername);
  const anySales = accounts.some((account) => account.boundUsername && scannableLoops(account).includes("Sales"));

  return (
    <div className="space-y-8">
      {extension.installed ? (
        <p className="text-muted-foreground text-sm">
          {extension.paired
            ? <>This browser syncs as <strong className="text-foreground">{extension.agentName}</strong>.</>
            : <>HaulScout Sync is installed in this browser but not connected. <Link className="text-brand-600 underline" href="/sync/browsers?connect=1">Connect it</Link>.</>}
        </p>
      ) : null}

      <div aria-live="polite">
        {message ? (
          <div className={`flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${message.ok ? "border-success-border bg-success-surface text-success" : "border-warning-border bg-warning-surface text-warning"}`}>
            <p>{message.message}</p>
            <button type="button" className="focus-visible:ring-ring shrink-0 rounded opacity-70 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2" aria-label="Dismiss" onClick={() => setMessage(null)}>
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        ) : null}
      </div>

      <PhotoSync photos={overview.photos} pending={pending} onRun={run} />

      <Marketplaces platforms={overview.platforms ?? []} />

      <section aria-labelledby="accounts-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="accounts-heading" className="text-sm font-semibold">Accounts</h2>
          {syncable ? (
            <div className="flex gap-2">
              {anySales ? (
                <Button variant="outline" size="sm" disabled={pending} onClick={() => scan("Sales", null)}>Scan all sales</Button>
              ) : null}
              <Button variant="outline" size="sm" disabled={pending} onClick={() => scan("Everything", null)}>Scan everything</Button>
            </div>
          ) : null}
        </div>
        {accounts.length === 0 ? (
          <Card className="text-muted-foreground p-6 text-sm">
            No marketplace accounts yet. Add your eBay, Depop, Poshmark or Vinted accounts under <Link className="text-brand-600 underline" href="/channels">Channels</Link>.
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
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
      </section>

      {requests.length > 0 ? <Requests requests={requests} accounts={accounts} anyOnline={anyOnline} now={now} pending={pending} onRun={run} /> : null}
    </div>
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
