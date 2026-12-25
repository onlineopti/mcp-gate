# BYO XAI_API_KEY, not executed by maintainers.
# Generate grok-allowlist.json first:
#   npx @onlineopti/mcp-gate allowlist --provider xai --max-tokens 1500 --out grok-allowlist.json https://your-server.example/mcp

import json
import os
from pathlib import Path

from openai import OpenAI

remote_mcp_tool = json.loads(Path("grok-allowlist.json").read_text(encoding="utf-8"))

client = OpenAI(
    api_key=os.environ["XAI_API_KEY"],
    base_url="https://api.grok.com/v1",
)

response = client.responses.create(
    model="grok-4.7",
    input=[{"role": "user", "content": "Summarize recent items using the allowed MCP tools."}],
    tools=[remote_mcp_tool],
)

print(response.output)
