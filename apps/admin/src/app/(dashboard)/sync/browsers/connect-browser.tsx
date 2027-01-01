"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, CheckCircle2, Copy, KeyRound, MonitorSmartphone } from "lucide-react";
import { Button, Card } from "@overhaul/ui";
import { formatCode, type SyncAgent } from "@/features/sync/sync-model";
import { useSyncExtension } from "@/features/sync/use-sync-extension";
import { createPairing } from "../actions";

type Pairing = { pairingId: string; code: string; expiresAt: string };
type PairingState = { status?: "Waiting" | "Paired" | "Expired"; agent?: SyncAgent | null };

/**
 * One-time browser pairing flow. The pairing code is copied into the HaulScout Sync extension
 * manually so a web page can never silently attach a browser to the wrong organization.
 */
export function ConnectBrowser({ startOpen }: { startOpen: boolean }) {
  const router = useRouter();
  const { status: extension, recheck } = useSyncExtension();
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [state, setState] = useState<PairingState>({});
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();
  const [now, setNow] = useState(() => Date.now());

  const start = () =>
    startTransition(async () => {
      setError(null);
      setState({});
      const created = await createPairing();
      if (created.ok) {
        setPairing(created);
      } else {
        setError(created.message);
      }
    });

  useEffect(() => {
    if (startOpen) start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!pairing || state.status === "Paired" || state.status === "Expired") return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(async () => {
      const response = await fetch(`/api/sync/pairings/${pairing.pairingId}`, { cache: "no-store" });
      if (!response.ok) return;
      const next = (await response.json()) as PairingState;
      setState(next);
      if (next.status === "Paired") {
        recheck();
        router.refresh();
      }
    }, 2000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [pairing, state.status, recheck, router]);

  const secondsLeft = pairing ? Math.max(0, Math.round((Date.parse(pairing.expiresAt) - now) / 1000)) : 0;

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3.5">
          <div className="bg-muted text-foreground mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
            <MonitorSmartphone className="h-5 w-5" aria-hidden />
          </div>
          <div className="max-w-xl">
            <h2 className="text-base font-semibold">Pair a browser</h2>
            <p className="text-muted-foreground mt-0.5 text-sm">
              Pair the browser profile signed in to your marketplaces. An always-on machine keeps scheduled syncs running continuously.
            </p>
            {extension.installed && !extension.paired ? (
              <p className="text-success mt-1.5 inline-flex items-center gap-1.5 text-xs font-medium">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                HaulScout Sync detected in this browser — open the extension toolbar icon and paste the code.
              </p>
            ) : null}
          </div>
        </div>
        {!pairing || state.status === "Expired" ? (
          <Button onClick={start} disabled={pending} className="shrink-0">
            <KeyRound className="h-4 w-4" aria-hidden />
            {pending ? "Generating…" : pairing ? "Generate new code" : "Generate pairing code"}
          </Button>
        ) : null}
      </div>

      {error ? <p className="border-t px-5 py-3 text-sm text-destructive">{error}</p> : null}

      {pairing && state.status !== "Paired" && state.status !== "Expired" ? (
        <div className="bg-muted/30 grid gap-6 border-t p-5 sm:grid-cols-[auto_1fr] sm:items-center">
          <div className="bg-card flex items-center gap-3 rounded-xl border px-4 py-3 shadow-sm">
            <code
              className="font-mono text-2xl font-semibold tracking-[0.22em] text-foreground tabular-nums sm:text-3xl"
              aria-label="Pairing code"
            >
              {formatCode(pairing.code)}
            </code>
            <Button
              variant="outline"
              size="sm"
              aria-label="Copy the code"
              onClick={async () => {
                await navigator.clipboard.writeText(formatCode(pairing.code));
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? <Check className="h-3.5 w-3.5 text-success" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
              <span>{copied ? "Copied" : "Copy"}</span>
            </Button>
          </div>
          <ol className="text-muted-foreground space-y-1.5 text-sm">
            <li>
              <strong className="text-foreground">1.</strong> Open <strong className="text-foreground">HaulScout Sync</strong> from your browser toolbar.
            </li>
            <li>
              <strong className="text-foreground">2.</strong> Paste the code, name the browser, and click <strong className="text-foreground">Connect</strong>.
            </li>
            <li className="text-xs">
              Waiting for connection… expires in{" "}
              <span className="font-mono font-medium text-foreground tabular-nums">
                {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")}
              </span>
            </li>
          </ol>
        </div>
      ) : null}

      {state.status === "Paired" ? (
        <div className="border-t border-success-border bg-success-surface px-5 py-3.5 text-sm text-success">
          Connected <strong>{state.agent?.name}</strong>. Return to Sync to bind your marketplace accounts.
        </div>
      ) : null}
      {state.status === "Expired" ? (
        <div className="border-t border-warning-border bg-warning-surface px-5 py-3.5 text-sm text-warning">
          That code expired before it was used. Generate a new code above.
        </div>
      ) : null}
    </Card>
  );
}
