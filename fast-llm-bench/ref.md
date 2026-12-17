Docs: https://docs.baseten.co/inference/model-apis/overview.md

```sh
curl -X POST https://inference.baseten.co/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Api-Key $BASETEN_API_KEY" \
  -d '{"model":"deepseek-ai/DeepSeek-V4.1-Flash-1017-Fast","messages":[{"role":"user","content":"Implement Hello World in Python"}],"stream":true,"stream_options":{"include_usage":true,"continuous_usage_stats":true},"top_p":1,"max_tokens":1000,"temperature":1,"presence_penalty":0,"frequency_penalty":0}' --no-buffer
```
