"use client";

import { useActionState, useEffect, useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label, Textarea, formatCurrency } from "@overhaul/ui";
import { inventoryStatusLabel, type InventoryStatus } from "@/features/inventory/inventory-operations";
import { readinessBlockers } from "@/features/inventory/lifecycle-readiness";
import { ReadinessChecklist } from "@/features/inventory/readiness-checklist";
import { NativeSelect } from "@/components/native-select";
import { useServerSearch } from "@/components/inventory/use-server-search";
import type { PickerItem } from "@/app/api/inventory/picker/route";
import { createBundle, type BundleActionResult } from "./actions";

const initial: BundleActionResult = { ok: false, message: "" };

function SubmitButton({ disabledReason }: { disabledReason?: string }) {
  const { pending } = useFormStatus();
  return <Button type="submit" disabled={pending || Boolean(disabledReason)}>{pending ? "Creating bundle…" : "Create bundle"}</Button>;
}

export function BundleCreator() {
  const [state, action] = useActionState(createBundle, initial);
  const fieldErrors = state.fieldErrors ?? {};
  const formKey = state.formKey ?? "initial";
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<Map<string, PickerItem>>(new Map());
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState<InventoryStatus>("ReadyToList");
  const [estimatedSalePrice, setEstimatedSalePrice] = useState("");
  const [description, setDescription] = useState("");
  const [notes, setNotes] = useState("");
  const { results, loading, failed } = useServerSearch<PickerItem>(`/api/inventory/picker?for=bundle&q=${encodeURIComponent(query)}`);
  const selectedItems = useMemo(() => [...selected].flatMap((id) => {
    const item = picked.get(id);
    return item ? [item] : [];
  }), [picked, selected]);
  const cost = selectedItems.reduce((sum, item) => sum + (item.cost ?? 0), 0);
  const expected = selectedItems.reduce((sum, item) => sum + (item.expected ?? 0), 0);
  const categories = [...new Set([...results, ...selectedItems].map((item) => item.category).filter((value): value is string => Boolean(value)))].sort();
  const readinessFacts = {
    title,
    description,
    category,
    estimatedSalePrice,
    componentCount: selectedItems.length,
    isBundle: true,
  };
  const blockers = readinessBlockers(status, readinessFacts);
  const disabledReason = status === "ReadyToList" && blockers.length > 0 ? "Resolve readiness blockers before creating this bundle as Ready to list." : undefined;

  useEffect(() => {
    if (!state.values) return;
    setTitle(state.values.title ?? "");
    setCategory(state.values.category ?? "");
    setStatus((state.values.status as InventoryStatus | undefined) ?? "ReadyToList");
    setEstimatedSalePrice(state.values.estimatedSalePrice ?? "");
    setDescription(state.values.description ?? "");
    setNotes(state.values.notes ?? "");
    setSelected(new Set((state.values.selectedComponentIds ?? "").split("|").filter(Boolean)));
  }, [state.formKey, state.values]);

  function toggle(item: PickerItem) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
    setPicked((current) => {
      const next = new Map(current);
      next.set(item.id, item);
      return next;
    });
  }

  return (
    <form action={action} className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Bundle listing record</CardTitle>
            <CardDescription>This creates one canonical inventory item representing the bundle. It can then be photographed, listed, sold, shipped, and reported like any other item.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="title">Bundle title</Label>
              <Input
                key={`title:${formKey}`}
                id="title"
                name="title"
                required
                placeholder="e.g. Pokémon GX binder lot, 12-card trainer bundle"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                aria-invalid={fieldErrors.title ? "true" : undefined}
              />
              {fieldErrors.title && <p className="text-destructive text-xs">{fieldErrors.title}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="category">Category</Label>
              <NativeSelect id="category" name="category" value={category} onChange={(event) => setCategory(event.target.value)}>
                <option value="">Use dominant category</option>
                {categories.map((category) => <option key={category} value={category}>{category}</option>)}
              </NativeSelect>
              {fieldErrors.category && <p className="text-destructive text-xs">{fieldErrors.category}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="status">Starting stage</Label>
              <NativeSelect id="status" name="status" value={status} onChange={(event) => setStatus(event.target.value as InventoryStatus)}>
                <option value="Draft">Draft</option>
                <option value="NeedsPhotos">Needs photos</option>
                <option value="ReadyToList">Ready to list</option>
              </NativeSelect>
              {fieldErrors.status && <p className="text-destructive text-xs">{fieldErrors.status}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="estimatedSalePrice">Expected bundle sale price</Label>
              <Input
                id="estimatedSalePrice"
                name="estimatedSalePrice"
                type="number"
                min="0"
                step="0.01"
                placeholder={expected > 0 ? String(expected) : undefined}
                value={estimatedSalePrice}
                onChange={(event) => setEstimatedSalePrice(event.target.value)}
                aria-invalid={fieldErrors.estimatedSalePrice ? "true" : undefined}
              />
              {fieldErrors.estimatedSalePrice && <p className="text-destructive text-xs">{fieldErrors.estimatedSalePrice}</p>}
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="description">Bundle description</Label>
              <Textarea
                id="description"
                name="description"
                rows={4}
                placeholder="Describe exactly what is included, condition spread, exclusions, and listing notes."
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Components</CardTitle>
            <CardDescription>Select available unlisted inventory. Components will move to Bundled and stop appearing as individual sale candidates.</CardDescription>
          </CardHeader>
          <CardContent>
            {fieldErrors.componentInventoryItemId && <p className="text-destructive mb-3 text-sm">{fieldErrors.componentInventoryItemId}</p>}
            {[...selected].map((id) => (
              <input key={id} type="hidden" name="componentInventoryItemId" value={id} />
            ))}
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search available items by title, brand or SKU" className="mb-3" />
            {failed ? (
              <p className="text-destructive text-sm">Inventory could not be searched.</p>
            ) : loading && results.length === 0 ? (
              <p className="text-muted-foreground text-sm">Searching…</p>
            ) : results.length === 0 && selectedItems.length === 0 ? (
              <p className="text-muted-foreground rounded-lg border border-dashed p-10 text-center text-sm">No available inventory candidates. Listed/sold/bundled items are intentionally excluded.</p>
            ) : (
              <div className="max-h-[560px] overflow-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/80 text-muted-foreground sticky top-0 border-b text-left text-xs uppercase tracking-wide backdrop-blur">
                    <tr>
                      <th className="px-3 py-2 font-medium">Item</th>
                      <th className="px-3 py-2 font-medium">Stage</th>
                      <th className="px-3 py-2 text-right font-medium">Cost</th>
                      <th className="px-3 py-2 text-right font-medium">Expected</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {[...selectedItems, ...results.filter((item) => !selected.has(item.id))].map((item) => {
                      const checked = selected.has(item.id);
                      return (
                        <tr key={item.id} className={checked ? "bg-brand-50/40" : undefined}>
                          <td className="px-3 py-2">
                            <label className="flex items-start gap-2">
                              <input type="checkbox" checked={checked} onChange={() => toggle(item)} className="mt-1" />
                              <span>
                                <span className="font-medium">{item.title}</span>
                                <span className="text-muted-foreground block text-xs">{[item.category, item.brand, item.location].filter(Boolean).join(" · ") || "No classification"}</span>
                              </span>
                            </label>
                          </td>
                          <td className="text-muted-foreground px-3 py-2">{inventoryStatusLabel(item.status)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(item.cost)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(item.expected)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-lg">Internal notes</CardTitle></CardHeader>
          <CardContent><Textarea key={`notes:${formKey}`} name="notes" rows={3} placeholder="Why these items were bundled, channel notes, exceptions…" value={notes} onChange={(event) => setNotes(event.target.value)} /></CardContent>
        </Card>
      </div>

      <aside className="space-y-4 xl:sticky xl:top-6 xl:self-start">
        <Card className="p-6">
          <p className="text-sm text-muted-foreground">Bundle cost basis</p>
          <p className="mt-2 text-4xl font-semibold tabular-nums">{formatCurrency(cost)}</p>
          <div className="mt-5 space-y-2 border-t pt-4 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Components</span><span>{selectedItems.length}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Expected total</span><span>{formatCurrency(expected)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Projected spread</span><span>{expected > 0 ? formatCurrency(expected - cost) : "—"}</span></div>
          </div>
        </Card>
        <ReadinessChecklist targetStatus={status} facts={readinessFacts} compact />
        {disabledReason && <div className="rounded-lg border border-warning-border bg-warning-surface p-3 text-sm text-warning">{disabledReason}</div>}
        {state.message && <div className="rounded-lg border border-destructive-border bg-destructive-surface p-3 text-sm text-destructive">{state.message}</div>}
        <SubmitButton disabledReason={disabledReason} />
      </aside>
    </form>
  );
}
