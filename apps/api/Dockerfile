FROM python:3.12-slim AS api
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/app/apps/api
COPY apps/api/requirements.txt /tmp/requirements.txt
RUN --mount=type=secret,id=package_ca \
    if [ -f /run/secrets/package_ca ]; then \
      cat /etc/ssl/certs/ca-certificates.crt /run/secrets/package_ca > /tmp/growthos-ca.pem; \
      export PIP_CERT=/tmp/growthos-ca.pem; \
    fi \
    && python -m pip install --no-cache-dir --upgrade pip==26.3.1 \
    && python -m pip install --no-cache-dir -r /tmp/requirements.txt \
    && rm -f /tmp/growthos-ca.pem \
    && groupadd --system growthos \
    && useradd --system --gid growthos growthos
COPY --chown=growthos:growthos apps/api/growthos ./apps/api/growthos
COPY --chown=growthos:growthos db ./db
USER growthos
EXPOSE 8100
CMD ["uvicorn", "growthos.main:app", "--host", "0.0.0.0", "--port", "8100", "--no-proxy-headers"]
