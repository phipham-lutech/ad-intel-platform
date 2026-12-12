import { useMe } from "../../app/api";

export const EDIT_ATTRIBUTES = "creatives.edit_attributes";
export const MERGE_SPLIT = "creatives.merge_split";

export interface CreativePermissions {
  canEdit: boolean;
  canMerge: boolean;
}

export const useCreativePermissions = (): CreativePermissions => {
  const permissions = useMe().data?.permissions ?? [];
  return { canEdit: permissions.includes(EDIT_ATTRIBUTES), canMerge: permissions.includes(MERGE_SPLIT) };
};
