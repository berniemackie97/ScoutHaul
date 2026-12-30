import type { ReactNode } from "react";
import Link from "next/link";
import type { components } from "@overhaul/api-client";
import { AlertTriangle, ArrowLeft, Info, OctagonAlert } from "lucide-react";
import { Card } from "@overhaul/ui";
import { cents, day, entry, percent, severityTone } from "@/features/tax/tax-format";
import { CollectorForm, CopyValue } from "./worksheet-controls";

type Worksheet = components["schemas"]["SalesTaxWorksheetDto"];
type Lines = components["schemas"]["Dr15Lines"];
type Issue = components["schemas"]["SalesTaxIssueDto"];

export function BackLink() {
  return (
    <Link href="/tax" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm">
      <ArrowLeft className="h-4 w-4" aria-hidden /> Sales tax
    </Link>
  );
}

export function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Card className="p-5 print:break-inside-avoid print:shadow-none">
      <h2 className="font-semibold">{title}</h2>
      {description ? <p className="text-muted-foreground mb-4 mt-1 max-w-3xl text-sm">{description}</p> : <div className="mb-3" />}
      {children}
    </Card>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground bg-muted/20 rounded-lg border border-dashed px-4 py-3 text-sm">{children}</p>;
}

export function Pair({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}

export function Readiness({ issues, periodKey }: { issues: Issue[]; periodKey: string }) {
  const order = { Blocking: 0, Warning: 1, Info: 2 } as const;
  return (
    <Card className="p-5 print:hidden">
      <h2 className="font-semibold">Before you file</h2>
      <ul className="mt-3 space-y-2">
        {[...issues]
          .sort((left, right) => order[left.severity ?? "Info"] - order[right.severity ?? "Info"])
          .map((issue, index) => {
            const severity = issue.severity ?? "Info";
            const Icon = severity === "Blocking" ? OctagonAlert : severity === "Warning" ? AlertTriangle : Info;
            const saleId = issue.saleIds?.[0];
            return (
              <li key={`${issue.code}-${index}`} className={`rounded-lg border px-4 py-3 text-sm ${severityTone[severity]}`}>
                <div className="flex items-start gap-3">
                  <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <div className="flex-1">
                    <p>{issue.message}</p>
                    {saleId ? (
                      <a href={`#sale-${saleId}`} className="text-xs font-medium underline-offset-2 hover:underline">
                        Go to the sale
                      </a>
                    ) : null}
                    {saleId && issue.code === "collector_mismatch" ? (
                      <CollectorForm periodKey={periodKey} saleId={saleId} marketplaceCollected={false} label="Report it myself" />
                    ) : null}
                    {saleId && (issue.code === "reported_marketplace_sale" || issue.code === "collector_unknown") ? (
                      <CollectorForm
                        periodKey={periodKey}
                        saleId={saleId}
                        marketplaceCollected={issue.code === "reported_marketplace_sale"}
                        label={issue.code === "reported_marketplace_sale" ? "Marketplace collected it" : "I collected it; report it"}
                      />
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
      </ul>
    </Card>
  );
}

function Money({ value, label }: { value: number | null | undefined; label: string }) {
  return (
    <span className="inline-flex items-center justify-end gap-1 tabular-nums">
      {value === null || value === undefined ? <span className="text-muted-foreground">n/a</span> : entry(value)}
      {value === null || value === undefined ? null : <CopyValue value={entry(value)} label={label} />}
    </span>
  );
}

export function Dr15({ worksheet, lines }: { worksheet: Worksheet; lines: Lines }) {
  const header = worksheet.header;
  const rows: { key: string; label: string; row: Lines["lineA"]; note?: string }[] = [
    { key: "A", label: "Sales/Services/Electricity", row: lines.lineA },
    { key: "B", label: "Taxable Purchases", row: lines.lineB, note: "Use tax on internet / out-of-state untaxed purchases" },
    { key: "C", label: "Commercial Rentals", row: lines.lineC, note: "Repealed Oct 1, 2025" },
    { key: "D", label: "Transient Rentals", row: lines.lineD },
    { key: "E", label: "Food & Beverage Vending", row: lines.lineE },
  ];
  const right: [string, string, number | undefined][] = [
    ["5", "Total Amount of Tax Due", lines.line5],
    ["6", "Less Lawful Deductions", lines.line6],
    ["7", "Net Tax Due", lines.line7],
    ["8", "Less Est Tax Pd / DOR Cr Memo", lines.line8],
    ["9", "Plus Est Tax Due Current Month", lines.line9],
    ["10", "Amount Due", lines.line10],
    ["11", "Less Collection Allowance (e-file/e-pay only)", lines.line11],
    ["12", "Plus Penalty", lines.line12],
    ["13", "Plus Interest", lines.line13],
    ["14", "Amount Due with Return", lines.line14],
  ];
  const back: [string, string, number | undefined][] = [
    ["15(a)", "Exempt Amount of Items Over $5,000 (included in Column 3)", lines.line15a],
    ["15(b)", "Other Taxable Amounts NOT Subject to Surtax (included in Column 3)", lines.line15b],
    ["15(c)", "Amounts Subject to Surtax at a Rate Different Than Your County Surtax Rate (included in Column 3)", lines.line15c],
    ["15(d)", "Total Amount of Discretionary Sales Surtax Due (included in Column 4)", lines.line15d],
    ["16", "Florida Tax Credit Scholarship Program Motor Vehicle Sales Tax Credits (included in Line 6)", lines.line16],
    ["17", "Taxable Sales/Untaxed Purchases or Uses of Electricity (included in Line A)", lines.line17],
    ["18", "Taxable Sales/Untaxed Purchases of Dyed Diesel Fuel (included in Line A)", lines.line18],
    ["19", "Taxable Sales from Amusement Machines (included in Line A)", lines.line19],
    ["20", "Rural or Urban High Crime Area Job Tax Credits", lines.line20],
    ["21", "Other Authorized Credits", lines.line21],
  ];

  return (
    <Card className="overflow-hidden print:shadow-none">
      <div className="bg-muted/40 grid gap-3 border-b px-5 py-4 text-sm sm:grid-cols-4">
        <Pair label="Certificate number" value={header?.certificateNumber ?? "Not entered"} />
        <Pair label="Business" value={header?.legalName ?? ""} />
        <Pair label="Reporting period" value={`${day(worksheet.period?.start)} – ${day(worksheet.period?.end)}`} />
        <Pair label="Surtax rate" value={`${percent(header?.surtaxRate)} (${header?.county})`} />
      </div>
      <div className="overflow-x-auto px-5 py-4">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="text-muted-foreground text-xs">
            <tr>
              <th className="py-2 text-left font-medium" />
              <th className="py-2 text-right font-medium">1. Gross Sales</th>
              <th className="py-2 text-right font-medium">2. Exempt Sales</th>
              <th className="py-2 text-right font-medium">3. Taxable Amount</th>
              <th className="py-2 text-right font-medium">4. Tax Due</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map(({ key, label, row, note }) => (
              <tr key={key}>
                <td className="py-2 pr-3">
                  <span className="font-medium">{key}.</span> {label}
                  {note ? <span className="text-muted-foreground block text-xs">{note}</span> : null}
                </td>
                <td className="py-2 text-right">{key === "B" ? <span className="text-muted-foreground">n/a</span> : <Money value={row?.gross ?? 0} label={`Line ${key} column 1`} />}</td>
                <td className="py-2 text-right">{key === "B" ? <span className="text-muted-foreground">n/a</span> : <Money value={row?.exempt ?? 0} label={`Line ${key} column 2`} />}</td>
                <td className="py-2 text-right"><Money value={row?.taxable ?? 0} label={`Line ${key} column 3`} /></td>
                <td className="py-2 text-right font-medium"><Money value={row?.taxDue ?? 0} label={`Line ${key} column 4`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-6 border-t px-5 py-4 lg:grid-cols-2">
        <table className="w-full text-sm">
          <tbody className="divide-y">
            {right.map(([number, label, value]) => (
              <tr key={number} className={number === "14" ? "font-semibold" : ""}>
                <td className="w-10 py-1.5 align-top">{number}.</td>
                <td className="py-1.5">{label}</td>
                <td className="py-1.5 text-right"><Money value={value ?? 0} label={`Line ${number}`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="w-full text-sm">
          <tbody className="divide-y">
            {back.map(([number, label, value]) => (
              <tr key={number}>
                <td className="w-12 py-1.5 align-top">{number}</td>
                <td className="text-muted-foreground py-1.5 text-xs">{label}</td>
                <td className="py-1.5 text-right"><Money value={value ?? 0} label={`Line ${number}`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export function Timeliness({ worksheet }: { worksheet: Worksheet }) {
  const timing = worksheet.timeliness;
  if (!timing) return null;
  const segments = timing.interestSegments ?? [];
  return (
    <Card className="p-5 text-sm print:break-inside-avoid">
      <h2 className="font-semibold">{timing.projected ? "If filed as shown" : "As filed"}</h2>
      <dl className="mt-3 grid gap-3 sm:grid-cols-4">
        <Pair label="Filed" value={`${day(timing.filedOn)}${timing.electronic ? " · electronic" : " · paper"}`} />
        <Pair label="Return" value={timing.returnLate ? "Late" : "On time"} />
        <Pair label="Payment" value={timing.paymentLate ? `Late (${timing.interestDays} days)` : "On time"} />
        <Pair label="Collection allowance" value={timing.collectionAllowanceEarned ? "Earned" : "Not earned"} />
      </dl>
      {segments.length > 0 ? (
        <p className="text-muted-foreground mt-3 text-xs">
          Interest:{" "}
          {segments.map((segment) => `${day(segment.from)}–${day(segment.to)} ${segment.days} days × ${segment.dailyFactor} = ${cents(segment.amount)}${segment.estimated ? " (estimated rate)" : ""}`).join("; ")}
          . eServices computes the exact penalty and interest when you file.
        </p>
      ) : null}
      {timing.projected ? (
        <p className="text-muted-foreground mt-2 text-xs">Projection: change &ldquo;If filed on&rdquo; above to see the return on another date.</p>
      ) : null}
    </Card>
  );
}
