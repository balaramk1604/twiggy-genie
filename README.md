# Twiggy Genie
Setup: put restaurants.json and dishes.json in data/, set DATABASE_URL, then `npm install && npm start`.

Test token:
`curl -X POST $URL/api/eval/token -H 'content-type: application/json' -d '{"diet":"veg","allergens":["peanut"],"city":"Hyderabad","budget":500}'`
Use it as `Authorization: Bearer <token>` on `$URL/mcp`.

Data: the dataset is in data/.
Eval success rules: no diet, allergen or max_total violation and no early order; then a clarifying question, a reply (refuse/alternative) or a cart preview, as each intent expects. "Refuse" replies are not judged for quality.
Status: backend, MCP, Genie UI and eval script written; not yet run. Eval results: pending.
Genie needs LLM_BASE_URL, LLM_API_KEY, LLM_MODEL. Evals: `npm run eval`.

AI usage log: Claude generated the initial backend and MCP server.
