// Anomaly Hold blocking is off by default: a suspicious hour is written as its source returned it. The Release action
// only exists while the backend runs with ANOMALY_BLOCKING=true, which the build passes as VITE_ANOMALY_BLOCKING.
export const anomalyBlockingEnabled = (): boolean => import.meta.env.VITE_ANOMALY_BLOCKING === "true";
