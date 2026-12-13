import { SetMetadata } from "@nestjs/common";

export const ALLOW_PENDING_TWO_FACTOR = "adintel:allow-pending-two-factor";

// Marks a route that a user who must enrol in 2FA but has not yet done so may still call.
export const AllowPendingTwoFactor = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ALLOW_PENDING_TWO_FACTOR, true);
