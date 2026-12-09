-- Krypton, 2026-11-12: the account's "Protect the computer's browser and screen" switch (owner
-- ruling 2026-11-12). Off for every account, new and existing; an account without a settings row
-- reads as off too. Additive only; upstream tables keep their shape.
-- A row may now hold only this switch, so the sleep choice may be unset (null keeps the default).
ALTER TABLE "krypton_computer_settings" ALTER COLUMN "sleepWhenIdle" DROP NOT NULL;
ALTER TABLE "krypton_computer_settings" ADD COLUMN "computerProtection" BOOLEAN NOT NULL DEFAULT false;
