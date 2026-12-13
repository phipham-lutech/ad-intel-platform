import { describeAccessCacheContract } from "./testing/access-cache-contract";
import { MemoryAccessCache } from "./testing/memory-access-cache";

describeAccessCacheContract("memory", () => Promise.resolve({ cache: new MemoryAccessCache() }));
