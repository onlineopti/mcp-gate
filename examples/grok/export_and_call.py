# BYO XAI_API_KEY, not executed by maintainers.
# Generate grok-tools.json first:
#   npx @onlineopti/mcp-gate export --provider xai --fix --out grok-tools.json -- node ./dist/server.js

import json
import os
from pathlib import Path

from openai import OpenAI

tools = json.loads(Path("grok-tools.json").read_text(encoding="utf-8"))

client = OpenAI(
    api_key=os.environ["XAI_API_KEY"],
    base_url="https://api.grok.com/v1",
)

response = client.responses.create(
    model="grok-4.7",
    input=[{"role": "user", "content": "Check service health using the available tools."}],
    tools=tools,
)

print(response.output)
