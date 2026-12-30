"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, CreditCard, Loader2, MapPin, ShieldCheck, ShoppingBag, Truck } from "lucide-react";
import { money, type Cart, type CheckoutResult } from "@/lib/commerce";
import { CartLineRow } from "@/components/store/cart-line-row";
import {
  EmbeddedStripeCheckout,
  preloadStripeJs,
  type EmbeddedCheckoutSession,
} from "@/components/store/stripe-embedded-checkout";

type Props = {
  mode: "cart" | "checkout";
  initialCart?: Cart | null;
};

export function CartWorkspace({ mode, initialCart = null }: Props) {
  const router = useRouter();
  const autoStarted = useRef(false);
  const paymentRef = useRef<HTMLElement>(null);
  const [cart, setCart] = useState<Cart | null>(initialCart);
  const [loading, setLoading] = useState(initialCart === null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [checkingOut, setCheckingOut] = useState(false);
  const [embeddedCheckout, setEmbeddedCheckout] = useState<EmbeddedCheckoutSession | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Warm Stripe.js on mount so clicking Checkout mounts the payment form without a cold script fetch.
  useEffect(() => {
    preloadStripeJs();
  }, []);

  useEffect(() => {
    if (initialCart !== null) return;
    const controller = new AbortController();
    void loadCart(controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const unavailableLines = useMemo(() => cart?.lines.filter((line) => !line.isAvailable) ?? [], [cart]);
  const canCheckout = Boolean(cart && cart.lines.length > 0 && unavailableLines.length === 0);
  const cartSignature = useMemo(() => signatureForCart(cart), [cart]);
  const hasFreeShipping = cart?.estimatedShippingAmount === 0;
  const remainingForFreeShipping =
    cart?.freeShippingThreshold && !hasFreeShipping ? Math.max(0, cart.freeShippingThreshold - cart.subtotal) : 0;

  useEffect(() => {
    if (embeddedCheckout && embeddedCheckout.cartSignature !== cartSignature) {
      setEmbeddedCheckout(null);
    }
  }, [cartSignature, embeddedCheckout]);

  // Wrapped so the auto-start effect below can list it as a dependency without a new identity on
  // every render. It has to be defined above that effect: the dependency array is evaluated during
  // render, so a `const` declared further down would be in its temporal dead zone.
  const checkout = useCallback(async () => {
    if (checkingOut || embeddedCheckout) return;
    setCheckingOut(true);
    setError(null);
    try {
      const response = await fetch("/api/checkout", {
        method: "POST",
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error(await response.text());
      const result = (await response.json()) as CheckoutResult;
      if (result.clientSecret && result.publishableKey) {
        setEmbeddedCheckout({ clientSecret: result.clientSecret, publishableKey: result.publishableKey, cartSignature });
        setCheckingOut(false);
        return;
      }
      if (!result.checkoutUrl) throw new Error("Checkout did not return a payment link.");
      window.location.assign(result.checkoutUrl);
    } catch (err) {
      setError(cleanError(err));
      setCheckingOut(false);
    }
  }, [checkingOut, embeddedCheckout, cartSignature]);

  useEffect(() => {
    if (mode !== "checkout" || loading || !canCheckout || checkingOut || embeddedCheckout || autoStarted.current) return;
    if (new URLSearchParams(window.location.search).get("start") !== "1") return;
    autoStarted.current = true;
    void checkout();
  }, [mode, loading, canCheckout, checkingOut, embeddedCheckout, checkout]);

  // Once the embedded Stripe form mounts, bring it into view. It renders below the order summary, so without this
  // the shopper is left staring at the summary while the payment form sits offscreen further down the page.
  useEffect(() => {
    if (embeddedCheckout) {
      paymentRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [embeddedCheckout]);

  async function loadCart(signal?: AbortSignal) {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/cart", {
        cache: "no-store",
        credentials: "same-origin",
        signal,
      });
      if (!response.ok) throw new Error(await response.text());
      setCart((await response.json()) as Cart);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(cleanError(err));
    } finally {
      setLoading(false);
    }
  }

  async function removeLine(storeListingId: string) {
    const previous = cart;
    setBusyId(storeListingId);
    setError(null);
    // Optimistic removal; rolled back below if the API refuses.
    if (previous) {
      const optimistic: Cart = {
        ...previous,
        lines: previous.lines.filter((line) => line.storeListingId !== storeListingId),
        subtotal: previous.lines
          .filter((line) => line.storeListingId !== storeListingId)
          .reduce((sum, line) => sum + line.unitPrice, 0),
      };
      setCart(optimistic);
      window.dispatchEvent(new CustomEvent<Cart>("haulscout:cart-changed", { detail: optimistic }));
    }
    try {
      const response = await fetch(`/api/cart/lines/${encodeURIComponent(storeListingId)}`, {
        method: "DELETE",
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error(await response.text());
      const nextCart = (await response.json()) as Cart;
      setCart(nextCart);
      setEmbeddedCheckout(null);
      window.dispatchEvent(new CustomEvent<Cart>("haulscout:cart-changed", { detail: nextCart }));
    } catch (err) {
      if (previous) {
        setCart(previous);
        window.dispatchEvent(new CustomEvent<Cart>("haulscout:cart-changed", { detail: previous }));
      }
      setError(cleanError(err));
    } finally {
      setBusyId(null);
    }
  }

  const title = mode === "checkout" ? "Review your order" : "Your cart";
  const eyebrow = mode === "checkout" ? "Secure checkout" : "Cart";
  const body =
    mode === "checkout"
      ? "Next you will confirm delivery, tax, and payment through Stripe secure checkout."
      : "One-of-one items stay available until checkout reserves them. If a line becomes unavailable, remove it and continue.";
  const checkoutLabel = checkingOut
    ? "Opening secure checkout"
    : mode === "cart"
      ? "Review checkout"
      : embeddedCheckout
        ? "Checkout loaded below"
        : "Pay securely with Stripe";

  return (
    <div className="mx-auto max-w-6xl px-6 py-12 pb-32 md:py-16 lg:pb-16">
      {/* Cart updates and errors are announced without stealing focus. */}
      <div aria-live="polite" className="sr-only">
        {loading
          ? "Loading cart"
          : cart
            ? `${cart.lines.length} ${cart.lines.length === 1 ? "item" : "items"} in cart. Subtotal ${money(cart.subtotal)}.`
            : ""}
      </div>

      <div className="flex flex-col gap-4 border-b border-rule pb-8 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.24em] text-copper">{eyebrow}</p>
          <h1 className="mt-2 font-heading text-4xl font-semibold tracking-[-0.02em] text-ink">{title}</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-slate">{body}</p>
        </div>
        <Link
          href="/products"
          className="inline-flex items-center gap-2 border border-rule px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:border-copper hover:text-copper focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper"
        >
          Keep shopping
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>

      {error && !(cart && cart.lines.length > 0) ? (
        <p role="alert" className="mt-6 border border-red-500/25 bg-red-500/10 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      {loading ? (
        <div className="mt-10 grid gap-8 lg:grid-cols-[1fr_24rem]" role="status" aria-label="Loading cart">
          <div className="space-y-4">
            {[0, 1].map((i) => (
              <div key={i} className="flex gap-4 border border-rule p-4">
                <div className="aspect-square w-28 animate-pulse rounded bg-ink/10" />
                <div className="flex-1 space-y-3 py-2">
                  <div className="h-5 w-2/3 animate-pulse rounded bg-ink/10" />
                  <div className="h-4 w-24 animate-pulse rounded bg-ink/10" />
                </div>
              </div>
            ))}
          </div>
          <div className="h-72 animate-pulse rounded bg-ink/10" />
          <span className="sr-only">Loading cart</span>
        </div>
      ) : cart && cart.lines.length > 0 ? (
        <div className="mt-10 grid gap-8 lg:grid-cols-[1fr_24rem]">
          {mode === "checkout" ? (
            <section className="border border-copper/30 bg-copper/[0.06] p-5 lg:col-span-2">
              <h2 className="font-heading text-2xl font-semibold text-ink">Secure checkout handoff</h2>
              <div className="mt-4 grid gap-3 text-sm text-slate md:grid-cols-3">
                <div className="flex gap-2">
                  <CreditCard className="mt-0.5 h-4 w-4 shrink-0 text-copper" aria-hidden />
                  <span>Stripe collects payment details. Card data never touches this site.</span>
                </div>
                <div className="flex gap-2">
                  <Truck className="mt-0.5 h-4 w-4 shrink-0 text-copper" aria-hidden />
                  <span>Shipping address and delivery option are selected before payment.</span>
                </div>
                <div className="flex gap-2">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-copper" aria-hidden />
                  <span>Local pickup appears when available. Tax is calculated by Stripe.</span>
                </div>
              </div>
            </section>
          ) : null}

          <section aria-label="Cart items" className="divide-y divide-rule border border-rule bg-background">
            {cart.lines.map((line) => (
              <CartLineRow
                key={line.storeListingId}
                line={line}
                busy={busyId === line.storeListingId}
                disabled={checkingOut}
                onRemove={removeLine}
              />
            ))}
          </section>

          <aside aria-label="Order summary" className="h-fit border border-rule bg-surface p-6 lg:sticky lg:top-28">
            <h2 className="font-heading text-2xl font-semibold text-ink">Order summary</h2>
            <dl className="mt-6 space-y-3 border-b border-rule pb-5 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-slate">Item subtotal</dt>
                <dd className="font-semibold tabular-nums text-ink">{money(cart.subtotal)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate">Shipping</dt>
                <dd className="text-right text-slate">{cart.shippingSummary ?? "Confirmed before payment"}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate">Tax</dt>
                <dd className="text-right text-slate">Calculated at checkout</dd>
              </div>
            </dl>
            <div className="mt-5 flex justify-between gap-4 font-heading text-xl font-semibold text-ink">
              <span>{mode === "checkout" ? "Item subtotal" : "Due before tax"}</span>
              <span className="tabular-nums">{money(cart.subtotal)}</span>
            </div>

            {remainingForFreeShipping > 0 ? (
              <p className="mt-4 border border-copper/25 bg-copper/[0.06] px-3 py-2 text-sm tabular-nums text-slate">
                Add {money(remainingForFreeShipping)} more for free shipping.
              </p>
            ) : hasFreeShipping ? (
              <p className="mt-4 border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800">
                This order has free shipping.
              </p>
            ) : null}

            {unavailableLines.length > 0 ? (
              <p role="alert" className="mt-4 text-sm text-red-700">
                Remove unavailable lines before checkout.
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="mt-4 border border-red-500/25 bg-red-500/10 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            ) : null}

            <button
              type="button"
              onClick={mode === "cart" ? () => router.push("/checkout") : checkout}
              disabled={!canCheckout || checkingOut || Boolean(embeddedCheckout)}
              className="mt-6 flex w-full items-center justify-center gap-2 bg-copper px-6 py-3.5 text-sm font-semibold uppercase tracking-[0.12em] text-background transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper disabled:cursor-not-allowed disabled:opacity-60"
            >
              {checkingOut ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  Opening secure checkout
                </>
              ) : (
                <>
                  {checkoutLabel}
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </>
              )}
            </button>

            <ul className="mt-6 space-y-3 text-sm text-slate">
              <li className="flex gap-2">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-copper" aria-hidden />
                Payment is handled by Stripe secure checkout.
              </li>
              <li className="flex gap-2">
                <Truck className="mt-0.5 h-4 w-4 shrink-0 text-copper" aria-hidden />
                Shipping and local pickup options are selected during checkout.
              </li>
            </ul>
          </aside>

          {mode === "checkout" && embeddedCheckout ? (
            <section ref={paymentRef} aria-label="Payment" className="border border-rule bg-background p-3 sm:p-5 lg:col-span-2">
              <h2 className="mb-4 font-heading text-2xl font-semibold text-ink">Payment</h2>
              <EmbeddedStripeCheckout session={embeddedCheckout} />
            </section>
          ) : null}

          {/* Mobile sticky summary — the desktop aside is far down the page on a phone. */}
          <div className="fixed inset-x-0 bottom-0 z-40 border-t border-rule bg-background/95 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/85 lg:hidden">
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-slate">Subtotal</p>
                <p className="font-heading text-lg font-semibold tabular-nums text-ink">{money(cart.subtotal)}</p>
              </div>
              <button
                type="button"
                onClick={mode === "cart" ? () => router.push("/checkout") : checkout}
                disabled={!canCheckout || checkingOut || Boolean(embeddedCheckout)}
                className="inline-flex items-center gap-2 bg-copper px-5 py-3 text-sm font-semibold uppercase tracking-[0.1em] text-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper disabled:cursor-not-allowed disabled:opacity-60"
              >
                {checkingOut ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                {mode === "cart" ? "Checkout" : embeddedCheckout ? "Loaded below" : "Pay now"}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-10 flex min-h-80 flex-col items-center justify-center border border-rule bg-surface px-6 text-center">
          <ShoppingBag className="h-10 w-10 text-copper" aria-hidden />
          <h2 className="mt-4 font-heading text-2xl font-semibold text-ink">Your cart is empty.</h2>
          <p className="mt-2 max-w-md text-sm text-slate">Browse the floor and add one-of-one finds when you are ready.</p>
          <Link
            href="/products"
            className="mt-6 inline-flex items-center gap-2 bg-copper px-6 py-3 text-sm font-semibold uppercase tracking-[0.12em] text-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper"
          >
            Shop now
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
      )}
    </div>
  );
}

function signatureForCart(cart: Cart | null) {
  return (cart?.lines ?? [])
    .map((line) => `${line.storeListingId}:${line.unitPrice}:${line.isAvailable}`)
    .sort()
    .join("|");
}

function cleanError(error: unknown) {
  const raw = error instanceof Error ? error.message : "Something went wrong.";
  try {
    const parsed = JSON.parse(raw) as { title?: string; detail?: string };
    return parsed.detail || parsed.title || raw;
  } catch {
    return raw.replace(/^"|"$/g, "") || "Something went wrong.";
  }
}
