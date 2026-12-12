import { DEAD_LETTER_QUEUE_NAME } from "./dead-letter";

describe("dead letter queue", () => {
  it("has a BullMQ safe name that is not one of the spec 8.2 queues", () => {
    expect(DEAD_LETTER_QUEUE_NAME).toBe("dead-letter");
  });
});
