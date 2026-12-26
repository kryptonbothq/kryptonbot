// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { createKeyedListeners } from "@krypton/core";
import { createContext } from "react";

export const ComposerOfferContext = createContext<((text: string) => void) | null>(null);

const offers = createKeyedListeners<string>();

/** Starter prompts from outside the thread can also reach an already mounted composer. */
export const offerComposerText = offers.emit;
export const subscribeComposerOffer = offers.subscribe;
