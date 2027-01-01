"use client";

import { useMemo, useState, useTransition } from "react";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import { Check, Pencil, Plug, Plus, Power, Trash2, X } from "lucide-react";
import type { components } from "@overhaul/api-client";
import { Badge, Button, Card, Input, Label, Textarea } from "@overhaul/ui";
import { NativeSelect } from "@/components/native-select";
import { PlatformMark } from "@/components/platform-badge";
import { useConfirm } from "@/components/confirm-dialog";
import { saveChannelAccount, setChannelActive, deleteChannelAccount, type ChannelActionResult } from "./actions";

type Account = components["schemas"]["ChannelAccountDto"];
type ChannelOption = components["schemas"]["SaleChannelOptionDto"];

const initial: ChannelActionResult = { ok: false, message: "" };

function SubmitButton({ editing }: { editing: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending ? "Saving…" : editing ? "Save changes" : "Connect channel"}
    </Button>
  );
}

export function ChannelManager({ accounts, channels }: { accounts: Account[]; channels: ChannelOption[] }) {
  const router = useRouter();
  const [state, action] = useActionState(saveChannelAccount, initial);
  const [formOpen, setFormOpen] = useState(accounts.length === 0);
  const [editing, setEditing] = useState<Account | null>(null);
  const [selectedChannel, setSelectedChannel] = useState("");
  const [pending, startTransition] = useTransition();
  const [rowMessage, setRowMessage] = useState<ChannelActionResult | null>(null);
  const { confirm, dialog } = useConfirm();

  const listable = channels.filter((option) => option.value);
  const groups = useMemo(() => {
    const map = new Map<string, ChannelOption[]>();
    for (const option of listable) {
      const key = option.group ?? "Channels";
      map.set(key, [...(map.get(key) ?? []), option]);
    }
    return map;
  }, [listable]);

  const activeChannel = selectedChannel || editing?.channel || "";
  const feeProfiles = listable.find((option) => option.value === activeChannel)?.feeProfiles ?? [];

  function openNew() {
    setEditing(null);
    setSelectedChannel("");
    setFormOpen(true);
  }
  function startEdit(account: Account) {
    setEditing(account);
    setSelectedChannel(account.channel ?? "");
    setFormOpen(true);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function closeForm() {
    setEditing(null);
    setSelectedChannel("");
    setFormOpen(false);
  }
  function runRow(fn: () => Promise<ChannelActionResult>) {
    startTransition(async () => {
      const outcome = await fn();
      setRowMessage(outcome);
      if (outcome.ok) router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      {dialog}

      {/* Connected channels FIRST — what you came here to inspect */}
      <Card className="overflow-hidden">
        <div className="bg-muted/30 flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-semibold">Connected channels</h2>
            <span className="bg-card text-muted-foreground rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums">
              {accounts.length}
            </span>
          </div>
          <Button type="button" size="sm" onClick={openNew}>
            <Plus className="h-3.5 w-3.5" aria-hidden />
            Connect channel
          </Button>
        </div>

        {rowMessage ? (
          <div
            className={`border-b px-5 py-2.5 text-xs ${
              rowMessage.ok ? "bg-success-surface text-success" : "bg-destructive-surface text-destructive"
            }`}
          >
            {rowMessage.message}
          </div>
        ) : null}

        {accounts.length === 0 ? (
          <div className="text-muted-foreground p-10 text-center text-sm">
            <Plug className="mx-auto mb-2 h-5 w-5 opacity-60" aria-hidden />
            No channels connected yet. Click <strong>Connect channel</strong> to add your marketplaces.
          </div>
        ) : (
          <div className="divide-y">
            {accounts.map((account) => (
              <div
                key={account.id}
                className={`flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between ${
                  account.isActive ? "" : "opacity-60"
                }`}
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  <PlatformMark platform={account.channel} size="md" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-foreground">{account.displayName}</span>
                      <Badge variant="secondary">{account.channel}</Badge>
                      {account.isNativelySynced ? (
                        <Badge variant="success">Native</Badge>
                      ) : null}
                      {!account.isActive ? <Badge variant="outline">Inactive</Badge> : null}
                    </div>
                    <p className="text-muted-foreground mt-0.5 truncate text-xs">
                      {account.externalAccountId ? (
                        <span className="font-mono text-foreground/80">{account.externalAccountId}</span>
                      ) : (
                        "No handle set"
                      )}
                      {" · "}
                      <span className="tabular-nums">
                        {account.activeListingCount ?? 0} active listing{account.activeListingCount === 1 ? "" : "s"}
                      </span>
                      {account.defaultFeeProfileId ? ` · fee: ${account.defaultFeeProfileId}` : ""}
                    </p>
                    {account.notes ? (
                      <p className="text-muted-foreground mt-1 line-clamp-1 text-xs">{account.notes}</p>
                    ) : null}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1 self-end sm:self-center">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 px-2.5 text-xs"
                    onClick={() => startEdit(account)}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden />
                    Edit
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    disabled={pending}
                    onClick={() => runRow(() => setChannelActive(account.id!, !account.isActive))}
                    title={account.isActive ? "Deactivate" : "Reactivate"}
                    aria-label={account.isActive ? "Deactivate channel" : "Reactivate channel"}
                  >
                    {account.isActive ? <Power className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-destructive h-8 w-8"
                    disabled={pending}
                    onClick={() => {
                      void confirm({
                        title: `Remove ${account.displayName}?`,
                        description: "This can't be undone.",
                        confirmLabel: "Remove",
                        destructive: true,
                      }).then((ok) => {
                        if (ok) runRow(() => deleteChannelAccount(account.id!));
                      });
                    }}
                    title="Delete"
                    aria-label="Delete channel"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Collapsible Connect / Edit Panel */}
      {formOpen ? (
        <Card className="overflow-hidden">
          <div className="bg-muted/30 flex items-center justify-between gap-3 border-b px-5 py-3.5">
            <div>
              <h3 className="text-sm font-semibold">
                {editing ? `Edit ${editing.displayName}` : "Connect a channel"}
              </h3>
              <p className="text-muted-foreground text-xs">
                Links a marketplace seller account and default fee profile for accurate net-profit math.
              </p>
            </div>
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={closeForm} aria-label="Close form">
              <X className="h-4 w-4" />
            </Button>
          </div>
          <form key={editing?.id ?? "new"} action={action} className="grid gap-4 p-5 sm:grid-cols-2">
            {editing?.id ? <input type="hidden" name="id" value={editing.id} /> : null}
            <div className="space-y-1.5">
              <Label htmlFor="channel" className="text-xs">Channel</Label>
              <NativeSelect
                id="channel"
                name="channel"
                aria-label="Channel"
                required
                defaultValue={editing?.channel ?? ""}
                onChange={(event) => setSelectedChannel(event.target.value)}
              >
                <option value="">Select a channel…</option>
                {[...groups.entries()].map(([group, options]) => (
                  <optgroup key={group} label={group}>
                    {options.map((option) => (
                      <option key={option.value} value={option.value ?? ""}>
                        {option.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="displayName" className="text-xs">Account name</Label>
              <Input id="displayName" name="displayName" required defaultValue={editing?.displayName ?? ""} placeholder="Overhaul eBay Store" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="externalAccountId" className="text-xs">Username / handle / store id</Label>
              <Input id="externalAccountId" name="externalAccountId" defaultValue={editing?.externalAccountId ?? ""} placeholder="@overhaultrading" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="defaultFeeProfileId" className="text-xs">Default fee profile</Label>
              <NativeSelect id="defaultFeeProfileId" name="defaultFeeProfileId" aria-label="Default fee profile" defaultValue={editing?.defaultFeeProfileId ?? ""}>
                <option value="">Channel default</option>
                {feeProfiles.map((profile) => (
                  <option key={profile.id} value={profile.id ?? ""}>
                    {profile.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <label className="flex items-center gap-2 text-xs sm:col-span-2">
              <input type="checkbox" name="isActive" value="true" defaultChecked={editing ? editing.isActive : true} />
              <span>Active — include in listing tracking, sync, and reporting</span>
            </label>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="notes" className="text-xs">Notes</Label>
              <Textarea id="notes" name="notes" rows={2} defaultValue={editing?.notes ?? ""} placeholder="Subscription tier, store level, seller standing…" />
            </div>
            <div className="flex items-center gap-3 sm:col-span-2">
              <SubmitButton editing={Boolean(editing)} />
              <Button type="button" variant="ghost" size="sm" onClick={closeForm}>
                Cancel
              </Button>
              {state.message ? (
                <span className={`text-xs ${state.ok ? "text-success" : "text-destructive"}`}>{state.message}</span>
              ) : null}
            </div>
          </form>
        </Card>
      ) : null}
    </div>
  );
}
