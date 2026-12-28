# The demo systems, built only from Microsoft's own image registry. One image serves both: Contoso HR and CRM, which starts
# by itself, and the 17 that stand in for well-known systems (python3 -m demo_systems).
FROM mcr.microsoft.com/azurelinux/base/python:3.12 AS build
WORKDIR /build
COPY pyproject.toml ./
COPY src ./src
RUN python3 -m pip install --no-cache-dir --target /install ".[tracing,demo]"

# No shell, no package manager, not root.
FROM mcr.microsoft.com/azurelinux/distroless/python:3.12-nonroot
WORKDIR /app
COPY --from=build /install /app/lib
ENV PYTHONPATH=/app/lib PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PORT=8080
EXPOSE 8080
ENTRYPOINT ["/usr/bin/python3", "-m", "contoso"]
CMD ["--transport", "http", "--host", "0.0.0.0"]
