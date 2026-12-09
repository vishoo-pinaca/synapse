// Errors whose message is written for the person using the app, safe to show as is.

export class UserError extends Error {
  override name = "UserError";
  constructor(message: string, public status = 400) {
    super(message);
  }
}

/** An outside account stopped accepting our access (password change, revoked app, removed user). */
export class ReconnectNeeded extends UserError {
  constructor(public provider: "google" | "slack" | "whatsapp", message?: string) {
    super(message ?? `${provider === "google" ? "Gmail" : provider === "slack" ? "Slack" : "WhatsApp"} needs reconnecting. Open Apps and connect it again.`, 409);
  }
}

/** Slack error codes that mean the token is no longer usable. */
export const SLACK_AUTH_ERRORS = new Set(["token_revoked", "token_expired", "invalid_auth", "account_inactive", "not_authed", "missing_scope"]);
