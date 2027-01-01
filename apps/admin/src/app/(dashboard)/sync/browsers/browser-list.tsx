"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Trash2 } from "lucide-react";
import { Badge, Button, Card, Input } from "@overhaul/ui";
import { PlatformMark } from "@/components/platform-badge";
import { ago, type SyncAgent } from "@/features/sync/sync-model";
import { useConfirm } from "@/components/confirm-dialog";
import { disconnectBrowser, renameBrowser, type SyncActionResult } from "../actions";

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

export function BrowserList({ agents }: { agents: SyncAgent[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<SyncActionResult | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const now = new Date();
  const { confirm, dialog } = useConfirm();

  const live = agents.filter((agent) => !agent.revoked);
  const gone = agents.filter((agent) => agent.revoked);
  const run = (action: () => Promise<SyncActionResult>) =>
    startTransition(async () => {
      const outcome = await action();
      setMessage(outcome);
      if (outcome.ok) {
        setEditing(null);
        router.refresh();
      }
    });

  return (
    <section aria-labelledby="browsers-heading" className="space-y-3">
      {dialog}
      <div className="flex items-center justify-between gap-2">
        <h2 id="browsers-heading" className="text-sm font-semibold">
          Paired browsers ({live.length})
        </h2>
      </div>
      <div aria-live="polite">
        {message ? <p className={`text-sm ${message.ok ? "text-success" : "text-destructive"}`}>{message.message}</p> : null}
      </div>

      {live.length === 0 ? (
        <Card className="text-muted-foreground p-8 text-center text-sm">
          No browsers paired yet. Generate a code above to connect your first selling browser.
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {live.map((agent) => (
            <Card key={agent.id} className="overflow-hidden">
              <div className="flex items-start justify-between gap-3 border-b px-5 py-4">
                {editing === agent.id ? (
                  <form
                    className="flex flex-1 gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      run(() => renameBrowser(agent.id!, name));
                    }}
                  >
                    <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} aria-label="Browser name" autoFocus />
                    <Button size="sm" type="submit" disabled={pending || !name.trim()}>Save</Button>
                    <Button size="sm" variant="ghost" type="button" onClick={() => setEditing(null)}>Cancel</Button>
                  </form>
                ) : (
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{agent.name}</p>
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      {[agent.browser, agent.operatingSystem, agent.extensionVersion ? `v${agent.extensionVersion}` : null].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                )}
                <Badge variant={agent.online ? "success" : "secondary"}>
                  <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${agent.online ? "bg-emerald-500" : "bg-slate-400"}`} />
                  {agent.online ? "Online" : `Seen ${ago(agent.lastSeenAt, now)}`}
                </Badge>
              </div>

              <div className="divide-y px-5">
                {(agent.marketplaces ?? []).length === 0 ? (
                  <p className="text-muted-foreground py-4 text-xs">Has not reported marketplace sessions yet.</p>
                ) : (
                  (agent.marketplaces ?? []).map((marketplace) => (
                    <div key={marketplace.platform} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                      <div className="flex items-center gap-2">
                        <PlatformMark platform={marketplace.platform} size="sm" />
                        <span className="font-medium text-foreground">{marketplace.platform}</span>
                      </div>
                      <span
                        className={
                          marketplace.signedIn
                            ? "font-mono text-success"
                            : marketplace.pausedUntil
                              ? "text-warning"
                              : "text-muted-foreground"
                        }
                      >
                        {!marketplace.accessGranted
                          ? "Permission not granted"
                          : marketplace.pausedUntil
                            ? `Paused: ${marketplace.pauseReason ?? ""}`
                            : marketplace.signedIn
                              ? `@${marketplace.username}`
                              : marketplace.signedIn === false
                                ? "Signed out"
                                : "Not checked"}
                      </span>
                    </div>
                  ))
                )}
              </div>

              <div className="bg-muted/25 text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t px-5 py-2.5 text-xs">
                <span>
                  Paired by {agent.pairedBy} · {agent.pairedAt ? DAY.format(new Date(agent.pairedAt)) : "—"}
                </span>
                <span className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    disabled={pending}
                    onClick={() => {
                      setEditing(agent.id!);
                      setName(agent.name ?? "");
                    }}
                  >
                    <Pencil className="h-3 w-3" aria-hidden />
                    Rename
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:text-destructive h-7 px-2 text-xs"
                    disabled={pending}
                    onClick={async () => {
                      const ok = await confirm({
                        title: `Disconnect ${agent.name}?`,
                        description: "Its token stops working immediately, and anything it is running stops.",
                        confirmLabel: "Disconnect",
                        destructive: true,
                      });
                      if (ok) run(() => disconnectBrowser(agent.id!));
                    }}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden />
                    Disconnect
                  </Button>
                </span>
              </div>
            </Card>
          ))}
        </div>
      )}

      {gone.length > 0 ? (
        <details className="text-muted-foreground text-xs">
          <summary className="cursor-pointer hover:text-foreground">
            {gone.length} disconnected browser{gone.length === 1 ? "" : "s"}
          </summary>
          <ul className="mt-2 space-y-1 pl-4">
            {gone.map((agent) => (
              <li key={agent.id}>
                {agent.name} · paired by {agent.pairedBy}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
