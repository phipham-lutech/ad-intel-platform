import { Injectable, Module } from "@nestjs/common";
import { tap } from "rxjs";

import { CreativeReadCache } from "./creative-read.cache";

import type { CallHandler, ExecutionContext, NestInterceptor } from "@nestjs/common";
import type { Observable } from "rxjs";

// For a route that changes Creatives or their Attributes: the next read of the list shows the change. It clears on an
// error too, because a request can fail after part of its change was stored.
@Injectable()
export class ClearsCreativeReads implements NestInterceptor {
  constructor(private readonly cache: CreativeReadCache) {}

  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const clear = (): void => {
      this.cache.clear();
    };
    return next.handle().pipe(tap({ next: clear, error: clear }));
  }
}

@Module({ providers: [CreativeReadCache, ClearsCreativeReads], exports: [CreativeReadCache, ClearsCreativeReads] })
export class CreativeReadModule {}
