import { UnrecoverableError } from "bullmq";

// The dead letter queue recognises a final failure by the error name "UnrecoverableError", and BullMQ gives a subclass
// its own class name, so every stop error of the Google puller sets the name back.
abstract class GoogleStopError extends UnrecoverableError {
  constructor(message: string) {
    super(message);
    this.name = "UnrecoverableError";
  }
}

// Stops every job of the credential until it works again (see credential-recovery) or an admin replaces it.
export class GoogleCredentialError extends GoogleStopError {
  constructor(
    readonly code: string,
    readonly credentialId: string | null,
    readonly detail?: string,
  ) {
    super(`google credential ${credentialId ?? "(none)"} cannot be used: ${code}${detail ? ` — ${detail}` : ""}`);
  }
}

// Google answered with something retrying cannot fix: no access (403), a query it rejects (400) or an answer larger
// than the client accepts.
export class GoogleRequestError extends GoogleStopError {
  constructor(
    readonly reason: "access_denied" | "bad_request" | "bad_response" | "response_too_large",
    readonly httpStatus: number | null,
    detail?: string,
  ) {
    const status = httpStatus === null ? "" : ` (HTTP ${String(httpStatus)})`;
    super(`google ads request failed: ${reason}${status}${detail ? ` — ${detail}` : ""}`);
  }
}

// A row without its keys cannot be placed on any Reporting Hour; the same answer comes back on every retry.
export class DeliveryRowError extends GoogleStopError {
  constructor(index: number) {
    super(`google delivery row ${String(index)} has no campaign, ad or segment date`);
  }
}
