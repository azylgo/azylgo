export class RuntimeError extends Error {
  constructor(code, status = 500, options = undefined) {
    super(code, options);
    this.name = "RuntimeError";
    this.code = code;
    this.status = status;
  }
}

export function errorCode(error) {
  return error instanceof RuntimeError ? error.code : "INTERNAL_ERROR";
}

export function httpStatus(error) {
  return error instanceof RuntimeError ? error.status : 500;
}
