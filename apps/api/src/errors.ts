import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";

export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    /** Extra fields for the client, next to the code. */
    readonly details: Record<string, number> = {},
  ) {
    super(message);
  }
}

export type ErrorBody = {
  error: { code: string; message: string; reqId: string } & Record<string, unknown>;
};

export function errorHandler(err: FastifyError | Error, req: FastifyRequest, reply: FastifyReply) {
  let status = 500;
  let code = "internal_error";
  let message = "Internal server error";
  let details = {};
  if (err instanceof AppError) {
    status = err.statusCode;
    code = err.code;
    message = err.message;
    details = err.details;
  } else if (err instanceof ZodError) {
    status = 400;
    code = "validation_error";
    message = err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
  } else if ("statusCode" in err && typeof err.statusCode === "number" && err.statusCode < 500) {
    status = err.statusCode;
    code = "bad_request";
    message = err.message;
  }
  if (status >= 500) req.log.error({ err }, "request failed");
  else req.log.warn({ code }, "request rejected");
  const body: ErrorBody = { error: { ...details, code, message, reqId: req.id } };
  return reply.status(status).send(body);
}
