// Krypton fork, November 2026 (owner 2026-10-30, "skills like on upstream exactly. Not only
// tools"): curated WooCommerce skills for the store's own MCP server. Our own text. WooCommerce
// lists three adapter tools (developer.woocommerce.com/docs/features/mcp); the store's
// abilities are found with the discover tool and never hardcoded,
// since their names change between WooCommerce versions.
type CuratedSkill = { name: string; description: string; body: string };

export const SKILLS = [
  {
    name: "woocommerce-order-lookup",
    description:
      "Find a WooCommerce order: status, items, totals, shipping and notes.",
    body: `Read only.

1. mcp-adapter-discover-abilities to see what this store allows (order and order-note abilities).
2. mcp-adapter-get-ability-info for the order query ability before the first call, to use its exact inputs.
3. mcp-adapter-execute-ability with that ability: by order number, or by the customer's email and a date range. If several orders match, list them and ask.
4. The order-notes ability for the order's notes, when the store has it.

Answer with: order number, date, status, items with quantity and price, total and currency, shipping method and city, and the latest notes. Never show the full address, phone or payment details in a shared channel.`,
  },
  {
    name: "woocommerce-update-order-status",
    description:
      "Change a WooCommerce order's status or add a note, after confirming.",
    body: `1. Find the order as in a lookup (discover, get ability info, then execute the order query ability).
2. mcp-adapter-get-ability-info for the order update or note ability; if the store has none, say the connected user cannot change orders and stop.
3. Restate exactly: order number, current status, new status, and the note text if any (a customer note emails the customer). Wait for an explicit yes.
4. mcp-adapter-execute-ability with the update, then query the order again to confirm the new status.

A refunded status here does not move money; say so and point to the store's refund screen. Never change an order the user did not name.`,
  },
  {
    name: "woocommerce-stock-and-prices",
    description:
      "Find low or out-of-stock products; change a product's stock or price.",
    body: `1. mcp-adapter-discover-abilities, then mcp-adapter-get-ability-info for the product query ability.
2. mcp-adapter-execute-ability to list products with their stock status and quantity (search by name or SKU when the user names one).
3. Report low and out-of-stock products first: name, SKU, quantity, regular and sale price.
4. For a change, get the product update ability's info, restate the product and the old and new value (stock or price, with currency), and wait for a yes.
5. Execute the update, then query the product again to confirm.

Change one product at a time unless the user approves a list. Never delete a product from a skill: send the user to the store for that.`,
  },
  {
    name: "woocommerce-sales-digest",
    description:
      "WooCommerce sales digest: revenue, top products, orders needing action.",
    body: `Read only.

1. mcp-adapter-discover-abilities and mcp-adapter-get-ability-info for the order query ability.
2. mcp-adapter-execute-ability for the period (default the last 7 days), paging until every order in it is read.
3. Count orders per status and add up totals per currency (never add different currencies together).
4. List the top five products by quantity from the order items, and the orders still processing or on hold for more than two days.

Output: a short table per currency, the top products, then the orders that need action with their numbers.`,
  },
] as const satisfies readonly CuratedSkill[];
