import type { Session } from "./sessions";
import { MINUTE } from "./time";

const RECENT = 15 * MINUTE;

/** Sensitive actions need a sign-in from the last 15 minutes, so a borrowed or stolen session can't do them. */
export const signedInRecently = (session: Session, now = Date.now()) => now - Date.parse(session.createdAt) < RECENT;
