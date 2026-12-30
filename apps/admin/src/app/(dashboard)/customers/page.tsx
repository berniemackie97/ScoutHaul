import Link from "next/link";
import { Mail, Users, Wallet } from "lucide-react";
import { formatCurrency, formatDate } from "@overhaul/ui";
import { ListSearch, PageHeader } from "@/components/list/list-search";
import { StatCard, StatRow } from "@/components/list/stat-card";
import { getApiClient } from "@/lib/api";
import { refusal } from "@/lib/page-access";

export const dynamic = "force-dynamic";
export const metadata = { title: "Customers" };


export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const refused = await refusal("/customers");
  if (refused) return refused;

  const { q } = await searchParams;
  const api = await getApiClient();
  const { data } = await api.GET("/api/customers", { params: { query: q ? { search: q } : {} } });
  const customers = data ?? [];

  const marketingOptIns = customers.filter((customer) => customer.acceptsMarketing).length;
  const creditLiability = customers.reduce((sum, customer) => sum + (customer.storeCreditBalance ?? 0), 0);

  const kpis = [
    { label: "Customers", value: String(customers.length), detail: q ? `Matching “${q}”` : "Storefront shoppers", icon: Users },
    { label: "Marketing opt-ins", value: String(marketingOptIns), detail: "Consented to marketing", icon: Mail },
    { label: "Store credit liability", value: formatCurrency(creditLiability), detail: "Outstanding customer credit", icon: Wallet },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Commerce"
        title="Customers"
        description="Storefront shoppers, their order history, lifetime value, and store credit."
      />

      <StatRow>
        {kpis.map((kpi) => (
          <StatCard key={kpi.label} label={kpi.label} value={kpi.value} detail={kpi.detail} icon={kpi.icon} />
        ))}
      </StatRow>

      <ListSearch defaultValue={q ?? ""} placeholder="Search by name or email…" />

      {customers.length === 0 ? (
        <div className="bg-muted/20 text-muted-foreground rounded-xl border border-dashed p-12 text-center text-sm">
          {q ? `No customers matching “${q}”.` : "No customers yet."}
        </div>
      ) : (
        <div className="bg-card overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-muted-foreground border-b text-left text-xs uppercase tracking-wide">
              <tr>
                <th className="px-4 py-3 font-medium">Customer</th>
                <th className="px-4 py-3 text-right font-medium">Orders</th>
                <th className="px-4 py-3 text-right font-medium">Lifetime spend</th>
                <th className="px-4 py-3 text-right font-medium">Store credit</th>
                <th className="px-4 py-3 font-medium">Last order</th>
                <th className="px-4 py-3 font-medium">Joined</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {customers.map((customer) => (
                <tr key={customer.id} className="hover:bg-muted/30 transition-colors">
                  <td className="p-0">
                    <Link href={`/customers/${customer.id}`} className="block px-4 py-3">
                      {/* A marketplace buyer has a username, not an email. */}
                      <span className="text-foreground font-medium">{customer.displayName || customer.email || "Buyer"}</span>
                      {customer.displayName && customer.email && (
                        <span className="text-muted-foreground block text-xs">{customer.email}</span>
                      )}
                      {(customer.channels?.length ?? 0) > 0 && (
                        <span className="mt-1 flex flex-wrap gap-1">
                          {customer.channels!.map((channel) => (
                            <span key={channel} className="bg-muted rounded px-1.5 py-0.5 text-[10px] font-medium">
                              {channel}
                            </span>
                          ))}
                        </span>
                      )}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{customer.orderCount}</td>
                  <td className="px-4 py-3 text-right font-medium tabular-nums">{formatCurrency(customer.lifetimeSpend)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{formatCurrency(customer.storeCreditBalance)}</td>
                  <td className="text-muted-foreground px-4 py-3">{formatDate(customer.lastOrderAt)}</td>
                  <td className="text-muted-foreground px-4 py-3">{formatDate(customer.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
