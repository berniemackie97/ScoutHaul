import { CartWorkspace } from "@/components/store/cart-workspace";
import { getInitialCart } from "@/lib/cart-server";

export const metadata = { title: "Checkout", robots: { index: false, follow: true } };
export const dynamic = "force-dynamic";

export default async function Page() {
  const initialCart = await getInitialCart();
  return <CartWorkspace mode="checkout" initialCart={initialCart} />;
}
