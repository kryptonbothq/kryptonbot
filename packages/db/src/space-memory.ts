// Krypton fork, October 2026: team rules seeded into every new space's shared memory.

/**
 * Shared memory (scope "user", MEMORY.md) every new space starts with. Every bot reads it each
 * turn; the owner edits or deletes the rules in Settings → Memory, or asks the manager to.
 */
export const DEFAULT_SPACE_MEMORY = `# Space memory

Preferences and context kept within this space live here.

## Team rules
- Memory: save only facts you have verified, as one dated line with its source, for example "2026-10-06: backups run at 02:00 (checked with crontab -l)". Send anything you have not verified to the manager as "Facts to save"; the manager checks it before saving.
- Skills: only the manager creates or changes skills, and only after a procedure has worked on real tasks, ideally twice. Other bots suggest skill ideas to the manager.
- The manager is Chief, the space's first bot, unless the owner names another.
`;
