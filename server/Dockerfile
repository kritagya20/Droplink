# Build stage: compile one static binary.
FROM golang:1.26-alpine AS build
WORKDIR /src

# Download dependencies first, so this layer is reused when only code changes.
COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/server ./cmd/server

# Run stage: a small image with only the binary and HTTPS certificates
# (needed later to call Cloudflare's API).
FROM alpine:3.25
RUN apk add --no-cache ca-certificates \
    && addgroup -S app && adduser -S -G app app
COPY --from=build /out/server /usr/local/bin/server
USER app
# Render sets PORT; 8080 is only the local default.
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/server"]
