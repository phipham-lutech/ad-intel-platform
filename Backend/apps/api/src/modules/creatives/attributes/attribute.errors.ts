import { HttpException, HttpStatus } from "@nestjs/common";

export const ATTRIBUTE_CODES = {
  creativeNotFound: "CREATIVE_NOT_FOUND",
  valueNotInCatalog: "ATTRIBUTE_VALUE_NOT_IN_CATALOG",
  valueInvalid: "ATTRIBUTE_VALUE_INVALID",
  namingInvalid: "NAMING_CONVENTION_INVALID",
  namingNotFound: "NAMING_CONVENTION_NOT_FOUND",
  adAccountNotFound: "AD_ACCOUNT_NOT_FOUND",
  catalogValueExists: "ATTRIBUTE_VALUE_EXISTS",
} as const;

export type AttributeCode = (typeof ATTRIBUTE_CODES)[keyof typeof ATTRIBUTE_CODES];

export class AttributeError extends HttpException {
  constructor(code: AttributeCode, status: HttpStatus, params?: Record<string, unknown>) {
    super(params === undefined ? { code } : { code, params }, status);
  }
}

export const attributeErrors = {
  creativeNotFound: (): AttributeError => new AttributeError(ATTRIBUTE_CODES.creativeNotFound, HttpStatus.NOT_FOUND),
  valueNotInCatalog: (attribute: string, value: string): AttributeError =>
    new AttributeError(ATTRIBUTE_CODES.valueNotInCatalog, HttpStatus.BAD_REQUEST, { attribute, value }),
  valueInvalid: (attribute: string, reason: string): AttributeError =>
    new AttributeError(ATTRIBUTE_CODES.valueInvalid, HttpStatus.BAD_REQUEST, { attribute, reason }),
  namingInvalid: (issue: string, field?: number): AttributeError =>
    new AttributeError(
      ATTRIBUTE_CODES.namingInvalid,
      HttpStatus.BAD_REQUEST,
      field === undefined ? { issue } : { issue, field },
    ),
  namingNotFound: (): AttributeError => new AttributeError(ATTRIBUTE_CODES.namingNotFound, HttpStatus.NOT_FOUND),
  adAccountNotFound: (): AttributeError => new AttributeError(ATTRIBUTE_CODES.adAccountNotFound, HttpStatus.NOT_FOUND),
  catalogValueExists: (attribute: string, value: string): AttributeError =>
    new AttributeError(ATTRIBUTE_CODES.catalogValueExists, HttpStatus.CONFLICT, { attribute, value }),
};
