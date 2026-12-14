import { HttpException, HttpStatus } from "@nestjs/common";

export const FORMULA_CODES = {
  formulaVersionNotFound: "FORMULA_VERSION_NOT_FOUND",
  formulaVersionNotDraft: "FORMULA_VERSION_NOT_DRAFT",
  appNotFound: "APP_NOT_FOUND",
} as const;

export type FormulaCode = (typeof FORMULA_CODES)[keyof typeof FORMULA_CODES];

export class FormulaError extends HttpException {
  constructor(code: FormulaCode, status: HttpStatus, params?: Record<string, unknown>) {
    super(params === undefined ? { code } : { code, params }, status);
  }
}

export const formulaErrors = {
  notFound: (): FormulaError => new FormulaError(FORMULA_CODES.formulaVersionNotFound, HttpStatus.NOT_FOUND),
  notDraft: (status: string): FormulaError =>
    new FormulaError(FORMULA_CODES.formulaVersionNotDraft, HttpStatus.CONFLICT, { status }),
  appNotFound: (): FormulaError => new FormulaError(FORMULA_CODES.appNotFound, HttpStatus.NOT_FOUND),
};
