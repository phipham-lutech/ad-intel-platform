import { applyDecorators, Delete, Get, HttpCode, HttpException, HttpStatus, Patch, Post, Put } from "@nestjs/common";
import { ApiDefaultResponse, ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";

import { ErrorResponse } from "./common.dto";

import type { Type } from "@nestjs/common";

export const SESSION_COOKIE = "adintel_session";
export const CSRF_COOKIE = "adintel_csrf";
export const CSRF_HEADER = "X-CSRF-Token";
export const NOT_IMPLEMENTED_CODE = "NOT_IMPLEMENTED";

type Method = "get" | "post" | "put" | "patch" | "delete";

const ROUTE_DECORATORS: Record<Method, (path?: string) => MethodDecorator> = {
  get: Get,
  post: Post,
  put: Put,
  patch: Patch,
  delete: Delete,
};

export interface EndpointOptions {
  operationId: string;
  summary: string;
  response?: Type | [Type];
  status?: HttpStatus;
  public?: boolean;
  params?: Record<string, { format?: "uuid" | "date"; description?: string }>;
}

function securityFor(method: Method, isPublic: boolean): Record<string, string[]>[] {
  if (isPublic) return [];
  if (method === "get") return [{ session: [] }];
  return [{ session: [], csrf: [] }];
}

function defaultStatus(method: Method, response: EndpointOptions["response"]): HttpStatus {
  if (response === undefined) return HttpStatus.NO_CONTENT;
  return method === "post" ? HttpStatus.CREATED : HttpStatus.OK;
}

function endpoint(method: Method, path: string, options: EndpointOptions): MethodDecorator {
  const status = options.status ?? defaultStatus(method, options.response);
  const responseType = Array.isArray(options.response) ? options.response[0] : options.response;
  const decorators: (MethodDecorator | ClassDecorator)[] = [
    ROUTE_DECORATORS[method](path),
    HttpCode(status),
    ApiOperation({
      operationId: options.operationId,
      summary: options.summary,
      security: securityFor(method, options.public ?? false),
    }),
    responseType === undefined
      ? ApiResponse({ status, description: "No content" })
      : ApiResponse({ status, description: "Success", type: responseType, isArray: Array.isArray(options.response) }),
    ApiDefaultResponse({ type: ErrorResponse, description: "Error: { code, params }" }),
  ];
  for (const [name, param] of Object.entries(options.params ?? {})) {
    decorators.push(
      ApiParam({
        name,
        required: true,
        schema: { type: "string", ...(param.format === undefined ? {} : { format: param.format }) },
        ...(param.description === undefined ? {} : { description: param.description }),
      }),
    );
  }
  return applyDecorators(...decorators);
}

export const Endpoint = {
  get: (path: string, options: EndpointOptions): MethodDecorator => endpoint("get", path, options),
  post: (path: string, options: EndpointOptions): MethodDecorator => endpoint("post", path, options),
  put: (path: string, options: EndpointOptions): MethodDecorator => endpoint("put", path, options),
  patch: (path: string, options: EndpointOptions): MethodDecorator => endpoint("patch", path, options),
  delete: (path: string, options: EndpointOptions): MethodDecorator => endpoint("delete", path, options),
};

export const ContractTag = ApiTags;

export function notImplemented(inputs?: Record<string, unknown>): never {
  throw new HttpException({ code: NOT_IMPLEMENTED_CODE }, HttpStatus.NOT_IMPLEMENTED, { cause: inputs });
}
