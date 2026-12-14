import { Module } from "@nestjs/common";

import { FORMULA_REPOSITORY } from "./formula.repository";
import { FormulasController } from "./formulas.controller";
import { FormulaService } from "./formulas.service";
import { PgFormulaRepository } from "./pg-formula-repository";
import { AuthModule, PG_POOL } from "../iam/auth/auth.module";

import type { Pool } from "pg";

@Module({
  imports: [AuthModule],
  controllers: [FormulasController],
  providers: [
    FormulaService,
    { provide: FORMULA_REPOSITORY, useFactory: (pool: Pool) => new PgFormulaRepository(pool), inject: [PG_POOL] },
  ],
})
export class FormulasModule {}
