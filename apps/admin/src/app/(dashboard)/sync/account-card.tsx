"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronUp, History, Link2, SlidersHorizontal, Unlink2, Zap } from "lucide-react";
import { Badge, Button, Input } from "@overhaul/ui";
import { NativeSelect } from "@/components/native-select";
import { PlatformMark } from "@/components/platform-badge";
import { useConfirm } from "@/components/confirm-dialog";
import {
  bindableUsernames,
  cadenceOptions,
  dueIn,
  healthBadge,
  loopName,
  loopSummary,
  openRequestFor,
  salesNote,
  scannableLoops,
  type LoopKind,
  type ScanScope,
  type SyncAccount,
  type SyncPlatformSettings,
  type SyncScanRequest,
} from "@/features/sync/sync-model";
import { bindAccount, setExecutionModes, setSchedule, unbindAccount, type SyncActionResult } from "./actions";
import { ScanButton } from "./scan-button";
import { BADGE, TEXT } from "./sync-chrome";

function shortCadence(minutes: number | null | undefined): string {
  if (!minutes) return "Manual";
  if (minutes < 60) return `${minutes}m`;
  const hours = minutes / 60;
  return Number.isInteger(hours) ? `${hours}h` : `${minutes}m`;
}

function daysAgoIso(now: Date, days: number): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Operational marketplace row with clean telemetry at a glance and an expandable inline
 * configuration drawer for schedules, Assisted/Auto execution toggles, and history backfill.
 */
export function AccountCard(props: {
  account: SyncAccount;
  settings: SyncPlatformSettings | undefined;
  requests: SyncScanRequest[];
  now: Date;
  pending: boolean;
  onScan: (scope: ScanScope, accountId: string | null, from?: string | null) => void;
  onRun: (action: () => Promise<SyncActionResult>, wakeAfter?: boolean) => void;
}) {
  const { account, settings, requests, now, pending, onScan, onRun } = props;
  const id = account.channelAccountId!;
  const badge = healthBadge(account.health);
  const loops = account.loops ?? [];
  const current = {
    sales: loops.find((loop) => loop.loop === "Sales")?.everyMinutes ?? null,
    listings: loops.find((loop) => loop.loop === "Listings")?.everyMinutes ?? null,
  };
  const historyDays = settings?.historyDays ?? 90;
  const earliest = daysAgoIso(now, historyDays);
  const [expanded, setExpanded] = useState(false);
  const [from, setFrom] = useState("");
  const bindable = bindableUsernames(account);
  const { confirm, dialog } = useConfirm();

  const postMode = (account.postExecutionMode ?? "Assisted") as "Assisted" | "Auto";
  const updateMode = (account.updateExecutionMode ?? "Assisted") as "Assisted" | "Auto";
  const delistMode = (account.delistExecutionMode ?? "Assisted") as "Assisted" | "Auto";
  const autoCount = [postMode, updateMode, delistMode].filter((mode) => mode === "Auto").length;

  const dotClass =
    badge.tone === "success"
      ? "bg-emerald-500"
      : badge.tone === "danger"
        ? "bg-destructive"
        : badge.tone === "warning"
          ? "bg-amber-500"
          : badge.tone === "info"
            ? "bg-blue-500"
            : "bg-slate-300";

  const setMode = (key: "post" | "update" | "delist", nextMode: "Assisted" | "Auto") => {
    const modes = {
      post: postMode,
      update: updateMode,
      delist: delistMode,
      [key]: nextMode,
    };
    onRun(() => setExecutionModes(id, modes));
  };

  return (
    <div className="bg-card transition-colors">
      {dialog}

      {/* Main Scannable Row */}
      <div className="grid gap-4 px-5 py-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_auto] lg:items-center">
        {/* Identity + Status */}
        <div className="flex min-w-0 items-center gap-3.5">
          <PlatformMark platform={account.platform} size="md" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate text-sm font-semibold text-foreground">{account.displayName}</p>
              <Badge variant={BADGE[badge.tone]} title={account.healthMessage ?? undefined}>
                <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
                {badge.label}
              </Badge>
            </div>
            <div className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
              <span>{account.platform}</span>
              {account.boundUsername ? (
                <>
                  <span aria-hidden>·</span>
                  <span className="font-mono text-foreground/80">@{account.boundUsername}</span>
                </>
              ) : account.supported ? (
                <>
                  <span aria-hidden>·</span>
                  <span className="text-warning">Unbound</span>
                </>
              ) : (
                <>
                  <span aria-hidden>·</span>
                  <span>Manual tracking only</span>
                </>
              )}
              {account.supported ? (
                <>
                  <span aria-hidden>·</span>
                  <button
                    type="button"
                    onClick={() => setExpanded(true)}
                    className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                      autoCount > 0
                        ? "bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                        : "bg-muted/70 text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {autoCount > 0 ? <Zap className="h-2.5 w-2.5" aria-hidden /> : null}
                    {autoCount === 0
                      ? "All Assisted"
                      : autoCount === 3
                        ? "All Auto"
                        : `${autoCount}/3 Auto`}
                  </button>
                </>
              ) : null}
            </div>
          </div>
        </div>

        {/* Sync Telemetry (Sales & Listings) OR Bind prompt */}
        {account.supported ? (
          account.boundUsername ? (
            <div className="grid gap-1.5 sm:grid-cols-2 lg:gap-3">
              {loops.map((loop) => {
                const summary = loopSummary(loop, now);
                const next = loop.everyMinutes ? dueIn(loop.nextDueAt, now) : null;
                return (
                  <div
                    key={loop.loop}
                    className="bg-muted/35 border-border/60 flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-medium text-foreground">{loopName(loop.loop)}</span>
                        <span className="bg-card text-muted-foreground rounded border border-border/70 px-1.5 py-0.5 font-mono text-[10px] leading-none">
                          {shortCadence(loop.everyMinutes)}
                        </span>
                      </div>
                      <p className={`mt-0.5 truncate text-[11px] ${TEXT[summary.tone]}`} title={summary.text}>
                        {summary.text}
                        {loop.lastRunId ? (
                          <>
                            {" · "}
                            <Link className="underline hover:text-foreground" href={`/imports/runs/${loop.lastRunId}`}>
                              log
                            </Link>
                          </>
                        ) : null}
                      </p>
                      {next ? (
                        <p className="text-muted-foreground/80 text-[10px]">Next {next}</p>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : bindable.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground text-xs">Signed in browser detected:</span>
              {bindable.map((username) => (
                <Button
                  key={username}
                  size="sm"
                  disabled={pending}
                  onClick={async () => {
                    const ok = await confirm({
                      title: `Bind ${account.displayName}?`,
                      description: `Sync from the ${account.platform} account ${username}? Browsers signed in as anyone else will be refused.`,
                      confirmLabel: `Bind to ${username}`,
                    });
                    if (ok) onRun(() => bindAccount(id, username));
                  }}
                >
                  <Link2 className="h-3.5 w-3.5" aria-hidden />
                  Bind @{username}
                </Button>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground text-xs">
              {account.healthMessage ?? `Sign in to ${account.platform} in a paired browser to bind this account.`}
            </p>
          )
        ) : (
          <p className="text-muted-foreground text-xs">{account.healthMessage}</p>
        )}

        {/* Row Actions */}
        {account.supported ? (
          <div className="flex flex-wrap items-center gap-1.5 lg:justify-end">
            {account.boundUsername
              ? scannableLoops(account).map((loop) => (
                  <ScanButton
                    key={loop}
                    loop={loop}
                    open={openRequestFor(requests, id, loop)}
                    pending={pending}
                    primary={loop === "Sales"}
                    onScan={() => onScan(loop, id)}
                  />
                ))
              : null}
            <Button
              type="button"
              variant={expanded ? "secondary" : "ghost"}
              size="sm"
              aria-expanded={expanded}
              onClick={() => setExpanded((open) => !open)}
              className="text-muted-foreground hover:text-foreground"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
              <span>Configure</span>
              {expanded ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden />
              )}
            </Button>
          </div>
        ) : null}
      </div>

      {/* Expandable Inline Configuration Drawer */}
      {expanded && account.supported ? (
        <div className="bg-muted/25 border-t px-5 py-4">
          {account.health !== "Ready" && account.healthMessage ? (
            <p className="text-muted-foreground mb-4 text-xs">
              <strong className="text-foreground">Status note:</strong> {account.healthMessage}
            </p>
          ) : null}

          <div className="grid gap-5 md:grid-cols-3">
            {/* Panel 1: Schedules */}
            <div className="space-y-3">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                  Sync schedule
                </h3>
                <p className="text-muted-foreground mt-0.5 text-[11px]">
                  Background cadence while a paired browser is online.
                </p>
              </div>
              <div className="space-y-2.5">
                {loops.map((loop) => (
                  <label key={loop.loop} className="flex items-center justify-between gap-3 text-xs">
                    <span className="font-medium text-foreground">{loopName(loop.loop)}</span>
                    <NativeSelect
                      aria-label={`${loopName(loop.loop)} schedule for ${account.displayName}`}
                      className="h-8 w-36 text-xs"
                      value={loop.everyMinutes ?? ""}
                      disabled={pending || !account.boundUsername}
                      onChange={(event) => {
                        const minutes = event.target.value ? Number(event.target.value) : null;
                        onRun(() => setSchedule(id, loop.loop as LoopKind, minutes, current));
                      }}
                    >
                      {cadenceOptions(loop.loop as LoopKind, settings).map((option) => (
                        <option key={option.label} value={option.value ?? ""}>
                          {option.label}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                ))}
                {salesNote(account) ? (
                  <p className="text-muted-foreground text-[11px]">{salesNote(account)}</p>
                ) : null}
              </div>
            </div>

            {/* Panel 2: Listing Execution Modes */}
            <div className="space-y-3">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                  Listing execution
                </h3>
                <p className="text-muted-foreground mt-0.5 text-[11px]">
                  Auto runs human-paced and falls back to Assisted if a form or check needs you.
                </p>
              </div>
              <div className="space-y-2">
                {(
                  [
                    { key: "post", label: "Post new", value: postMode },
                    { key: "update", label: "Update price & copy", value: updateMode },
                    { key: "delist", label: "Delist", value: delistMode },
                  ] as const
                ).map((entry) => (
                  <div key={entry.key} className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-foreground">{entry.label}</span>
                    <div
                      role="group"
                      aria-label={`${entry.label} mode for ${account.displayName}`}
                      className="bg-card inline-flex rounded-md border p-0.5 shadow-sm"
                    >
                      {(["Assisted", "Auto"] as const).map((mode) => {
                        const active = entry.value === mode;
                        return (
                          <button
                            key={mode}
                            type="button"
                            disabled={pending}
                            aria-pressed={active}
                            onClick={() => {
                              if (!active) setMode(entry.key, mode);
                            }}
                            className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                              active
                                ? mode === "Auto"
                                  ? "bg-indigo-600 text-white shadow-sm"
                                  : "bg-primary text-primary-foreground shadow-sm"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {mode}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Panel 3: Backfill & Binding */}
            <div className="space-y-3">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                  History &amp; binding
                </h3>
                <p className="text-muted-foreground mt-0.5 text-[11px]">
                  {account.supportsHistory
                    ? `Pull older sales up to ${historyDays >= 365 ? `${Math.round(historyDays / 365)}y` : `${historyDays}d`} back.`
                    : "Manage this seller account binding."}
                </p>
              </div>

              {account.boundUsername && account.supportsHistory ? (
                <form
                  className="space-y-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (from) onScan("History", id, new Date(`${from}T00:00:00`).toISOString());
                  }}
                >
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: "30d", days: 30 },
                      { label: "90d", days: Math.min(90, historyDays) },
                      ...(historyDays >= 365 ? [{ label: "1y", days: 365 }] : []),
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setFrom(daysAgoIso(now, preset.days))}
                        className="bg-card hover:bg-accent rounded-md border px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                      >
                        Last {preset.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      type="date"
                      aria-label={`Sales history start date for ${account.displayName}`}
                      className="h-8 flex-1 text-xs"
                      min={earliest}
                      max={now.toISOString().slice(0, 10)}
                      value={from}
                      onChange={(event) => setFrom(event.target.value)}
                    />
                    <Button variant="outline" size="sm" type="submit" disabled={pending || !from}>
                      <History className="h-3.5 w-3.5" aria-hidden />
                      Backfill
                    </Button>
                  </div>
                </form>
              ) : null}

              {account.boundUsername ? (
                <div className="flex items-center justify-between gap-2 border-t pt-2.5 text-xs">
                  <span className="text-muted-foreground">
                    Bound to <strong className="font-mono text-foreground">@{account.boundUsername}</strong>
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:text-destructive h-7 px-2 text-xs"
                    disabled={pending}
                    onClick={async () => {
                      const ok = await confirm({
                        title: `Unbind ${account.displayName}?`,
                        description: "It stops syncing until it is bound again, and its waiting scans are cancelled.",
                        confirmLabel: "Unbind",
                        destructive: true,
                      });
                      if (ok) onRun(() => unbindAccount(id));
                    }}
                  >
                    <Unlink2 className="h-3 w-3" aria-hidden />
                    Unbind
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
