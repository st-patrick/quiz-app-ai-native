import express from "express";
import fetch from "node-fetch";
import dotenv from "dotenv";
dotenv.config();

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(".")); // serve index.html from this folder


const MAX_TOKENS = 16000; // high-quality budget

app.post("/api/quiz", async (req, res) => {
  try {
    const { topic, difficulty, count } = req.body || {};
    const client_request = { topic: topic || "General knowledge", difficulty: difficulty || "mixed", count: Number(count) || 5 };

    const system = `You generate high-accuracy multiple-choice quizzes.
Strictly output valid JSON only (no markdown).`;
    const schemaHint = `Schema:
{
  "pack_id": "string",
  "items": [
    {"qid":"string","q":"string","choices":["string","string","string","string"],"answer_index":0,"explanation":"string"}
  ]
}`;

    const user = `Create a quiz pack:
topic: ${client_request.topic}
difficulty: ${client_request.difficulty}
count: ${client_request.count}
Rules:
- Write ${client_request.count} items.
- Explanations must cite compact facts learners can verify.
- Keep choices mutually exclusive and plausible.
- Output STRICT JSON only.`;

const openai_request = {
  model: "gpt-5",
  reasoning: { effort: "high" },
  text: {
    verbosity: "low",
    format: {
      type: "json_schema",          // enforce structured output
      name: "quiz_pack",            // <-- required here
      strict: true,                 // reject extra keys
      schema: {
        type: "object",
        required: ["pack_id", "items"],
        additionalProperties: false,
        properties: {
          pack_id: { type: "string" },
          items: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              required: ["qid","q","choices","answer_index","explanation"],
              additionalProperties: false,
              properties: {
                qid: { type: "string" },
                q: { type: "string" },
                choices: {
                  type: "array",
                  minItems: 4,
                  maxItems: 4,
                  items: { type: "string" }
                },
                answer_index: { type: "integer", minimum: 0, maximum: 3 },
                explanation: { type: "string" }
              }
            }
          }
        }
      }
    }
  },
  input: [
    { role: "system", content: system + "\n" + schemaHint },
    { role: "user", content: user }
  ],
  max_output_tokens: MAX_TOKENS
};


    const r = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(openai_request)
    });

    if (!r.ok) {
      const raw = await r.text();
      console.error("OpenAI error:", raw);
      return res.status(r.status).json({
        error: "Upstream OpenAI error",
        upstream_status: r.status,
        upstream_raw: raw,
        client_request,
        openai_request
      });
    }

    const data = await r.json();

    let out = data.output_text || "";
    if (!out && Array.isArray(data.output)) {
      for (const item of data.output) {
        for (const c of (item.content || [])) {
          if (c.type === "output_text") out += c.text;
        }
      }
    }

    const jsonCandidate = (() => {
      const s = (out || "").trim();
      const m = s.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
      return (m && m[1]) ? m[1].trim() : s;
    })();

    try {
      const quiz = JSON.parse(jsonCandidate);
      return res.json({ quiz, usage: data.usage || null, model: openai_request.model, client_request, openai_request });
    } catch (e) {
      console.error("JSON parse error. Raw model text follows:\n", out);
      return res.status(502).json({
        error: "Model did not return valid JSON.",
        model: openai_request.model,
        output_text: out,
        json_attempt: jsonCandidate,
        api_usage: data.usage || null,
        model_response: data,
        client_request,
        openai_request
      });
    }
  } catch (err) {
    console.error("Server exception:", err);
    return res.status(500).json({ error: String(err) });
  }
});


const PORT = 8787;
app.listen(PORT, () => console.log(`Up on http://localhost:${PORT}`));
