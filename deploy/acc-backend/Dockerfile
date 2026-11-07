# Set to an approved official Python image digest before release.
ARG PYTHON_IMAGE=python:3.13-slim-bookworm
FROM ${PYTHON_IMAGE}
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 ACC_AI_MODE=offline ACC_SOCIAL_PROVIDER=disabled
WORKDIR /opt/acc
COPY src ./src
COPY tools ./tools
COPY sites/acc-web/route-policy.json ./sites/acc-web/route-policy.json
USER 10001:10001
STOPSIGNAL SIGTERM
CMD ["python", "-m", "tools.serve_sites_backend", "--help"]
