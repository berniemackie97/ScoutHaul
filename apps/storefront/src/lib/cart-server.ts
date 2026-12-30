import { cookies } from "next/headers";
import { STORE } from "./store";
import { CART_COOKIE } from "./storefront-proxy";
import type { Cart } from "./commerce";

/** SSR cart snapshot for /cart and /checkout so first paint has real line items, not a spinner. */
export async function getInitialCart(): Promise<Cart | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(CART_COOKIE)?.value;
    const headers = new Headers({ Accept: "application/json", "X-HaulScout-Store": STORE.domain });
    if (token) headers.set("X-HaulScout-Cart", token);
    const response = await fetch(`${STORE.apiBaseUrl}/api/storefront/cart`, { headers, cache: "no-store" });
    if (!response.ok) return null;
    return (await response.json()) as Cart;
  } catch {
    return null;
  }
}
