import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { PgInsightRepository } from "./pg-insight-repository";
import { createAdminUser } from "../iam/auth/cli/admin-provisioner";
import { FAST_SCRYPT } from "../iam/auth/testing/test-app";
import { AppScope } from "../iam/rbac/app-scope";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) console.warn("TEST_DATABASE_URL not set: PgInsightRepository integration tests are skipped");

const TAG = `ai004-${randomUUID().slice(0, 8)}`;
const REVIEWER_EMAIL = "ai004-reviewer@lutech.vn";

suite("PgInsightRepository against Postgres", () => {
  let pool: Pool;
  let repo: PgInsightRepository;
  let reviewerId: string;
  const appA = randomUUID();
  const appB = randomUUID();
  const liftId = randomUUID();

  async function insert(appId: string | null, status = "proposed", createdAt = "now()"): Promise<string> {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO insights (status, scope, statement_code, params, evidence, ai_text_vi, reviewed_by, reviewed_at,
         created_at)
       VALUES ($1, $2::jsonb, 'ATTRIBUTE_VALUE_OUTPERFORMS', $3::jsonb, $5::jsonb, $6, $4::uuid,
         CASE WHEN $4::uuid IS NULL THEN NULL ELSE now() END, ${createdAt})
       RETURNING id::text AS id`,
      [
        status,
        JSON.stringify(appId === null ? { tag: TAG } : { app_id: appId, os: "android", platform: "meta", tag: TAG }),
        JSON.stringify({ attribute: "hook_type", value: "question", tag: TAG }),
        status === "proposed" ? null : reviewerId,
        JSON.stringify({ lift_ids: [liftId], lift: [] }),
        "Hook dạng câu hỏi có Win Rate cao hơn.",
      ],
    );
    return inserted.rows[0]?.id ?? "";
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    repo = new PgInsightRepository(pool);
    const created = await createAdminUser(
      pool,
      { email: REVIEWER_EMAIL, displayName: "AI-004 Reviewer", password: "a long enough password" },
      FAST_SCRYPT,
    );
    const existing = await pool.query<{ id: string }>("SELECT id::text AS id FROM users WHERE email = $1", [
      REVIEWER_EMAIL,
    ]);
    reviewerId = created.status === "created" ? created.userId : (existing.rows[0]?.id ?? "");
  });

  afterEach(async () => {
    await pool.query("DELETE FROM insights WHERE params->>'tag' = $1", [TAG]);
  });

  afterAll(async () => {
    await pool.end();
  });

  it("reads an Insight with its scope, evidence ids and text, only for a scope that covers its App", async () => {
    const id = await insert(appA);
    const found = await repo.findById(id, AppScope.only([appA]));
    expect(found).toMatchObject({
      id,
      status: "proposed",
      scope: { appId: appA, os: "android", platform: "meta" },
      statementCode: "ATTRIBUTE_VALUE_OUTPERFORMS",
      evidenceLiftIds: [liftId],
      aiTextVi: "Hook dạng câu hỏi có Win Rate cao hơn.",
      reviewedBy: null,
      reviewedAt: null,
    });
    expect(await repo.findById(id, AppScope.all())).not.toBeNull();
    expect(await repo.findById(id, AppScope.only([appB]))).toBeNull();
    expect(await repo.findById(id, AppScope.only([]))).toBeNull();
  });

  it("shows an Insight without an App only to a scope that covers every App", async () => {
    const id = await insert(null);
    expect(await repo.findById(id, AppScope.all())).toMatchObject({ scope: { appId: null, os: null, platform: null } });
    expect(await repo.findById(id, AppScope.only([appA]))).toBeNull();
  });

  it("lists newest first, filtered by status and App, in pages that follow each other without gaps", async () => {
    const ids = [
      await insert(appA, "proposed", "now() - interval '3 minutes'"),
      await insert(appA, "confirmed", "now() - interval '2 minutes'"),
      await insert(appB, "proposed", "now() - interval '1 minute'"),
      await insert(appA, "proposed", "now()"),
    ];
    const all = await repo.list(AppScope.all(), { limit: 10 });
    expect(all.map((row) => row.id).filter((id) => ids.includes(id))).toEqual([ids[3], ids[2], ids[1], ids[0]]);
    const proposedA = await repo.list(AppScope.all(), { limit: 10, status: "proposed", appId: appA });
    expect(proposedA.map((row) => row.id)).toEqual([ids[3], ids[0]]);
    const scoped = await repo.list(AppScope.only([appA]), { limit: 10 });
    expect(scoped.map((row) => row.id)).toEqual([ids[3], ids[1], ids[0]]);

    const first = await repo.list(AppScope.only([appA]), { limit: 2 });
    expect(first.map((row) => row.id)).toEqual([ids[3], ids[1], ids[0]]);
    const boundary = first[1];
    const second = await repo.list(AppScope.only([appA]), {
      limit: 2,
      after: { createdKey: boundary?.createdKey ?? "", id: boundary?.id ?? "" },
    });
    expect(second.map((row) => row.id)).toEqual([ids[0]]);
  });

  it("confirms a proposed Insight and stores who reviewed it and when, once", async () => {
    const id = await insert(appA);
    const confirmed = await repo.review(id, "confirmed", reviewerId, AppScope.only([appA]));
    expect(confirmed).toMatchObject({ id, status: "confirmed", reviewedBy: reviewerId });
    expect(confirmed?.reviewedAt).toBeInstanceOf(Date);
    expect(await repo.review(id, "confirmed", reviewerId, AppScope.all())).toBeNull();
  });

  it("retires a proposed or confirmed Insight, never a retired one", async () => {
    const proposed = await insert(appA);
    const confirmed = await insert(appA, "confirmed");
    const retired = await insert(appA, "retired");
    expect(await repo.review(proposed, "retired", reviewerId, AppScope.all())).toMatchObject({ status: "retired" });
    expect(await repo.review(confirmed, "retired", reviewerId, AppScope.all())).toMatchObject({
      status: "retired",
      reviewedBy: reviewerId,
    });
    expect(await repo.review(retired, "retired", reviewerId, AppScope.all())).toBeNull();
  });

  it("does not review an Insight of an App outside the scope", async () => {
    const id = await insert(appB);
    expect(await repo.review(id, "confirmed", reviewerId, AppScope.only([appA]))).toBeNull();
    expect((await repo.findById(id, AppScope.all()))?.status).toBe("proposed");
  });
});
