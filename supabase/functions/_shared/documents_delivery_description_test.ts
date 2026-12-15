import { documentsDeliveryTool } from "./documents_delivery.ts";

const tool = documentsDeliveryTool({ render: () => Promise.resolve(new Uint8Array()) } as never);

Deno.test("the tool does not offer a format it refuses", () => {
  const line = tool.line;
  for (const dead of ["xlsx", "Excel"]) {
    if (line.includes(dead)) throw new Error(`file.make still offers ${dead} while refusing it`);
  }
  if (!line.includes("pdf") || !line.includes("docx")) throw new Error("the two working formats must stay named");
});
