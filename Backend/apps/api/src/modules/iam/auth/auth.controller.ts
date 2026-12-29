import { Body, Controller, HttpStatus, Inject, Req, Res, UseGuards } from "@nestjs/common";

import { AUTH_OPTIONS } from "./auth.config";
import { CurrentAuth, SessionGuard } from "./auth.guard";
import { AuthService } from "./auth.service";
import { clearSessionCookies, readSessionId, writeSessionCookies } from "./cookies";
import {
  LoginRequest,
  ChangePasswordRequest,
  Session,
  SetAvatarRequest,
} from "../../../openapi/contract/auth.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { Authenticated, Public } from "../rbac/access.decorators";
import { AllowPendingTwoFactor } from "../two-factor/allow-pending-two-factor";

import type { AuthOptions } from "./auth.config";
import type { AuthContext, HttpReply, HttpRequest } from "./http";

@ContractTag("auth")
@Controller("auth")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(AUTH_OPTIONS) private readonly options: AuthOptions,
  ) {}

  @AllowPendingTwoFactor()
  @Public()
  @Endpoint.post("login", {
    operationId: "login",
    summary: "Log in with email and password",
    response: Session,
    status: HttpStatus.OK,
    public: true,
  })
  async login(
    @Body() body: LoginRequest,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) reply: HttpReply,
  ): Promise<Session> {
    const result = await this.auth.login(body, readSessionId(request));
    writeSessionCookies(reply, result.sessionId, result.session.csrf_token, this.options);
    return result.session;
  }

  @UseGuards(SessionGuard)
  @AllowPendingTwoFactor()
  @Authenticated()
  @Endpoint.post("logout", { operationId: "logout", summary: "End the current session" })
  async logout(@CurrentAuth() auth: AuthContext, @Res({ passthrough: true }) reply: HttpReply): Promise<void> {
    await this.auth.logout(auth);
    clearSessionCookies(reply, this.options);
  }

  @UseGuards(SessionGuard)
  @AllowPendingTwoFactor()
  @Authenticated()
  @Endpoint.get("me", { operationId: "getMe", summary: "Current user and CSRF token", response: Session })
  me(@CurrentAuth() auth: AuthContext): Promise<Session> {
    return this.auth.me(auth);
  }

  @UseGuards(SessionGuard)
  @Authenticated()
  @Endpoint.post("password", { operationId: "changePassword", summary: "Change own password" })
  changePassword(@CurrentAuth() auth: AuthContext, @Body() body: ChangePasswordRequest): Promise<void> {
    return this.auth.changePassword(auth, body);
  }

  @UseGuards(SessionGuard)
  @Authenticated()
  @Endpoint.put("avatar", { operationId: "setAvatar", summary: "Choose own preset avatar, or null for initials" })
  setAvatar(@CurrentAuth() auth: AuthContext, @Body() body: SetAvatarRequest): Promise<void> {
    return this.auth.setAvatar(auth, body);
  }
}
