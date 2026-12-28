import { describe, expect, it } from "vitest";
import {
  buildSendComponents,
  defaultBindings,
  missingSlots,
  renderTemplateText,
  resolveSlotValues,
  templateSlots,
  withExamples,
  type TplComponent,
} from "@/lib/waba-template-vars";

const components: TplComponent[] = [
  { type: "HEADER", format: "TEXT", text: "Hi {{1}}" },
  { type: "BODY", text: "Hello {{1}}, your call about {{2}} is confirmed." },
  { type: "FOOTER", text: "Linkmoore" },
  {
    type: "BUTTONS",
    buttons: [
      { type: "QUICK_REPLY", text: "Confirm" },
      { type: "URL", text: "Book", url: "https://cal.com/{{1}}" },
    ],
  },
];

describe("WhatsApp template variables", () => {
  it("finds every placeholder in header, body and link buttons", () => {
    expect(templateSlots(components).map((s) => s.key)).toEqual(["header:1", "body:1", "body:2", "button:1:1"]);
  });

  it("fills lead variables, with a fallback when the lead has no value", () => {
    const values = resolveSlotValues(
      { "body:1": "{{lead_name|there}}", "body:2": "{{course_interest}}", "header:1": "Dear\n{{lead_name}}" },
      { lead_name: "", course_interest: "MBA" },
    );
    expect(values).toEqual({ "body:1": "there", "body:2": "MBA", "header:1": "Dear" });
  });

  it("reports placeholders that still have no value", () => {
    expect(missingSlots(components, { "header:1": "Ana", "body:1": "Ana" }).map((s) => s.key)).toEqual([
      "body:2",
      "button:1:1",
    ]);
  });

  it("builds the send payload with one parameter per placeholder", () => {
    const payload = buildSendComponents(components, {
      "header:1": "Ana",
      "body:1": "Ana",
      "body:2": "MBA",
      "button:1:1": "team",
    });
    expect(payload).toEqual([
      { type: "header", parameters: [{ type: "text", text: "Ana" }] },
      { type: "body", parameters: [{ type: "text", text: "Ana" }, { type: "text", text: "MBA" }] },
      { type: "button", sub_type: "url", index: "1", parameters: [{ type: "text", text: "team" }] },
    ]);
  });

  it("renders the text the recipient reads", () => {
    expect(renderTemplateText(components, { "header:1": "Ana", "body:1": "Ana", "body:2": "MBA" })).toBe(
      "Hi Ana\n\nHello Ana, your call about MBA is confirmed.\n\nLinkmoore\n\n[Confirm] [Book]",
    );
  });

  it("adds a sample value for every placeholder before review", () => {
    const out = withExamples(components, { "body:1": "Ana", "body:2": "MBA", "header:1": "Ana" });
    expect(out[0]?.example).toEqual({ header_text: ["Ana"] });
    expect(out[1]?.example).toEqual({ body_text: [["Ana", "MBA"]] });
    expect(out[3]?.buttons?.[1]?.example).toEqual(["https://cal.com/sample"]);
  });
});

describe("defaultBindings", () => {
  const vars = ["first_name", "lead_name", "course_interest", "country_interest", "phone", "school_name"];
  it("links numbered placeholders to the lead detail the wording points at", () => {
    const tpl: TplComponent[] = [
      { type: "BODY", text: "Olá {{1}}, o seu curso {{2}} no país {{3}} está confirmado. Código {{4}}." },
    ];
    expect(defaultBindings(tpl, vars)).toEqual({
      "body:1": "{{first_name}}",
      "body:2": "{{course_interest}}",
      "body:3": "{{country_interest}}",
    });
  });
  it("links named placeholders by name and leaves unknown ones empty", () => {
    const tpl: TplComponent[] = [{ type: "BODY", text: "Hi {{lead_name}}, welcome to {{school_name}}. Ref {{ticket}}" }];
    expect(defaultBindings(tpl, vars)).toEqual({ "body:lead_name": "{{lead_name}}", "body:school_name": "{{school_name}}" });
  });
});
