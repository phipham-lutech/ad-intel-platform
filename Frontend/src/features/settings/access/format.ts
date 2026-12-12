const REPORTING_TIME_ZONE = "Asia/Ho_Chi_Minh";

const dateTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: REPORTING_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export const formatDateTime = (iso: string): string => {
  const instant = new Date(iso);
  return Number.isNaN(instant.getTime()) ? iso : dateTime.format(instant).replace(",", "");
};

export const dayStartIso = (day: string): string => `${day}T00:00:00+07:00`;
export const dayEndIso = (day: string): string => `${day}T23:59:59+07:00`;
