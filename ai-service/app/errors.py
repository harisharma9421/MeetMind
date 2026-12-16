class ServiceError(Exception):
    def __init__(self, message, status_code=400, code=None, details=None):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.details = details or {}


class QuotaExhaustedError(ServiceError):
    """Raised when daily Groq quota is exhausted so callers can pause & resume safely."""

    def __init__(self, message, details=None):
        super().__init__(message, status_code=429, code="daily_quota_exhausted", details=details)


class OversizedRequestError(ServiceError):
    """Raised when a single request exceeds the safe token-per-minute budget."""

    def __init__(self, message, estimated_tokens=0, budget_tokens=0):
        super().__init__(
            message,
            status_code=413,
            code="oversized_request",
            details={"estimatedTokens": estimated_tokens, "budgetTokens": budget_tokens},
        )
