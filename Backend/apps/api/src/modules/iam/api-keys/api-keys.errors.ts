import { HttpException, HttpStatus } from "@nestjs/common";

export const API_KEY_NOT_FOUND_CODE = "API_KEY_NOT_FOUND";

export const apiKeyErrors = {
  notFound: (): HttpException => new HttpException({ code: API_KEY_NOT_FOUND_CODE }, HttpStatus.NOT_FOUND),
};
