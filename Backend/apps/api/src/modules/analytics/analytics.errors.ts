import { HttpException, HttpStatus } from "@nestjs/common";

export const ANALYTICS_UNAVAILABLE_CODE = "ANALYTICS_UNAVAILABLE";
export const CAMPAIGN_NOT_FOUND_CODE = "CAMPAIGN_NOT_FOUND";
export const CREATIVE_NOT_FOUND_CODE = "CREATIVE_NOT_FOUND";
export const APP_NOT_FOUND_CODE = "APP_NOT_FOUND";

// Any failure to get a usable answer from data-core: not configured, unreachable, slow, refused, or an answer that
// breaks the contract. The Frontend shows one message for all of them, so the reason stays in the log.
export class AnalyticsUnavailableError extends HttpException {
  constructor() {
    super({ code: ANALYTICS_UNAVAILABLE_CODE }, HttpStatus.SERVICE_UNAVAILABLE);
  }
}

export class CampaignNotFoundError extends HttpException {
  constructor() {
    super({ code: CAMPAIGN_NOT_FOUND_CODE }, HttpStatus.NOT_FOUND);
  }
}

export class CreativeNotFoundError extends HttpException {
  constructor() {
    super({ code: CREATIVE_NOT_FOUND_CODE }, HttpStatus.NOT_FOUND);
  }
}

export class AppNotFoundError extends HttpException {
  constructor() {
    super({ code: APP_NOT_FOUND_CODE }, HttpStatus.NOT_FOUND);
  }
}
