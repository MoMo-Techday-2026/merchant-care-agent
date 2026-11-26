import { z } from "zod";
import { createLlm } from "./llm.js";
const llm = createLlm();
const t = await llm.streamTurn({ system: [{ type: "text", text: "Trả lời 1 câu tiếng Việt." }], tools: [], messages: [{ role: "user", content: "Chào em" }], effort: "low" }, x => process.stdout.write(x));
console.log("\nstop:", t.stopReason);
console.log(await llm.parse({ system: "Trích xuất.", user: "Loa không kêu, đã reset xong, khách vui", schema: z.object({ issue: z.string(), ok: z.boolean() }), effort: "medium" }));
console.log("text:", await llm.text({ system: "Trả lời 1 câu tiếng Việt.", user: "Chào em", effort: "low" }));
