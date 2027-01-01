namespace HaulScout.Application.Sync;

/// <summary>The kinds of sync issue, each with the title and fix a person sees when the agent sends none.</summary>
public static class SyncIssueCodes
{
    public const string Rejected = "REJECTED";
    public const string FieldMissing = "FIELD_MISSING";
    public const string PhotoFetch = "PHOTO_FETCH";
    public const string SiteChanged = "SITE_CHANGED";
    public const string Network = "NETWORK";
    public const string Challenge = "CHALLENGE";
    public const string CancelledAfterSale = "CANCELLED_AFTER_SALE";
    public const string OrderAmounts = "ORDER_AMOUNTS";
    public const string RefundImportRequired = "REFUND_IMPORT_REQUIRED";
    public const string PartialScan = "PARTIAL_SCAN";
    public const string RunFailed = "RUN_FAILED";
    public const string Other = "OTHER";

    public const int DetailLimit = 4000;
    public const int SnapshotLimit = 16000;

    public static (string Title, string? Fix) Describe(string? code) => (code ?? Other) switch
    {
        Rejected => ("Record refused", "Open the record, correct what the message names, then retry."),
        FieldMissing => ("Detail missing from a record", "Retry reads the record's own page, which usually carries it."),
        PhotoFetch => ("Photo not saved", "Retry later; the photo link usually still works."),
        SiteChanged => ("Page could not be read", "The marketplace changed its pages. Update the extension; the raw page is kept."),
        Network => ("Could not reach the marketplace", "Retry; it backs off on its own."),
        Challenge => ("Security check", "Open the marketplace in this browser, complete the check, then resume."),
        CancelledAfterSale => ("Cancelled after it was recorded", "Settle the cancellation in Imports -> Orders (reverse & restock, or keep with a reason)."),
        OrderAmounts => ("Order fees or tax need review", "Open the order to confirm its fees and sales tax, or resolve if the marketplace amount is expected."),
        RefundImportRequired => ("Refund needs report import", "Import the marketplace's order or sales report under Imports to record this refund, then resolve."),
        PartialScan => ("Scan stopped early by design", "Nothing to do: the next scan carries on from here."),
        RunFailed => ("Scan failed", "Retry. If it fails the same way again, the detail below says where."),
        _ => ("Sync issue", null),
    };

    /// <summary>A kind for an issue an older agent sent without one, read from its wording.</summary>
    public static string Classify(string? code, string message, bool rejected)
    {
        if (!string.IsNullOrWhiteSpace(code))
        {
            return code.Trim().ToUpperInvariant();
        }

        string text = message.ToLowerInvariant();
        if (text.Contains("picture") || text.Contains("photo"))
        {
            return PhotoFetch;
        }

        if (text.Contains("next scan") || text.Contains("next time") || text.Contains("than one scan reads"))
        {
            return PartialScan;
        }

        if (text.Contains("in time") || text.Contains("could not be reached") || text.Contains("timed out"))
        {
            return Network;
        }

        if (text.Contains("cancelled") && text.Contains("recorded"))
        {
            return CancelledAfterSale;
        }

        if (text.Contains("refund") && text.Contains("report"))
        {
            return RefundImportRequired;
        }

        if (text.Contains("sales tax") || text.Contains("order total") || text.Contains("ledger shows fees") || text.Contains("fees are left pending"))
        {
            return OrderAmounts;
        }

        return rejected ? Rejected : text.Contains("could not be read") || text.Contains("no id") ? FieldMissing : Other;
    }

    /// <summary>Reclassifies legacy OTHER rows when a clearer category applies.</summary>
    public static string Effective(string? code, string message, bool rejected) =>
        string.IsNullOrWhiteSpace(code) || string.Equals(code, Other, StringComparison.OrdinalIgnoreCase)
            ? Classify(null, message, rejected)
            : code.Trim().ToUpperInvariant();
}
