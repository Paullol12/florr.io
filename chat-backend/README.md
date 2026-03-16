# Chat Backend + Proxy

A lightweight backend for a Discord-like custom chat room concept.

## Features

- Room creation on first use (`/rooms/:roomId`)
- Join/leave tracking with system messages
- Send and fetch messages
- Real-time message stream via Server-Sent Events (SSE)
- Generic proxy endpoint for forwarding requests to external APIs/webhooks
- In-memory state (easy to prototype, not persistent)

## Run

```bash
cd chat-backend
npm start
```

Server runs on `http://localhost:8080` by default.

## API

### Health
- `GET /health`

### Rooms
- `GET /rooms` - list current rooms
- `GET /rooms/:roomId` - room summary

### Presence
- `POST /rooms/:roomId/join`
  ```json
  { "username": "alice" }
  ```
- `POST /rooms/:roomId/leave`
  ```json
  { "username": "alice" }
  ```

### Messages
- `GET /rooms/:roomId/messages`
- `POST /rooms/:roomId/messages`
  ```json
  { "author": "alice", "text": "hello world" }
  ```

### Real-time events
- `GET /rooms/:roomId/events`

Receives SSE events:
- `message`
- `presence`

### Proxy
- `POST /proxy`
  ```json
  {
    "target": "https://example.com/webhook",
    "method": "POST",
    "headers": { "Authorization": "Bearer token" },
    "payload": { "text": "forward this" }
  }
  ```

## Notes

- Data resets on restart.
- Set `PORT` to change server port.
- Set `MAX_MESSAGES_PER_ROOM` to cap in-memory history (default 200).
