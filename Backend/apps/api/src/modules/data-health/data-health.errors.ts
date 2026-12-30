import { HttpException, HttpStatus } from "@nestjs/common";

export const DATA_HEALTH_CODES = {
  anomalyHoldNotFound: "ANOMALY_HOLD_NOT_FOUND",
  anomalyHoldAlreadyReleased: "ANOMALY_HOLD_ALREADY_RELEASED",
  reconcileAlreadyQueued: "RECONCILE_ALREADY_QUEUED",
  adAccountNotFound: "AD_ACCOUNT_NOT_FOUND",
  keyNotFound: "KEY_NOT_FOUND",
} as const;

export type DataHealthCode = (typeof DATA_HEALTH_CODES)[keyof typeof DATA_HEALTH_CODES];

export class DataHealthError extends HttpException {
  constructor(code: DataHealthCode, status: HttpStatus, params?: Record<string, unknown>) {
    super(params === undefined ? { code } : { code, params }, status);
  }
}

export const dataHealthErrors = {
  holdNotFound: (): DataHealthError => new DataHealthError(DATA_HEALTH_CODES.anomalyHoldNotFound, HttpStatus.NOT_FOUND),
  holdAlreadyReleased: (): DataHealthError =>
    new DataHealthError(DATA_HEALTH_CODES.anomalyHoldAlreadyReleased, HttpStatus.CONFLICT),
  reconcileAlreadyQueued: (): DataHealthError =>
    new DataHealthError(DATA_HEALTH_CODES.reconcileAlreadyQueued, HttpStatus.CONFLICT),
  adAccountNotFound: (): DataHealthError =>
    new DataHealthError(DATA_HEALTH_CODES.adAccountNotFound, HttpStatus.NOT_FOUND),
  keyNotFound: (): DataHealthError => new DataHealthError(DATA_HEALTH_CODES.keyNotFound, HttpStatus.NOT_FOUND),
};
