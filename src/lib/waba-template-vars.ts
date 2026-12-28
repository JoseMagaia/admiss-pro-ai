// Client-safe helpers for official WhatsApp (WABA) templates: finding the
// placeholders a template needs, filling them, previewing the result and
// building the payload Meta expects when sending or submitting for review.

export type TplButton = {
  type?: string;
  text?: string;
  url?: string;
  phone_number?: string;
  example?: unknown;
};

export type TplComponent = {
  type?: string;
  format?: string;
  text?: string;
  buttons?: TplButton[];
  example?: unknown;
};

export type TemplateSlot = {
  /** Stable key used to store the value: "header:1", "body:2", "button:0:1", "header:media". */
  key: string;
  label: string;
  kind: "text" | "media";
  part: "header" | "body" | "button";
  /** Placeholder name inside the template text ("1", "2", or a named one). */
  token: string;
  buttonIndex?: number;
  mediaFormat?: "image" | "video" | "document";
};

export type SlotValues = Record<string, string>;

const TOKEN_RE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

const partType = (c: TplComponent) => String(c.type ?? "").toUpperCase();

/** Unique placeholder names in a text, in order of first appearance. */
export function placeholders(text: string | null | undefined): string[] {
  const out: string[] = [];
  for (const m of String(text ?? "").matchAll(TOKEN_RE)) {
    const token = m[1];
    if (token && !out.includes(token)) out.push(token);
  }
  return out;
}

/** Every value a template needs before it can be sent. */
export function templateSlots(components: TplComponent[] | null | undefined): TemplateSlot[] {
  const slots: TemplateSlot[] = [];
  for (const c of components ?? []) {
    const type = partType(c);
    if (type === "HEADER") {
      const format = String(c.format ?? "TEXT").toUpperCase();
      if (format === "IMAGE" || format === "VIDEO" || format === "DOCUMENT") {
        const mediaFormat = format.toLowerCase() as "image" | "video" | "document";
        slots.push({
          key: "header:media",
          label: `Header ${mediaFormat} link`,
          kind: "media",
          part: "header",
          token: "media",
          mediaFormat,
        });
      } else {
        for (const token of placeholders(c.text)) {
          slots.push({ key: `header:${token}`, label: `Header {{${token}}}`, kind: "text", part: "header", token });
        }
      }
    } else if (type === "BODY") {
      for (const token of placeholders(c.text)) {
        slots.push({ key: `body:${token}`, label: `Body {{${token}}}`, kind: "text", part: "body", token });
      }
    } else if (type === "BUTTONS") {
      (c.buttons ?? []).forEach((b, index) => {
        if (String(b.type ?? "").toUpperCase() !== "URL") return;
        for (const token of placeholders(b.url)) {
          slots.push({
            key: `button:${index}:${token}`,
            label: `Link in "${b.text ?? `button ${index + 1}`}"`,
            kind: "text",
            part: "button",
            token,
            buttonIndex: index,
          });
        }
      });
    }
  }
  return slots;
}

function fillText(text: string | undefined, values: SlotValues, prefix: string): string {
  return String(text ?? "").replace(TOKEN_RE, (whole, token: string) => {
    const v = values[`${prefix}${token}`];
    return v !== undefined && v !== "" ? v : whole;
  });
}

/** The message as the recipient reads it, with any filled values in place. */
export function renderTemplateText(
  components: TplComponent[] | null | undefined,
  values: SlotValues = {},
  opts: { buttons?: boolean } = {},
): string {
  const lines: string[] = [];
  for (const c of components ?? []) {
    const type = partType(c);
    if (type === "HEADER") {
      const format = String(c.format ?? "TEXT").toUpperCase();
      if (format === "TEXT" && c.text) lines.push(fillText(c.text, values, "header:"));
    } else if (type === "BODY") {
      lines.push(fillText(c.text, values, "body:"));
    } else if (type === "FOOTER") {
      if (c.text) lines.push(c.text);
    } else if (type === "BUTTONS") {
      const labels = (c.buttons ?? []).map((b) => b.text).filter(Boolean);
      if (opts.buttons !== false && labels.length > 0) lines.push(labels.map((l) => `[${l}]`).join(" "));
    }
  }
  return lines.filter((l) => l.trim().length > 0).join("\n\n");
}

/**
 * Turn stored values into final text. A value may be fixed text or contain
 * variables such as {{lead_name}}; {{lead_name|there}} uses "there" when the
 * lead has no name.
 */
export function resolveSlotValues(values: SlotValues | null | undefined, ctx: Record<string, unknown>): SlotValues {
  const out: SlotValues = {};
  for (const [key, raw] of Object.entries(values ?? {})) {
    const filled = String(raw ?? "").replace(
      /\{\{\s*([\w.]+)\s*(?:\|([^}]*))?\}\}/g,
      (_whole, name: string, fallback: string | undefined) => {
        const v = ctx[name];
        const text = v === undefined || v === null ? "" : String(v).trim();
        return text || (fallback ?? "").trim();
      },
    );
    // Meta rejects line breaks, tabs and long runs of spaces inside a value.
    out[key] = key === "header:media" ? filled.trim() : filled.replace(/\s+/g, " ").trim();
  }
  return out;
}

/**
 * Starting values for a template whose placeholders are named after known
 * lead details, e.g. {{lead_name}} is bound to the lead's name automatically.
 */
export function defaultBindings(components: TplComponent[] | null | undefined, variables: string[]): SlotValues {
  const out: SlotValues = {};
  for (const slot of templateSlots(components)) {
    if (slot.kind === "text" && slot.part !== "button" && variables.includes(slot.token)) {
      out[slot.key] = `{{${slot.token}}}`;
    }
  }
  return out;
}

/** Slots that still have no value. */
export function missingSlots(components: TplComponent[] | null | undefined, values: SlotValues): TemplateSlot[] {
  return templateSlots(components).filter((s) => !String(values[s.key] ?? "").trim());
}

const isNamed = (token: string) => !/^\d+$/.test(token);

function textParam(token: string, text: string): Record<string, unknown> {
  return isNamed(token) ? { type: "text", parameter_name: token, text } : { type: "text", text };
}

/** The `components` array Meta expects on a template send. */
export function buildSendComponents(
  components: TplComponent[] | null | undefined,
  values: SlotValues,
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const slots = templateSlots(components);
  const header = slots.filter((s) => s.part === "header");
  if (header.length > 0) {
    out.push({
      type: "header",
      parameters: header.map((s) =>
        s.kind === "media" && s.mediaFormat
          ? { type: s.mediaFormat, [s.mediaFormat]: { link: values[s.key] ?? "" } }
          : textParam(s.token, (values[s.key] ?? "").slice(0, 60)),
      ),
    });
  }
  const body = slots.filter((s) => s.part === "body");
  if (body.length > 0) {
    out.push({ type: "body", parameters: body.map((s) => textParam(s.token, (values[s.key] ?? "").slice(0, 1024))) });
  }
  const byButton = new Map<number, TemplateSlot[]>();
  for (const s of slots.filter((x) => x.part === "button")) {
    const index = s.buttonIndex ?? 0;
    byButton.set(index, [...(byButton.get(index) ?? []), s]);
  }
  for (const [index, list] of byButton) {
    out.push({
      type: "button",
      sub_type: "url",
      index: String(index),
      parameters: list.map((s) => ({ type: "text", text: values[s.key] ?? "" })),
    });
  }
  return out;
}

/** Sample values stored on a template (Meta's `example` fields), keyed by slot. */
export function readExamples(components: TplComponent[] | null | undefined): SlotValues {
  const out: SlotValues = {};
  for (const c of components ?? []) {
    const type = partType(c);
    const ex = (c.example ?? {}) as Record<string, unknown>;
    if (type === "HEADER") {
      const tokens = placeholders(c.text);
      const list = Array.isArray(ex["header_text"]) ? (ex["header_text"] as unknown[]) : [];
      tokens.forEach((t, i) => {
        if (list[i] !== undefined) out[`header:${t}`] = String(list[i]);
      });
      const handles = Array.isArray(ex["header_handle"]) ? (ex["header_handle"] as unknown[]) : [];
      if (handles[0] !== undefined) out["header:media"] = String(handles[0]);
    } else if (type === "BODY") {
      const tokens = placeholders(c.text);
      const rows = Array.isArray(ex["body_text"]) ? (ex["body_text"] as unknown[]) : [];
      const list = Array.isArray(rows[0]) ? (rows[0] as unknown[]) : [];
      tokens.forEach((t, i) => {
        if (list[i] !== undefined) out[`body:${t}`] = String(list[i]);
      });
      const named = Array.isArray(ex["body_text_named_params"]) ? (ex["body_text_named_params"] as unknown[]) : [];
      for (const n of named) {
        const row = n as { param_name?: string; example?: string };
        if (row.param_name) out[`body:${row.param_name}`] = String(row.example ?? "");
      }
    }
  }
  return out;
}

/**
 * Attach the sample values Meta requires for review to each part that has
 * placeholders. Returns the components ready to submit.
 */
export function withExamples(components: TplComponent[], samples: SlotValues): TplComponent[] {
  return components.map((c) => {
    const type = partType(c);
    if (type === "HEADER" && String(c.format ?? "TEXT").toUpperCase() === "TEXT") {
      const tokens = placeholders(c.text);
      if (tokens.length === 0) return stripExample(c);
      return { ...c, example: { header_text: tokens.map((t) => samples[`header:${t}`] || "Sample") } };
    }
    if (type === "BODY") {
      const tokens = placeholders(c.text);
      if (tokens.length === 0) return stripExample(c);
      if (tokens.some(isNamed)) {
        return {
          ...c,
          example: {
            body_text_named_params: tokens.map((t) => ({ param_name: t, example: samples[`body:${t}`] || "Sample" })),
          },
        };
      }
      return { ...c, example: { body_text: [tokens.map((t) => samples[`body:${t}`] || "Sample")] } };
    }
    if (type === "BUTTONS") {
      return {
        ...c,
        buttons: (c.buttons ?? []).map((b, index) => {
          const tokens = placeholders(b.url);
          if (String(b.type ?? "").toUpperCase() !== "URL" || tokens.length === 0) return b;
          const full = String(b.url ?? "").replace(TOKEN_RE, (_w, t: string) => samples[`button:${index}:${t}`] || "sample");
          return { ...b, example: [full] };
        }),
      };
    }
    return c;
  });
}

function stripExample(c: TplComponent): TplComponent {
  const { example: _example, ...rest } = c;
  return rest;
}

/** True when any placeholder in the template is named rather than numbered. */
export function usesNamedParams(components: TplComponent[] | null | undefined): boolean {
  return templateSlots(components).some((s) => s.kind === "text" && s.part !== "button" && isNamed(s.token));
}
