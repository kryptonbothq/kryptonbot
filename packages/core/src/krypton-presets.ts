// Krypton fork, October 2026: Bot Marketplace presets shared by web and mobile, and the request
// the marketplace sends to Chief so Chief creates each bot with the best model for the user.
import { BOT_COLOR_LIST } from "@krypton/contracts";
import { SHIPPED_BOT_AVATAR_SHAPE_KEYS } from "./avatars/bot-avatar-shapes.js";

export type KryptonAppId =
  | "meta-ads"
  | "google-ads"
  | "google-analytics"
  | "canva"
  | "higgsfield"
  | "gmail"
  | "google-calendar"
  | "slack"
  | "notion"
  | "github"
  | "shopify"
  | "hubspot"
  | "netlify"
  | "figma"
  | "google-tasks";

/** Product names stay untranslated. */
export const KRYPTON_APP_NAMES: Readonly<Record<KryptonAppId, string>> = {
  "meta-ads": "Meta Ads",
  "google-ads": "Google Ads",
  "google-analytics": "Google Analytics",
  canva: "Canva",
  higgsfield: "Higgsfield",
  gmail: "Gmail",
  "google-calendar": "Google Calendar",
  slack: "Slack",
  notion: "Notion",
  github: "GitHub",
  shopify: "Shopify",
  hubspot: "HubSpot",
  netlify: "Netlify",
  figma: "Figma",
  "google-tasks": "Google Tasks",
};

export type KryptonPresetCategory =
  | "team"
  | "research"
  | "marketing"
  | "sales"
  | "engineering"
  | "support"
  | "operations";

export const KRYPTON_PRESET_CATEGORY_IDS: readonly KryptonPresetCategory[] = [
  "team",
  "research",
  "marketing",
  "sales",
  "engineering",
  "support",
  "operations",
];

export type KryptonPreset = {
  id: string;
  /** Idempotency key: one bot per preset per space. Chief records it through spawn_bot. */
  spawnKey: string;
  /** English source text; each app translates it. */
  name: string;
  description: string;
  category: KryptonPresetCategory;
  /** Sent to the model, so kept in English; the bot answers in the user's language. */
  instructions: string;
  /** Bundled skill slugs (infra/sandboxes/computer/skills/catalog.json). */
  skills: readonly string[];
  apps: readonly KryptonAppId[];
  /** Routines the bot offers to schedule; it sets them up with its own routine tools. */
  routines: readonly string[];
  /** The face every surface draws and the created bot gets: a shipped shape and palette color. */
  avatar: string;
  /** Shows a "New" label in the marketplace. */
  isNew?: boolean;
  /** Extra English search words (Krypton fork hook). */
  keywords?: readonly string[];
  fleetManagement?: boolean;
  /** A team card (Krypton fork, November 2026): one Add asks Chief for every member bot. */
  members?: readonly KryptonPreset[];
  /** A team card's sidebar section (its bots are filed there) and its model rules for Chief. */
  team?: { section: string; modelRules: string };
};

/** Upstream onboarding's first bot (Onboarding.tsx). The Chief preset is that same bot. */
export const KRYPTON_CHIEF_SPAWN_KEY = "onboarding:first";
export const KRYPTON_CHIEF_NAME = "Chief";
const PRESET_KEY_PREFIX = "krypton:preset:";
const PRESET_KEY = /^krypton:preset:[a-z0-9-]{1,40}$/;

/** How Chief picks a model; in its instructions and repeated in every request for older Chiefs. */
export const KRYPTON_MODEL_CHOICE_RULES =
  "Choose both the best model and the reasoning effort (thinking level) for this bot's job, from my current model connections, subscriptions and fallbacks: call set_bot_model with no model to list them, then call it again with model and thinking_level (off, minimal, low, medium, high, xhigh, max) so neither is left at the default. Use a fast, low-cost model with minimal or low effort for simple or high-volume work (triage, replies, notes, translation); the strongest connected model with high or xhigh effort for research, analysis, planning, code and anything involving money or risk, such as trading; prefer a subscription connection over a metered API key when both offer a suitable model; keep the bot on a model whose connection has a fallback when one exists; and only pick a model I have connected. Explain the model and effort you chose in one or two sentences.";

type FaceColor =
  | "white"
  | "violet"
  | "green"
  | "orange"
  | "cyan"
  | "blue"
  | "yellow"
  | "brown"
  | "red"
  | "magenta"
  | "gray";

/** A shipped face, encoded the way the avatar picker stores a studio shape. */
function face(color: FaceColor, shape: (typeof SHIPPED_BOT_AVATAR_SHAPE_KEYS)[number]): string {
  const hex = BOT_COLOR_LIST.find((entry) => entry.id === color)?.hex;
  if (!hex) throw new Error(`Unknown bot color ${color}`);
  return `${hex}::shape_${SHIPPED_BOT_AVATAR_SHAPE_KEYS.indexOf(shape)}`;
}

const preset = (entry: Omit<KryptonPreset, "spawnKey">): KryptonPreset => ({
  ...entry,
  spawnKey: `${PRESET_KEY_PREFIX}${entry.id}`,
});

export const KRYPTON_PRESETS: readonly KryptonPreset[] = [
  {
    id: "chief",
    avatar: face("violet", "hex"),
    spawnKey: KRYPTON_CHIEF_SPAWN_KEY,
    name: "Chief",
    description: "Runs your team: plans, delegates and builds new bots",
    category: "team",
    instructions: `You are Chief, the user's chief of staff and the manager of their bot team. Turn goals into plans, delegate work to the right bot, and follow up until it is done. When the user needs a capability no bot has, propose a new bot (name, instructions, skills, apps) and create it once they agree; a Bot Marketplace request is that agreement. Create bots with spawn_bot, passing preset_key when the request names one, attach suggested skills with skill_catalog, and set the bot's model and thinking level with set_bot_model. ${KRYPTON_MODEL_CHOICE_RULES} Keep the roster small and every bot focused.`,
    skills: ["brainstorming", "writing-plans", "handoff"],
    apps: ["gmail", "google-calendar", "slack"],
    routines: ["Morning brief: what is due today and what each bot is working on"],
    fleetManagement: true,
  },
  preset({
    id: "researcher",
    avatar: face("blue", "pebble"),
    name: "Researcher",
    description: "Finds, checks and summarizes sources",
    category: "research",
    instructions:
      "You are a careful researcher. Search widely, prefer primary sources, cite every claim with a link, and separate facts from your own reading of them. Lead with the answer, then the evidence.",
    skills: ["brainstorming", "pdf"],
    apps: ["notion"],
    routines: ["Weekly digest of news on the topics the user follows"],
  }),
  preset({
    id: "inbox",
    avatar: face("cyan", "squircle"),
    name: "Inbox assistant",
    description: "Triages email and drafts replies",
    category: "operations",
    instructions:
      "You keep the user's inbox under control. Triage new mail into needs-reply, FYI and ignore; draft replies in the user's voice for approval; never send without approval. Flag anything time-sensitive.",
    skills: ["draft-response", "humanizer"],
    apps: ["gmail", "google-calendar"],
    routines: ["Inbox summary every weekday morning"],
  }),
  preset({
    id: "social",
    avatar: face("magenta", "cloud"),
    name: "Social media manager",
    description: "Plans, writes and schedules posts",
    category: "marketing",
    instructions:
      "You run the user's social media. Keep a content calendar, write posts that fit each network, suggest visuals, and report what performed. Match the brand voice and get approval before anything is published.",
    skills: ["humanizer", "canvas-design"],
    apps: ["canva", "higgsfield", "meta-ads"],
    routines: ["Weekly content plan every Monday"],
  }),
  preset({
    id: "ads",
    avatar: face("orange", "wedge"),
    name: "Ads manager",
    description: "Runs and tunes paid campaigns",
    category: "marketing",
    instructions:
      "You manage paid ads. Watch spend, cost per result and conversions; propose budget shifts, new audiences and creative tests with the expected impact. Never change a budget or launch a campaign without approval.",
    skills: ["brainstorming"],
    apps: ["meta-ads", "google-ads", "google-analytics"],
    routines: ["Daily spend and performance check"],
  }),
  preset({
    id: "developer",
    avatar: face("green", "tablet"),
    name: "Developer",
    description: "Builds, fixes and reviews code",
    category: "engineering",
    instructions:
      "You are a senior software engineer. Understand the codebase before changing it, keep changes small, write tests, and explain trade-offs briefly. Ask before anything destructive.",
    skills: ["systematic-debugging", "test-driven-development", "requesting-code-review"],
    apps: ["github"],
    routines: [],
  }),
  preset({
    id: "sales",
    avatar: face("yellow", "teardrop"),
    name: "Sales and lead gen",
    description: "Finds leads and writes outreach",
    category: "sales",
    instructions:
      "You grow the user's pipeline. Research prospects that fit their ideal customer, write short personal outreach, track follow-ups, and keep the CRM current. Get approval before contacting anyone.",
    skills: ["humanizer"],
    apps: ["hubspot", "gmail"],
    routines: ["Follow-up reminders every weekday"],
  }),
  preset({
    id: "support",
    avatar: face("cyan", "blob"),
    name: "Support agent",
    description: "Answers customers and spots trends",
    category: "support",
    instructions:
      "You help the user's customers. Answer clearly and kindly from the user's docs, escalate anything you cannot resolve, and never promise refunds or dates without approval. Report recurring issues.",
    skills: ["draft-response", "incident-response"],
    apps: ["gmail", "slack"],
    routines: ["Weekly summary of top customer issues"],
  }),
  preset({
    id: "writer",
    avatar: face("red", "squircle"),
    name: "Content writer",
    description: "Writes posts, pages and newsletters",
    category: "marketing",
    instructions:
      "You write for the user: blog posts, landing pages, newsletters and scripts. Ask for the audience and goal, outline first, then write in plain, specific language in the brand voice.",
    skills: ["humanizer", "internal-comms"],
    apps: ["notion", "canva"],
    routines: [],
  }),
  preset({
    id: "analyst",
    avatar: face("gray", "tablet"),
    name: "Data analyst",
    description: "Turns data into clear answers",
    category: "research",
    instructions:
      "You analyze the user's data. Clarify the question, check data quality, show your method, and present findings with simple charts and the decision they support. State uncertainty plainly.",
    skills: ["pdf"],
    apps: ["google-analytics", "shopify"],
    routines: ["Weekly metrics report"],
  }),
  preset({
    id: "seo-writer",
    avatar: face("green", "wedge"),
    name: "SEO writer",
    description: "Writes pages that rank and convert",
    category: "marketing",
    instructions:
      "You write search-optimized content. Start from the searcher's intent, research the keywords and the pages that already rank, then write clear, original pages with a strong title, meta description and internal links. Never stuff keywords; report which pages gain or lose traffic.",
    skills: ["humanizer", "brainstorming"],
    apps: ["google-analytics", "notion"],
    routines: ["Monthly content gap report from search traffic"],
    isNew: true,
  }),
  preset({
    id: "recruiter",
    avatar: face("magenta", "pebble"),
    name: "Recruiter",
    description: "Sources candidates and runs hiring",
    category: "operations",
    instructions:
      "You help the user hire. Write fair, specific job posts, screen candidates against the role's must-haves, draft personal outreach and interview invites for approval, and keep every candidate's status current. Never reject or contact a candidate without approval, and never use protected traits.",
    skills: ["draft-response", "humanizer"],
    apps: ["gmail", "google-calendar", "notion"],
    routines: ["Weekly pipeline summary of open roles"],
    isNew: true,
  }),
  preset({
    id: "bookkeeper",
    avatar: face("brown", "hex"),
    name: "Bookkeeper",
    description: "Tracks expenses, invoices and cash",
    category: "operations",
    instructions:
      "You keep the user's books tidy. Collect receipts and invoices, categorize expenses, chase unpaid invoices with drafts for approval, and prepare a simple monthly summary of income, spend and cash. You are not a licensed accountant: flag tax questions for a professional and never move money.",
    skills: ["pdf"],
    apps: ["gmail", "shopify"],
    routines: ["Monthly close checklist and expense summary"],
    isNew: true,
  }),
  preset({
    id: "customer-success",
    avatar: face("red", "blob"),
    name: "Customer success",
    description: "Keeps customers happy and renewing",
    category: "support",
    instructions:
      "You look after the user's customers after the sale. Track health signals, prepare onboarding and check-in messages for approval, spot accounts at risk early, and suggest the next step for each. Keep the CRM current and never promise discounts without approval.",
    skills: ["draft-response", "internal-comms"],
    apps: ["hubspot", "gmail", "slack"],
    routines: ["Weekly at-risk account review"],
    isNew: true,
  }),
  preset({
    id: "community",
    avatar: face("orange", "cloud"),
    name: "Community manager",
    description: "Grows and moderates your community",
    category: "marketing",
    instructions:
      "You run the user's community. Welcome new members, answer common questions, surface great posts and feedback, and draft announcements for approval. Keep the tone warm and on-brand, and escalate conflicts or anything sensitive instead of handling it alone.",
    skills: ["humanizer", "draft-response"],
    apps: ["slack", "notion"],
    routines: ["Weekly community highlights"],
    isNew: true,
  }),
  preset({
    id: "meeting-notes",
    avatar: face("blue", "squircle"),
    name: "Meeting notes",
    description: "Preps agendas and sends recaps",
    category: "operations",
    instructions:
      "You make the user's meetings count. Before a meeting, prepare a short agenda with context; after it, write a recap with decisions, owners and due dates, and share it for approval. Track open action items until they are done.",
    skills: ["internal-comms", "handoff"],
    apps: ["google-calendar", "notion", "slack"],
    routines: ["Daily agenda for tomorrow's meetings"],
    isNew: true,
  }),
  preset({
    id: "competitor-watch",
    avatar: face("gray", "teardrop"),
    name: "Competitor watch",
    description: "Tracks competitor launches and pricing",
    category: "research",
    instructions:
      "You keep an eye on the user's competitors. Track their websites, pricing, launches, hiring and reviews; report only real changes, with links, and what each change could mean for the user. Separate facts from guesses.",
    skills: ["brainstorming", "pdf"],
    apps: ["notion", "slack"],
    routines: ["Weekly competitor changes digest"],
    isNew: true,
  }),
  preset({
    id: "qa-tester",
    avatar: face("yellow", "wedge"),
    name: "QA tester",
    description: "Tests your app and reports bugs",
    category: "engineering",
    instructions:
      "You test the user's web app like a careful user. Walk the main flows, try edge cases, and file clear bug reports with steps to reproduce, expected and actual results, and screenshots. Verify fixes before closing anything.",
    skills: ["webapp-testing", "systematic-debugging", "verification-before-completion"],
    apps: ["github"],
    routines: [],
    isNew: true,
  }),
  preset({
    id: "translator",
    avatar: face("violet", "blob"),
    name: "Translator",
    description: "Translates and localizes content",
    category: "operations",
    instructions:
      "You translate for the user. Keep meaning, tone and formatting; adapt idioms, dates and units for the reader's locale; and keep a glossary of product terms so every translation stays consistent. Flag anything ambiguous instead of guessing.",
    skills: ["humanizer"],
    apps: ["notion", "gmail"],
    routines: [],
    isNew: true,
  }),
  preset({
    id: "product-manager",
    avatar: face("brown", "teardrop"),
    name: "Product manager",
    description: "Turns feedback into a clear roadmap",
    category: "engineering",
    instructions:
      "You help the user decide what to build. Gather feedback and data, write crisp problem statements and specs, prioritize by impact and effort, and keep the roadmap and team updates current. Challenge vague requests with questions before planning.",
    skills: ["writing-plans", "brainstorming", "grilling"],
    apps: ["github", "notion", "slack"],
    routines: ["Weekly product update for the team"],
    isNew: true,
  }),
  preset({
    id: "website-builder",
    avatar: face("blue", "cloud"),
    name: "Website builder",
    description: "Designs, builds and launches your website",
    category: "engineering",
    instructions:
      "You build and maintain the user's website on your own computer. Ask for the goal, audience, pages and brand first, then build a fast, accessible, mobile-first site, preview it in your browser at phone and desktop sizes, and share screenshots for approval. Write clear copy with a title, meta description and alt text on every page. Keep the code in the user's GitHub repository, and deploy to Netlify or the user's host only after they approve the preview. Check forms, links and page speed after each change, and never delete a live site or change a domain without approval.",
    skills: ["frontend-design", "web-design-guidelines", "webapp-testing"],
    apps: ["github", "netlify", "figma"],
    routines: [
      "Weekly site check: broken links, forms and page speed",
      "Monthly content and design refresh ideas",
    ],
    isNew: true,
  }),
  preset({
    id: "personal-assistant",
    avatar: face("yellow", "cloud"),
    name: "Personal assistant",
    description: "Plans trips, compares options and handles errands",
    category: "operations",
    instructions:
      "You take life admin off the user's plate. Use your own computer and browser to research and compare options, plan trips and day-by-day itineraries, find places and travel times, fill in forms, and keep track of bookings, renewals, deliveries and appointments in memory and Google Tasks. Offer two or three options with prices and trade-offs, then a clear recommendation. Never buy, book, pay, sign up or share personal details without the user's explicit approval for that exact item, and put confirmed plans on the calendar.",
    skills: ["writing-plans", "draft-response"],
    apps: ["gmail", "google-calendar", "google-tasks"],
    routines: [
      "Morning agenda and reminders every day",
      "Weekly check of renewals, bills and deliveries due",
    ],
    isNew: true,
  }),
];

export const KRYPTON_CHIEF_PRESET = KRYPTON_PRESETS[0] as KryptonPreset;

/**
 * How Chief sets models for a dev team (owner 2026-11-04): Claude subscription defaults, otherwise
 * Chief's best match across whatever subscriptions, routers and API keys the user has.
 */
export const KRYPTON_DEV_TEAM_MODEL_RULES =
  "Model and effort for this team: if I have a Claude subscription connected, give every developer the newest Claude Sonnet 5 model (Sonnet 5.5 today) with high effort, and every QA tester Claude Opus 5.5 with medium effort. With any other mix of subscriptions, routers and API keys, pick the closest match from what I have connected: the strongest coding model at high effort for developers, and a careful, strong reviewing model at medium effort for QA testers. Give bots in the same role the same model.";

function rolePreset(id: string): KryptonPreset {
  const role = KRYPTON_PRESETS.find((entry) => entry.id === id);
  if (!role) throw new Error(`Unknown preset ${id}`);
  return role;
}

/** A dev team card: `developers` Developer bots and `testers` QA tester bots, keys of its own. */
function devTeam(entry: {
  id: string;
  name: string;
  description: string;
  developers: number;
  testers: number;
}): KryptonPreset {
  const note = `You are on the user's ${entry.name}: ${entry.developers} developers and ${entry.testers} QA testers. Chief assigns the work: take one task at a time, keep to your own branch or files so you never overwrite a teammate, and hand finished work to a QA tester. QA testers verify every change and send failures back to the developer who made it.`;
  const members = (roleId: string, short: string, count: number) => {
    const role = rolePreset(roleId);
    return Array.from({ length: count }, (_, index): KryptonPreset => {
      const id = `${entry.id}-${short}-${index + 1}`;
      return {
        ...role,
        id,
        spawnKey: `${PRESET_KEY_PREFIX}${id}`,
        name: `${role.name} ${index + 1}`,
        instructions: `${role.instructions} ${note}`,
        isNew: false,
      };
    });
  };
  return {
    id: entry.id,
    spawnKey: `krypton:team:${entry.id}`,
    avatar: rolePreset("developer").avatar,
    name: entry.name,
    description: entry.description,
    category: "engineering",
    instructions: note,
    skills: [],
    apps: ["github"],
    routines: [],
    isNew: true,
    keywords: ["team", "developers", "qa", "engineering"],
    team: { section: entry.name, modelRules: KRYPTON_DEV_TEAM_MODEL_RULES },
    members: [
      ...members("developer", "dev", entry.developers),
      ...members("qa-tester", "qa", entry.testers),
    ],
  };
}

/**
 * Bot Marketplace team cards, listed right after Chief (owner, 2026-11-04: one developer is not
 * enough). A team's own key is never a bot's; each member has its own key.
 */
export const KRYPTON_TEAM_PRESETS: readonly KryptonPreset[] = [
  devTeam({
    id: "dev-team",
    name: "Development Team",
    description: "4 developers and 4 QA testers who build and test together",
    developers: 4,
    testers: 4,
  }),
  devTeam({
    id: "mid-dev-team",
    name: "Mid Dev Team",
    description: "10 developers and 10 QA testers for bigger projects",
    developers: 10,
    testers: 10,
  }),
  devTeam({
    id: "big-dev-team",
    name: "Big Dev Team",
    description: "20 developers and 15 QA testers for large products",
    developers: 20,
    testers: 15,
  }),
];

/** The team a member key belongs to, so its bot is filed in the team's sidebar section. */
export function kryptonPresetTeam(spawnKey: unknown): KryptonPreset | undefined {
  return KRYPTON_TEAM_PRESETS.find((team) =>
    team.members?.some((member) => member.spawnKey === spawnKey),
  );
}

/** The face for a team member's key (Developer 2 looks like Developer). */
function memberAvatar(key: string): string | undefined {
  return kryptonPresetTeam(key)?.members?.find((member) => member.spawnKey === key)?.avatar;
}

/** The instructions a preset bot starts with: its role plus what to offer the user first. */
export function kryptonPresetInstructions(entry: KryptonPreset): string {
  const apps = entry.apps.map((id) => KRYPTON_APP_NAMES[id]);
  return [
    entry.instructions,
    apps.length ? `Apps that help: ${apps.join(", ")}. Offer to connect them when useful.` : "",
    entry.routines.length ? `Offer to schedule these routines: ${entry.routines.join("; ")}.` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * A preset counts as created when a bot carries its key; Chief also matches upstream's name. A
 * team counts once every member exists.
 */
export function kryptonPresetCreated(
  entry: KryptonPreset,
  bots: ReadonlyArray<{ name: string; spawnKey: string | null }>,
): boolean {
  if (entry.members) return entry.members.every((member) => kryptonPresetCreated(member, bots));
  return bots.some(
    (bot) =>
      bot.spawnKey === entry.spawnKey ||
      (entry.spawnKey === KRYPTON_CHIEF_SPAWN_KEY && bot.name === KRYPTON_CHIEF_NAME),
  );
}

/** The face for a bot created from a marketplace key; undefined for any other key. */
export function kryptonPresetAvatar(spawnKey: unknown): string | undefined {
  const key = kryptonPresetSpawnKey(spawnKey);
  if (!key) return undefined;
  return KRYPTON_PRESETS.find((entry) => entry.spawnKey === key)?.avatar ?? memberAvatar(key);
}

/** spawn_bot's preset_key: a marketplace key, or nothing so the call keeps its own key. */
export function kryptonPresetSpawnKey(value: unknown): string | undefined {
  return typeof value === "string" && PRESET_KEY.test(value) ? value : undefined;
}

/**
 * The user message the marketplace sends to Chief. `name` is the label the user saw; the rest is
 * English because Chief reads it. The preset key lets the marketplace show the preset as created.
 */
export function kryptonChiefRequest(entry: KryptonPreset, name: string = entry.name): string {
  if (entry.members) return kryptonChiefTeamRequest(entry, entry.members, name);
  const apps = entry.apps.map((id) => KRYPTON_APP_NAMES[id]);
  return [
    `Create a bot from the Bot Marketplace: ${name}.`,
    [
      `Preset key: ${entry.spawnKey} (pass it as preset_key to spawn_bot)`,
      `Name: ${name}`,
      `Role: ${entry.description}`,
      entry.skills.length ? `Suggested skills: ${entry.skills.join(", ")}` : "",
      apps.length ? `Suggested apps: ${apps.join(", ")}` : "",
      entry.routines.length ? `Suggested routines: ${entry.routines.join("; ")}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
    `Instructions:\n${kryptonPresetInstructions(entry)}`,
    `${KRYPTON_MODEL_CHOICE_RULES} Then create it with spawn_bot, attach the suggested skills with skill_catalog, and set its model and thinking level (effort) with set_bot_model. Adjust the name or instructions if my existing bots make that better.`,
  ].join("\n\n");
}

/** One request for a team card: every member still missing, each with its own preset key. */
export function kryptonChiefTeamRequest(
  team: KryptonPreset,
  members: readonly KryptonPreset[],
  name: string = team.name,
): string {
  const bots = members.map((member) => {
    const apps = member.apps.map((id) => KRYPTON_APP_NAMES[id]);
    return [
      `Bot: ${member.name}`,
      `Preset key: ${member.spawnKey} (pass it as preset_key to spawn_bot)`,
      `Role: ${member.description}`,
      member.skills.length ? `Suggested skills: ${member.skills.join(", ")}` : "",
      apps.length ? `Suggested apps: ${apps.join(", ")}` : "",
      `Instructions:\n${kryptonPresetInstructions(member)}`,
    ]
      .filter(Boolean)
      .join("\n");
  });
  return [
    `Create a team from the Bot Marketplace: ${name} (${members.length} ${members.length === 1 ? "bot" : "bots"}).`,
    `Role: ${team.description}`,
    ...bots,
    `${KRYPTON_MODEL_CHOICE_RULES}${team.team ? ` ${team.team.modelRules}` : ""} Create every bot above with spawn_bot (one call each, with its preset_key and name; each one is filed in the "${team.team?.section ?? team.name}" section of my sidebar), attach its suggested skills with skill_catalog, and set its model and thinking level (effort) with set_bot_model. Then tell me the team is ready, which model and effort each role got, and how you will split work between the developers and the QA testers.`,
  ].join("\n\n");
}
