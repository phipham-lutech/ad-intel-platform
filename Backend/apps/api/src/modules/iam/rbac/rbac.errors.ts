import { HttpException, HttpStatus } from "@nestjs/common";

export const PERMISSION_DENIED_CODE = "PERMISSION_DENIED";

// permissions lists what would have been enough; it is empty for a route that declares no access rule at all.
export class PermissionDeniedError extends HttpException {
  constructor(permissions: readonly string[]) {
    super({ code: PERMISSION_DENIED_CODE, params: { permissions: [...permissions] } }, HttpStatus.FORBIDDEN);
  }
}
