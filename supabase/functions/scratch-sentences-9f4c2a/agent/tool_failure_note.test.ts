import { toolFailureNote } from "./orchestrator.ts";

Deno.test("a failed search is described as a search that found nothing, never as lost connectivity", () => {
  const note = toolFailureNote("web.search", "web_search_empty");
  if (!note.includes("found no usable source")) throw new Error("must name the search outcome");
  if (!note.includes("has internet access")) throw new Error("must deny the connectivity excuse");
  if (!note.toLowerCase().includes("do not mention connectivity")) throw new Error("must forbid the excuse explicitly");
});

Deno.test("other tool failures keep the generic operational wording", () => {
  const note = toolFailureNote("connected_app.read", "connector_operational_error");
  if (!note.includes("connected_app.read")) throw new Error("must name the tool");
  if (note.includes("has internet access")) throw new Error("connectivity wording belongs to search only");
});
