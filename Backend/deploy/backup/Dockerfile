ARG ALPINE_IMAGE=alpine:3.22.8

FROM ${ALPINE_IMAGE} AS runtime
RUN apk add --no-cache aws-cli bash coreutils postgresql17-client tzdata \
  && addgroup -S -g 10001 backup \
  && adduser -S -u 10001 -G backup -h /home/backup -s /sbin/nologin backup \
  && mkdir -p /spool /opt/backup \
  && chown backup:backup /spool
COPY --chmod=0755 lib.sh backup.sh restore.sh backup-loop.sh backup-health.sh apply-lifecycle.sh /opt/backup/
ENV HOME=/tmp
ENV TZ=Asia/Ho_Chi_Minh
ENV AWS_REQUEST_CHECKSUM_CALCULATION=when_required
ENV AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
ENV BACKUP_SPOOL_DIR=/spool
USER 10001:10001
WORKDIR /spool
HEALTHCHECK --interval=60s --timeout=10s --start-period=30s --retries=3 \
  CMD ["/opt/backup/backup-health.sh"]
CMD ["/opt/backup/backup-loop.sh"]
