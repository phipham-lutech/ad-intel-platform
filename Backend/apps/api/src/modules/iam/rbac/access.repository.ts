export const ACCESS_REPOSITORY = Symbol("ACCESS_REPOSITORY");

// The raw parts of FR-IAM-05 and FR-IAM-06 for one active user. Nothing is combined here: AccessService applies
// role union grants minus revokes, or the whole catalog for a Super Admin, in one place.
export interface AccessRecord {
  superAdmin: boolean;
  rolePermissions: string[];
  grants: string[];
  revokes: string[];
  allApps: boolean;
  appIds: string[];
}

export interface AccessRepository {
  // Null when the user does not exist or is disabled.
  loadAccessRecord(userId: string): Promise<AccessRecord | null>;
}
