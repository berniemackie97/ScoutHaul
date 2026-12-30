"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";

export type EmbeddedCheckoutSession = {
  clientSecret: string;
  publishableKey: string;
  cartSignature: string;
};

type StripeInstance = {
  createEmbeddedCheckoutPage(options: { fetchClientSecret: () => Promise<string> }): Promise<{
    mount(target: string | HTMLElement): void;
    destroy(): void;
  }>;
};

declare global {
  interface Window {
    Stripe?: (publishableKey: string) => StripeInstance | null;
  }
}

const STRIPE_SRC = "https://js.stripe.com/v3/";
const STRIPE_LOAD_TIMEOUT_MS = 10_000;

let stripeScriptPromise: Promise<void> | null = null;

/**
 * Singleton Stripe.js loader. Concurrent callers share one promise/script tag.
 * A timeout or network failure clears the singleton so the retry UI can try again.
 */
export function loadStripeJs(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.Stripe) return Promise.resolve();
  if (stripeScriptPromise) return stripeScriptPromise;

  stripeScriptPromise = new Promise<void>((resolve, reject) => {
    const fail = (error: Error) => {
      stripeScriptPromise = null;
      reject(error);
    };
    const timer = window.setTimeout(
      () => fail(new Error("Stripe.js took too long to load. Check your connection and try again.")),
      STRIPE_LOAD_TIMEOUT_MS,
    );
    const succeed = () => {
      window.clearTimeout(timer);
      resolve();
    };

    const existing = document.querySelector<HTMLScriptElement>(`script[src="${STRIPE_SRC}"]`);
    if (existing) {
      existing.addEventListener("load", succeed, { once: true });
      existing.addEventListener("error", () => fail(new Error("Stripe.js failed to load.")), { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = STRIPE_SRC;
    script.async = true;
    script.onload = succeed;
    script.onerror = () => fail(new Error("Stripe.js failed to load."));
    document.head.appendChild(script);
  });

  return stripeScriptPromise;
}

/** Warm Stripe.js in the background so clicking Checkout feels instant. Safe to call repeatedly. */
export function preloadStripeJs() {
  void loadStripeJs().catch(() => {
    // Background warm-up only — a failure is surfaced (with retry) when checkout actually mounts.
  });
}

function cleanStripeError(error: unknown) {
  return error instanceof Error ? error.message : "Stripe could not be loaded.";
}

export function EmbeddedStripeCheckout({ session }: { session: EmbeddedCheckoutSession }) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);

  const retry = useCallback(() => {
    setError(null);
    setLoading(true);
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    let destroyed = false;
    let embedded: Awaited<ReturnType<StripeInstance["createEmbeddedCheckoutPage"]>> | null = null;

    async function mountCheckout() {
      setLoading(true);
      try {
        await loadStripeJs();
        if (destroyed) return;
        const stripe = window.Stripe?.(session.publishableKey);
        if (!stripe) throw new Error("Stripe could not be initialized.");
        embedded = await stripe.createEmbeddedCheckoutPage({
          fetchClientSecret: async () => session.clientSecret,
        });
        if (destroyed || !mountRef.current) {
          embedded.destroy();
          return;
        }
        embedded.mount(mountRef.current);
        setLoading(false);
      } catch (err) {
        if (!destroyed) {
          setError(cleanStripeError(err));
          setLoading(false);
        }
      }
    }

    void mountCheckout();
    return () => {
      destroyed = true;
      embedded?.destroy();
    };
  }, [session.clientSecret, session.publishableKey, attempt]);

  if (error) {
    return (
      <div role="alert" className="border border-red-500/25 bg-red-500/10 px-4 py-4 text-sm text-red-700">
        <p>{error}</p>
        <button
          type="button"
          onClick={retry}
          className="mt-3 inline-flex items-center gap-2 border border-red-500/40 px-4 py-2 text-sm font-semibold text-red-700 transition-colors hover:bg-red-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper"
        >
          <RefreshCw className="h-4 w-4" aria-hidden />
          Retry loading payment
        </button>
      </div>
    );
  }

  return (
    <div className="relative min-h-[36rem]">
      {loading ? (
        <div aria-hidden className="absolute inset-0 space-y-4 p-2">
          <div className="h-12 animate-pulse rounded bg-ink/10" />
          <div className="h-12 animate-pulse rounded bg-ink/10" />
          <div className="h-12 animate-pulse rounded bg-ink/10" />
          <div className="h-12 w-1/2 animate-pulse rounded bg-copper/20" />
        </div>
      ) : null}
      <div ref={mountRef} className="relative min-h-[36rem]" />
      <span className="sr-only" role="status">
        {loading ? "Loading secure payment form…" : "Secure payment form loaded."}
      </span>
      {loading ? (
        <span className="sr-only">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        </span>
      ) : null}
    </div>
  );
}
