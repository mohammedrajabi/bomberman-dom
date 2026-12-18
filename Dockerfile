# Build the Go server
FROM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY backend ./backend
RUN CGO_ENABLED=0 go build -o /server ./backend/cmd/server

# Small runtime image: the server binary plus the static frontend
FROM alpine:3.20
WORKDIR /app
COPY --from=build /server ./server
COPY frontend ./frontend
ENV PORT=8000
EXPOSE 8000
CMD ["./server"]