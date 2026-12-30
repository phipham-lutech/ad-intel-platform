import { Injectable, Module } from "@nestjs/common";
import { tap } from "rxjs";

import { AnalyticsReadCache } from "./analytics-read.cache";

import type { CallHandler, ExecutionContext, NestInterceptor } from "@nestjs/common";
import type { Observable } from "rxjs";

// For a route that changes what the overview and the lists show (a Creative, its Attributes, an App or a mapping): the
// next read asks data-core again. It clears on an error too, because a request can fail after part of its change was
// stored.
@Injectable()
export class ClearsAnalyticsReads implements NestInterceptor {
  constructor(private readonly cache: AnalyticsReadCache) {}

  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const clear = (): void => {
      this.cache.clear();
    };
    return next.handle().pipe(tap({ next: clear, error: clear }));
  }
}

@Module({ providers: [AnalyticsReadCache, ClearsAnalyticsReads], exports: [AnalyticsReadCache, ClearsAnalyticsReads] })
export class AnalyticsReadModule {}
