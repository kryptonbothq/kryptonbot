// Added for the Krypton fork, November 2026: when Integrations lists the WooCommerce row.
const WOO_TERMS = ["woocommerce", "woo", "shop", "store", "ecommerce", "wordpress"];

/** Does an Integrations search or category chip list the WooCommerce row? */
export const wooCommerceListed = (query: string, category: string | null) => {
  const needle = query.trim().toLowerCase();
  return (
    (!category || category === "sales") &&
    (!needle || WOO_TERMS.some((term) => term.startsWith(needle) || needle.startsWith(term)))
  );
};
