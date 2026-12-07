export function apiErrorStatus(code: string): number {
  return ["SIGNING_WORKER_NOT_READY","SIGNING_NETWORK_UNAVAILABLE"].includes(code) ? 503 : code === "BODY_TOO_LARGE" ? 413 : [
      "AUTH_REQUIRED",
      "INVALID_API_KEY",
      "INVALID_SIGNING_LINK",
    ].includes(code)
      ? 401
      : ["ACCESS_DENIED", "ADMIN_REQUIRED", "SCOPE_DENIED"].includes(code)
        ? 403
        : [
              "VERSION_CONFLICT",
              "DELIVERY_MODE_CONFLICT",
              "CANCELLATION_NOT_SUPPORTED_FOR_STATE",
              "IDEMPOTENCY_CONFLICT",
              "LINK_ALREADY_USED",
              "ALREADY_EXISTS",
              "PACKAGE_USER_LIMIT",
              "TEMPLATE_DRAFT_EXPIRED",
            ].includes(code)
          ? 409
          : ["ENVELOPE_NOT_FOUND","TEMPLATE_NOT_FOUND"].includes(code)
            ? 404
            : code.endsWith("NOT_CONFIGURED") ||
                code === "SIGNING_METHOD_NOT_READY"
              ? 422
              : code === "REQUEST_FAILED"
                ? 500
                : 400;
}
