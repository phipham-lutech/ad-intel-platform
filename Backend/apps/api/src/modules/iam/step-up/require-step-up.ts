import { applyDecorators, Injectable, UseGuards } from "@nestjs/common";

import { StepUpService } from "./step-up.service";
import { authErrors } from "../auth/auth.errors";

import type { HttpRequest } from "../auth/http";
import type { CanActivate, ExecutionContext } from "@nestjs/common";

@Injectable()
export class StepUpGuard implements CanActivate {
  constructor(private readonly stepUp: StepUpService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const auth = context.switchToHttp().getRequest<HttpRequest>().auth;
    if (!auth) throw authErrors.unauthenticated();
    await this.stepUp.assertActive(auth.sessionId);
    return true;
  }
}

// Place after SessionGuard: answers 401 STEP_UP_REQUIRED unless this session stepped up in the last 10 minutes.
export const RequireStepUp = (): MethodDecorator & ClassDecorator => applyDecorators(UseGuards(StepUpGuard));
