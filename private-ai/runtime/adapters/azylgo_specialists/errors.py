"""Content-free adapter errors exposed by the internal HTTP boundary."""


class AdapterError(Exception):
    def __init__(self, code: str, status: int = 422) -> None:
        super().__init__(code)
        self.code = code
        self.status = status
