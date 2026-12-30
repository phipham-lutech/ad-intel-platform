import { z } from "zod";

// How many operations a day a platform allows one quota group (GOOGLE_ADS_DAILY_OPERATIONS). Google sets it by the
// access level of the Google Cloud project: 2,880 on Explorer, 15,000 on Basic, "unlimited" on Standard. Unset means
// nobody has told us, which is treated as limited.
export const dailyOperationsSchema = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.union([z.literal("unlimited"), z.coerce.number().int().min(1)]).optional(),
);
