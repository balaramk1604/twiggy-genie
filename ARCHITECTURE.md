# Architecture
```mermaid
flowchart LR
 Browser -->|SSE| Genie --> LLM
 Genie -->|MCP + bearer| MCP["/mcp"]
 Client[Claude / Cursor / Inspector] --> MCP
 MCP --> Core[commerce + guardrails] --> Postgres
 Data[dataset in memory] --> Core
```
Data model: users(profile) → tokens (hashed), carts (one per user), previews (single use, 5 min), orders.

Trade-offs
- Guardrails run in code at add, preview and place. Descriptions never reach the LLM.
- Genie's LLM cannot call place_order; code does so only after an explicit yes. External MCP clients are trusted to ask the user; the server enforces a preview id.
- Order status is derived from elapsed time: no worker process.
- Chat sessions are in memory: lost on restart, single instance only.
- Commerce API is exposed to clients through MCP tools, not separate REST routes.
- Replies and tool events use SSE; model tokens are not streamed.
