export abstract class DomainError extends Error {
  abstract readonly code: string;

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class UpstreamError extends DomainError {
  readonly code = "UPSTREAM";
}

export class ValidationError extends DomainError {
  readonly code = "VALIDATION";

  constructor(
    message: string,
    readonly reason?: string,
  ) {
    super(message);
  }
}
