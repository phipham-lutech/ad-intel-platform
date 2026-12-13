// A Graph path for an Ad Account always starts with act_; the job carries the external id of ad_accounts, which may or
// may not have it.
export function accountPath(accountId: string): string {
  return accountId.startsWith("act_") ? accountId : `act_${accountId}`;
}
