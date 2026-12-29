# LangChain: Claude refuses a chat that had one Gemini answer with thoughts

`ChatGoogleGenerativeAI(include_thoughts=True)` returns `thinking` blocks without a signature. `ChatAnthropic` sends them to Claude as they are, and the Messages API [requires the signature](https://platform.claude.com/docs/en/build-with-claude/thinking-troubleshooting#missing-signature), so it answers 400. With `ModelFallbackMiddleware` this means:

- Claude with Gemini as the backup: after one overload of Claude the chat stays on Gemini.
- Gemini with Claude as the backup: the backup fails when it is needed.

```
pip install langchain==1.7.1 langchain-anthropic==1.9.3 langchain-google-genai==4.6.1
python repro.py
```

No API keys are needed: a local server plays both providers. For Claude it checks only that a `thinking` block has its signature.

```
Claude with Gemini as the backup
  question 1: Claude's answer.
  question 2, claude is overloaded: Gemini's answer.
  question 3: Gemini's answer.  (Claude: 400 messages.3.content.0.thinking.signature: Field required)
  question 4: Gemini's answer.  (Claude: 400 messages.3.content.0.thinking.signature: Field required)
Gemini with Claude as the backup
  question 1: Gemini's answer.
  question 2, gemini is overloaded: AnthropicInvalidRequestError  (Claude: 400 messages.1.content.0.thinking.signature: Field required)
  question 3: Gemini's answer.
  question 4: Gemini's answer.
```
