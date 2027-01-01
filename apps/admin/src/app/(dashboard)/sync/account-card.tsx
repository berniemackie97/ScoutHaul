"use client";

import { useState } from "react";
import Link from "next/link";
import { Badge, Button, Card, Input } from "@overhaul/ui";
import { NativeSelect } from "@/components/native-select";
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
  const earliest = new Date(now.getTime() - historyDays * 86_400_000).toISOString().slice(0, 10);
  const [from, setFrom] = useState("");
  const bindable = bindableUsernames(account);
  const { confirm, dialog } = useConfirm();

  return (
    <Card className="flex flex-col gap-4 p-5">
      {dialog}
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold">{account.displayName}</p>
          <p className="text-muted-foreground text-xs">{account.platform}</p>
        </div>
        <Badge variant={BADGE[badge.tone]}>{badge.label}</Badge>
      </div>
      <p className="text-muted-foreground text-sm">{account.healthMessage}</p>

      {account.supported ? (
        <>
          <div className="text-sm">
            {account.boundUsername ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Syncs <strong>{account.boundUsername}</strong>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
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
                  Unbind
                </Button>
              </div>
            ) : bindable.length > 0 ? (
              <div className="space-y-2">
                <p className="text-muted-foreground text-xs">A paired browser is signed in to {account.platform} as:</p>
                <div className="flex flex-wrap gap-2">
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
                      Bind to {username}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <div className="divide-y rounded-lg border">
            {loops.map((loop) => {
              const summary = loopSummary(loop, now);
              const next = loop.everyMinutes ? dueIn(loop.nextDueAt, now) : null;
              return (
                <div key={loop.loop} className="grid gap-2 p-3 sm:grid-cols-[6rem_1fr_auto] sm:items-center">
                  <span className="text-sm font-medium">{loopName(loop.loop)}</span>
                  <div className="min-w-0 text-xs">
                    <p className={TEXT[summary.tone]}>
                      {summary.text}
                      {loop.lastRunId ? (
                        <>
                          {" · "}
                          <Link className="underline" href={`/imports/runs/${loop.lastRunId}`}>details</Link>
                        </>
                      ) : null}
                    </p>
                    {next ? <p className="text-muted-foreground">Next {next}</p> : null}
                  </div>
                  <NativeSelect
                    aria-label={`${loopName(loop.loop)} schedule for ${account.displayName}`}
                    className="h-9 w-auto"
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
                </div>
              );
            })}
          </div>

          {salesNote(account) ? (
            <p className="text-muted-foreground text-xs">{salesNote(account)}</p>
          ) : null}

          <div className="space-y-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Listing execution</span>
              <span className="text-muted-foreground text-[11px]">Auto uses human pacing &amp; falls back to Assisted</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { key: "post", label: "Post", value: account.postExecutionMode ?? "Assisted" },
                  { key: "update", label: "Update", value: account.updateExecutionMode ?? "Assisted" },
                  { key: "delist", label: "Delist", value: account.delistExecutionMode ?? "Assisted" },
                ] as const
              ).map((entry) => (
                <label key={entry.key} className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">{entry.label}</span>
                  <NativeSelect
                    aria-label={`${entry.label} mode for ${account.displayName}`}
                    className="h-8 text-xs"
                    value={entry.value}
                    disabled={pending}
                    onChange={(event) => {
                      const nextMode = event.target.value as "Assisted" | "Auto";
                      const modes = {
                        post: (account.postExecutionMode ?? "Assisted") as "Assisted" | "Auto",
                        update: (account.updateExecutionMode ?? "Assisted") as "Assisted" | "Auto",
                        delist: (account.delistExecutionMode ?? "Assisted") as "Assisted" | "Auto",
                        [entry.key]: nextMode,
                      };
                      onRun(() => setExecutionModes(id, modes));
                    }}
                  >
                    <option value="Assisted">Assisted</option>
                    <option value="Auto">Auto (paced)</option>
                  </NativeSelect>
                </label>
              ))}
            </div>
          </div>

          {account.boundUsername ? (
            <div className="flex flex-wrap items-end gap-2">
              {scannableLoops(account).map((loop) => (
                <ScanButton
                  key={loop}
                  loop={loop}
                  open={openRequestFor(requests, id, loop)}
                  pending={pending}
                  primary={loop === "Sales"}
                  onScan={() => onScan(loop, id)}
                />
              ))}
              {account.supportsHistory ? (
                <form
                  className="flex items-end gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (from) onScan("History", id, new Date(`${from}T00:00:00`).toISOString());
                  }}
                >
                  <label className="text-muted-foreground flex flex-col text-xs">
                    Sales history from
                    <Input
                      type="date"
                      className="h-9 w-40"
                      min={earliest}
                      max={now.toISOString().slice(0, 10)}
                      value={from}
                      onChange={(event) => setFrom(event.target.value)}
                    />
                  </label>
                  <Button variant="outline" size="sm" type="submit" disabled={pending || !from}>Read</Button>
                </form>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}
