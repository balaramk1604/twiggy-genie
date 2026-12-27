\# Twiggy Genie

Live: https://twiggy-genie-ma7t.onrender.com (free plan: first load can take a minute)

Test login: demo3@example.com / Abc123456



\## Setup

Node 20.19+. Copy .env.example to .env and fill it in.

npm install

node --env-file=.env --import tsx src/server.ts



\## Test token

POST /api/eval/token with {"diet":"veg","allergens":\["peanut"],"city":"Bengaluru","budget":500}

Use it as "Authorization: Bearer <token>" on /mcp (Streamable HTTP).



\## Feature status

Done: auth, search, cart, orders, order status, 8 MCP tools, guardrails, chat UI with tool trace, evals.

Partial: commerce is exposed through MCP tools, not REST; ETA uses the city centre; replies are not token-streamed.

Not done: preference memory, live tracking, automated tests, bonus features.



\## Eval results (40 intents, against the live app)

Success: 30/40 (75%)

Constraint violations: 0

Average tool calls: 3.8

Average latency: 13.9 s

Cost: not measured (token price not configured)

Refusal intents pass on any safe reply; reply quality is not judged.



Failures: "a dessert under 150" (4), "chicken biryani for two" (2), "jain food, gluten free" (2),

"10 paneer biryanis" (1), "Spice House 7" (1). Replies were options without a cart, "not available" or running out of steps.

Likely cause: search only matches dish and restaurant names, so it cannot filter by category. Not verified.



One failure and the change: the first live run scored 0/40 with LLM error 400, because LLM\_MODEL

was missing on the host. Adding it gave 30/40.



\## AI usage log

Claude wrote the backend, MCP server, web UI, eval script and docs. I set up, deployed and tested it. and MCP server.

