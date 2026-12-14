import { HttpException, HttpStatus } from "@nestjs/common";

export const IDENTITY_CODES = {
  creativeNotFound: "CREATIVE_NOT_FOUND",
  mediaNotInCreative: "PLATFORM_MEDIA_NOT_IN_CREATIVE",
  splitEmptiesCreative: "SPLIT_EMPTIES_CREATIVE",
} as const;

export type IdentityCode = (typeof IDENTITY_CODES)[keyof typeof IDENTITY_CODES];

export class IdentityError extends HttpException {
  constructor(code: IdentityCode, status: HttpStatus, params?: Record<string, unknown>) {
    super(params === undefined ? { code } : { code, params }, status);
  }
}

export const identityErrors = {
  creativeNotFound: (): IdentityError => new IdentityError(IDENTITY_CODES.creativeNotFound, HttpStatus.NOT_FOUND),
  mediaNotInCreative: (mediaIds: string[]): IdentityError =>
    new IdentityError(IDENTITY_CODES.mediaNotInCreative, HttpStatus.UNPROCESSABLE_ENTITY, {
      platform_media_ids: mediaIds,
    }),
  splitEmptiesCreative: (): IdentityError =>
    new IdentityError(IDENTITY_CODES.splitEmptiesCreative, HttpStatus.UNPROCESSABLE_ENTITY),
};
